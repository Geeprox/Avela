import {liveVoices} from '../web/live-voices.js'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'

test('课堂页签和浏览器默认图标请求共用一份本地图标',async t=>{
  const {server,origin}=await launch({memoryFile:':memory:'})
  t.after(()=>server.close())
  const page=await fetch(origin)
  const url=(await page.text()).match(/<link rel="icon"[^>]*href="([^"]+)"/)?.[1]
  assert(url)
  const link=new URL(url,origin)
  assert.equal(link.origin,origin)
  const icon=await fetch(link)
  const fallback=await fetch(origin+'/favicon.ico')
  for (const result of [icon,fallback]) {
    assert.equal(result.status,200)
    assert.equal(result.headers.get('content-type'),'image/svg+xml')
  }
  const svg=await icon.text()
  assert.match(svg,/^<svg\b/)
  assert.equal(await fallback.text(),svg)
})

test('only a locally launched tab can invoke the teacher; no keys or internal errors escape', async t => {
  const secret='test-key-only'
  let calls=0
  const vault = {status:async()=> 'keychain',get:async()=>secret}
  const provider = {
    live:async()=>{ throw new Error(secret) },
    chat:async(body,key)=> {
      assert.equal(key,secret)
      calls++
      return {text:'received'}
    }
  }
  const {server,url,origin} = await launch({vault,provider})
  t.after(()=>server.close())
  const token = new URL(url).hash.slice(1)
  const headers = {origin, authorization:'Bearer '+token, 'Content-Type':'application/json'}
  const post = (route, overrides={},body='{}')=>fetch(origin+'/api/'+route,{method:'POST',headers:{...headers,...overrides},body})
  assert.equal((await post('chat',{origin:'https://unrelated.example'})).status,403)
  assert.equal((await post('chat',{authorization:'invalid'})).status,403)
  assert.equal((await post('chat',{'Content-Type':'text/plain'})).status,415)
  assert.equal((await post('chat',{},'bad data')).status,400)
  assert.equal((await post('status')).status,200)
  assert.equal(calls,0)
  assert.equal((await post('chat')).status,200)
  assert.equal(calls,1)
  const bad = await post('live')
  assert.equal(bad.status,502)
  assert(!(await bad.text()).includes(secret))
  assert.equal((await fetch(origin+'/server/keychain.js')).status,404)
  assert.equal((await fetch(origin+'/teacher.md')).status,404)
  const home = await fetch(origin)
  assert.match(home.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  const html=await home.text()
  assert(!html.includes(token) && !html.includes(secret))
  const sample = await fetch(origin+'/scenes/train.mp3',{headers:{Range:'bytes=0-1'}})
  assert.equal(sample.status,206)
  assert.equal((await sample.arrayBuffer()).byteLength,2)
})

test('所有音色都随应用提供，读取和重播无需密钥',async t=>{
  let reads=0
  const {server,origin}=await launch({memoryFile:':memory:',vault:{get:async()=>{reads++;return ''}}})
  t.after(()=>{server.closeAllConnections();server.close()})
  const ids=new Set()
  for(const {id} of liveVoices) {
    const url=origin+'/voices/'+id+'.mp3'
    const response=await fetch(url)
    assert.equal(response.status,200,id)
    assert.equal(response.headers.get('content-type'),'audio/mpeg')
    assert.match(response.headers.get('cache-control'),/^private, max-age=/)
    const bytes=Buffer.from(await response.arrayBuffer())
    assert(bytes.length>0,id)
    ids.add(createHash('sha256').update(bytes).digest('hex'))
    const replay=await fetch(url,{headers:{Range:'bytes=0-7'}})
    assert.equal(replay.status,206)
    assert.deepEqual(Buffer.from(await replay.arrayBuffer()),bytes.subarray(0,8))
  }
  assert.equal(ids.size,liveVoices.length)
  assert.equal((await fetch(origin+'/voices/unknown.mp3')).status,404)
  assert.equal((await fetch(origin+'/voice-meter.js')).status,404)
  assert.equal(reads,0)
})
