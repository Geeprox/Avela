import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {transport,macFetch,loopbackProxy,throughProxy} from '../deploy/network.mjs'
import {createProvider} from '../server/provider.mjs'
import {PassThrough} from 'node:stream'
import {EventEmitter} from 'node:events'

const endpoint='https://api.openai.com/v1/live/sessions'
const proxyAddress='http://127.0.0.1:1234'
function wire(frames,payload='private') {
  const seen=[],times=[]
  const execute=(cmd,args,options)=>{
    const attempt=seen.length
    assert.equal(args[args.indexOf('--proxy')+1],proxyAddress)
    assert(!JSON.stringify([args,options.env]).includes('private'))
    seen.push(args.at(-1))
    const process=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stdin:new PassThrough(),
      stdio:[,,,new PassThrough()]})
    queueMicrotask(()=>{
      const [code,info,body='']=frames[attempt]
      process.stdout.end(body+'\n'+info)
      process.emit('close',code)
    })
    return process
  }
  const request=(url=endpoint,signal,observe=()=>{})=>throughProxy(
    url,{method:'POST',body:payload,signal,headers:{Authorization:'Bearer private'}},proxyAddress,
    {execute,measure:info=>{times.push(info);observe()}})
  return {request,seen,times}
}
const refused=[56,'503 000 0 0.000212 0.000000 0.000000 5.094104']
const connected=[0,'200 201 7 0.000321 0.302110 0.725303 0.730141','{"sdp":"private"}']

test('构思、随堂材料和配图只有在确认没有送达时，才可在原代理重连一次',async()=>{
  const beforeTLS=[28,'200 000 0 0.000200 0.000000 0.000000 10.000001']
  const images='https://api.openai.com/v1/images/generations'
  const text='https://api.openai.com/v1/responses'
  for (const kind of ['avela_visual','avela_scenario','image']) {
    const {request,seen}=wire([beforeTLS,connected],JSON.stringify({text:{format:{name:kind}}}))
    await request(kind==='image'?images:text)
    assert.equal(seen.length,2)
  }
  for(const [url,frame] of [[images,[28,'200 000 7 0.000200 0.001000 0.000000 10.000001']],
    [images,[28,'200 000 0 0.000200 0.001000 0.000000 10.000001']],[text,beforeTLS],[endpoint,beforeTLS]]) {
    const {request,seen}=wire([frame,connected],'{"input":{"name":"avela_visual"}}')
    await assert.rejects(request(url))
    assert.equal(seen.length,1)
  }
  const sound='https://api.openai.com/v1/chat/completions'
  const clip=JSON.stringify({model:'gpt-audio-1.5'})
  const first=wire([beforeTLS,connected],clip)
  await first.request(sound)
  assert.equal(first.seen.length,2)
  const uploaded=wire([[28,'200 000 10 0.000200 0.500000 0.000000 10.000001'],connected],clip)
  await assert.rejects(uploaded.request(sound))
  assert.equal(uploaded.seen.length,1)
  const failed=wire([beforeTLS,refused,connected])
  await assert.rejects(failed.request(images))
  assert.equal(failed.seen.length,2)
})

test('a Live session crosses two transient tunnel refusals and one upload over the same proxy',async()=>{
  const {request,seen,times}=wire([refused,refused,connected])
  const answer=await request()
  assert.equal(answer.status,201)
  assert.deepEqual(await answer.json(),{sdp:'private'})
  assert.deepEqual(seen,[endpoint,endpoint,endpoint])
  assert.equal(times.length,3)
  assert.equal(times.at(-1).tlsMs,302)
  assert.equal(times.at(-1).firstByteMs,725)
  assert.equal(times.at(-1).totalMs,730)
  assert(!JSON.stringify(times).includes('private'))
})

test('do not resend any response, ambiguous failure, partial upload, policy rejection or ordinary lesson',async()=>{
  for(const [code,info] of [[56,'503 000 1'],[56,'503 503 0'],[56,'407 000 0'],[56,'403 000 0'],
    [28,'503 000 0'],[56,'000 000 0'],[56,'200 000 0'],[56,'garbage']]) {
    const {request,seen}=wire([[code,info+' 0.000100 0.000000 0.000000 1.100000'],connected])
    await assert.rejects(request())
    assert.equal(seen.length,1)
  }
  const service=wire([[0,'200 503 7 0.000102 0.233333 0.722222 0.733333'],connected])
  assert.equal((await service.request()).status,503)
  assert.equal(service.seen.length,1)
  for (const url of ['https://api.openai.com/v1/responses','https://api.openai.com/v1/images/edits']) {
    const {request,seen}=wire([refused,connected])
    await assert.rejects(request(url),{code:'AVELA_TUNNEL_REFUSED'})
    assert.equal(seen.length,1)
  }
})

