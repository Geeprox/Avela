import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {transport,macFetch,loopbackProxy} from '../deploy/network.mjs'
import {createProvider} from '../server/provider.mjs'

test('隧道连接被本机代理拒绝时明确指出故障位置，不转发课堂请求和密钥，不重投', {skip:process.platform!=='darwin'}, async t=>{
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
