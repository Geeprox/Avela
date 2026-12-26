import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'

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