test('Live tunnel recovery is bounded and cancellation wins',async()=>{
  const {request,seen}=wire([refused,refused,refused,connected])
  await assert.rejects(request(),{code:'AVELA_TUNNEL_REFUSED'})
  assert.equal(seen.length,3)
  const cancelled=wire([refused,connected]), controller=new AbortController()
  await assert.rejects(cancelled.request(endpoint,controller.signal,()=>controller.abort()),{name:'AbortError'})
  assert.equal(cancelled.seen.length,1)
})

test('单次隧道拒绝不上传正文，只有 Live 的临时故障允许在原代理重新建连', {skip:process.platform!=='darwin'}, async t=>{
  const proxy=createServer()
  const attempts=[]
  proxy.on('connect',(req,socket,head)=>{
    attempts.push({method:req.method,credentials:req.headers.authorization,bytes:head.length})
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  })
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve))
  t.after(()=>proxy.close())
  const address='http://127.0.0.1:'+proxy.address().port
  const teacher=createProvider({fetchImpl:(url,options)=>transport(url,options,spawn,address)})
  await assert.rejects(teacher.live({sdp:'test-offer'},'synthetic-key'),error=>
    error.status===503 && error.message.includes('代理') && !error.message.includes('synthetic'))
  assert.deepEqual(attempts,[{method:'CONNECT',credentials:undefined,bytes:0}])
  assert.deepEqual(await teacher.connectivity(new AbortController().signal),{reachable:false,proxy:true})
  assert.equal(attempts.length,2)
  const live=createProvider({fetchImpl:(url,options)=>throughProxy(url,options,address)})
  await assert.rejects(live.live({sdp:'test-offer'},'synthetic-key'),{status:503})
  assert.deepEqual(attempts.slice(2),Array(3).fill({method:'CONNECT',credentials:undefined,bytes:0}))
})

test('模型服务自身拒绝请求或连接状态未知时，不误报代理故障',async()=>{
  for(const fetchImpl of [async()=>new Response(null,{status:503}),async()=>{throw Error('internal')}]) {
    const teacher=createProvider({fetchImpl})
    await assert.rejects(teacher.live({sdp:'test-offer'},'fixture'),error=>
      !error.message.includes('代理') && !error.message.includes('internal'))
  }
})

test('跟随 Mac 当前本机 HTTPS 代理，不采纳未知远端、非法端口或已禁用项',()=>{
  const local='  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 1082\n'
  assert.equal(loopbackProxy(local),'http://127.0.0.1:1082')
  for (const other of [local.replace('127.0.0.1','example.com'),local.replace('1082','66666'),local.replace('Enable : 1','Enable : 0')])
    assert.equal(loopbackProxy(other),undefined)
})

test('Mac 请求只通过管道发送授权头、长文本和二进制图片，遇到重定向不会继续发请求',{skip:process.platform!=='darwin'},async t=>{
  const seen=[]
  const server=createServer(async(req,res)=>{
    const chunks=[]
    for await (const data of req) chunks.push(data)
    seen.push({bytes:Buffer.concat(chunks),auth:req.headers.authorization})
    if (seen.length===3) res.writeHead(302,{Location:'/other'})
    if (seen.length===4) {
      res.writeHead(201,{'content-type':'application/json'})
      return res.end(JSON.stringify({transport:{type:'webrtc',sdp:'sdp-answer'}}))
    }
    res.end('{"ok":true}')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  await assert.rejects(macFetch()(origin,{}))
  const run=(cmd,args,options)=>{
    assert(!JSON.stringify([args,options.env]).match(/synthetic-key|learner-text/))
    return spawn(cmd,args.map(s=>s==='=https'?'=http':s),options)
  }
  const post=body=>transport(origin,{method:'POST',headers:{Authorization:'Bearer synthetic-key'},body,signal:AbortSignal.timeout(7000)},run)
  const payload='learner-text'.repeat(16384)
  assert.deepEqual(await (await post(payload)).json(),{ok:true})
  assert.equal(seen[0].auth,'Bearer synthetic-key')
  assert.equal(seen[0].bytes.toString(),payload)
  const bytes=Buffer.alloc(500000,77)
  bytes[10]=0
  const form=new FormData()
  form.set('image[]',new Blob([bytes]),'sample.webp')
  await post(form)
  assert(seen[1].bytes.includes(bytes))
  assert.equal((await post('text')).status,302)
  assert.equal(seen.length,3)
  const provider=createProvider({fetchImpl:(url,args)=>{
    assert(url.endsWith('/live/sessions'))
    return transport(origin,args,run)
  }})
  const answer=await provider.live({sdp:'sdp-offer'},'synthetic-key')
  assert.equal(answer.sdp,'sdp-answer')
  assert.equal(seen.length,4)
})
