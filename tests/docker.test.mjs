import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {deployment} from '../server/container.mjs'
import {serverFetch} from '../server/egress.mjs'

test('容器拒绝没有授权保护的公网地址、不安全来源、模糊密钥和错误代理',()=>{
  const fixture={OPENAI_API_KEY:'fixture'}
  assert.throws(()=>deployment({}))
  assert.throws(()=>deployment({...fixture,OPENAI_API_KEY_FILE:'/missing'}))
  assert.throws(()=>deployment({...fixture,AVELA_PUBLIC_URL:'http://example.org/'}))
  assert.throws(()=>deployment({...fixture,AVELA_PUBLIC_URL:'https://example.org/'}))
  assert.throws(()=>deployment({...fixture,AVELA_PUBLIC_URL:'https://example.org/lessons',AVELA_GATEWAY_TOKEN:'g'.repeat(32)}))
  assert.throws(()=>deployment({...fixture,AVELA_PUBLIC_URL:'https://example.org/',AVELA_GATEWAY_TOKEN:'short'}))
  assert.equal(deployment(fixture).hosted.origin,'http://127.0.0.1:41737')
  assert.equal(deployment({...fixture,AVELA_PUBLIC_URL:'https://example.org/study/',AVELA_GATEWAY_TOKEN:'g'.repeat(32)}).hosted.prefix,'/study/')
  for(const proxy of ['https://proxy.invalid','http://proxy.invalid/path','http://sample:fixture@localhost'])
    assert.throws(()=>serverFetch(proxy))
})

test('代理只收到固定 CONNECT 目标。拒绝隧道时不直连、不发送密钥、不重放请求',async()=>{
  const proxy=createServer()
  const attempts=[]
  proxy.on('connect',(req,socket,head)=>{
    attempts.push([req.url,req.headers.authorization,req.headers['proxy-authorization'],head.length])
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
  })
  proxy.listen(0,'127.0.0.1')
  await once(proxy,'listening')
  try {
    const send=serverFetch('http://127.0.0.1:'+proxy.address().port)
    const body=new FormData()
    body.set('model','fixture')
    await assert.rejects(send('https://example.org/v1/responses'))
    await assert.rejects(send('https://api.openai.com/v1/live/sessions',
      {method:'POST',headers:{authorization:'Bearer fixture'},body}),{code:'AVELA_TUNNEL_REFUSED'})
    await assert.rejects(send('https://api.openai.com/v1/models',{signal:AbortSignal.abort()}))
    assert.deepEqual(attempts,[['api.openai.com:443',undefined,undefined,0]])
  } finally {proxy.close()}
})
