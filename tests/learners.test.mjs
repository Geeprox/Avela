import {liveVoices} from '../web/live-voices.js'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createLearners} from '../server/learners.mjs'

function accounts(t) {
  const users = createLearners(':memory:')
  t.after(()=>users.close())
  return users
}

test('同一设备上的两位学习者和再次选择的会话分别隔离，名单只含名字',async t=>{
  const users = accounts(t)
  assert.deepEqual(users.list(),[])
  const one = await users.enter({mode:'create',name:'  小\t 云 '})
  const two = await users.enter({mode:'create',name:'Kai'})
  const again = await users.enter({mode:'select',name:'小 云'})
  assert.deepEqual(users.list(),[{name:'小 云'},{name:'Kai'}])
  assert.notEqual(one.id,two.id)
  assert.equal(again.id,one.id)
  assert.equal(new Set([one.token,two.token,again.token]).size,3)
  assert.deepEqual(Object.keys(again).sort(),['id','name','token'])
  assert.deepEqual(users.resolve(two.token),{id:two.id,name:'Kai'})
  const exposed = users.resolve(one.token)
  exposed.id = two.id
  assert.deepEqual(users.resolve(one.token),{id:one.id,name:'小 云'})
  assert.equal(users.leave(one.token),true)
  assert.equal(users.leave(one.token),false)
  for (const bad of [one.token,one.id,two.id,null,'',undefined]) {
    assert.throws(()=>users.resolve(bad),{status:401})
  }
  assert.equal(users.resolve(two.token).id,two.id)
  assert.equal(users.resolve(again.token).id,one.id)
})

test('规范化后重名的并发注册只产生一个档案，未成功一方不能覆盖原档案',async t=>{
  const users = accounts(t)
  const candidates = [
    {mode:'create',name:'  Ｃａｆé '},
    {mode:'create',name:'cafe\u0301'}
  ]
  const results = await Promise.allSettled(candidates.map(c=>users.enter(c)))
  const index = results.findIndex(r=>r.status==='fulfilled')
  assert.notEqual(index,-1)
  assert.equal(results[1-index].reason.status,409)
  const {id,name} = results[index].value
  assert.deepEqual(users.list(),[{name}])
  const owner=await users.enter({mode:'select',name:'CAFÉ'})
  assert.equal(owner.id,id)
})

test('按稳定编号恢复，失效不会默认选别人或创建档案，退出只使本会话失效',async t=>{
  const users=accounts(t)
  const a=await users.enter({mode:'create',name:'Lee'})
  const b=await users.enter({mode:'create',name:'Kay'})
  const restored=await users.enter({mode:'resume',id:a.id})
  assert.equal(restored.id,a.id)
  assert.notEqual(restored.token,a.token)
  assert(users.leave(a.token))
  assert.equal(users.resolve(restored.token).name,'Lee')
  assert.equal(users.resolve(b.token).name,'Kay')
  for(const input of [{mode:'select',name:'Other'},{mode:'resume',id:randomUUID()}]) {
    await assert.rejects(users.enter(input),err=>{
      assert.equal(err.status,401)
      assert.doesNotMatch(err.message,/Lee|Kay|Other|sqlite/i)
      assert(!err.message.includes(restored.token))
      return true
    })
  }
  assert.equal(users.list().length,2)
})

test('无效选择、旧密码输入不建档，关闭后不再签发会话',async t=>{
  const users=accounts(t)
  const valid={mode:'create',name:'学习者'}
  const malformed=[{mode:'update'},{name:1},{name:'  '},{name:'a\0b'},{name:'\ud800'},
    {password:'unused'},{mode:'resume',id:{}},{mode:'select',name:'x'.repeat(33)}]
  for(const bad of [null,{},...malformed.map(item=>({...valid,...item}))]) {
    await assert.rejects(users.enter(bad),{status:400})
  }
  assert.deepEqual(users.list(),[])
  const one=await users.enter(valid)
  users.close()
  assert.throws(()=>users.resolve(one.token),{status:401})
  await assert.rejects(users.enter(valid),{status:503})
})

test('音色只由会话本人设置，重新进入、跨会话和切换学习者时跟随档案',async t=>{
  const users=accounts(t)
  const a=await users.enter({mode:'create',name:'A'})
  const b=await users.enter({mode:'create',name:'B'})
  const other=await users.enter({mode:'resume',id:a.id})
  assert.equal(users.voice(a.token),'bailin')
  assert.throws(()=>users.setVoice(a.id,'tanyang'),{status:401})
  users.setVoice(a.token,'tanyang')
  assert.equal(users.voice(other.token),'tanyang')
  assert.equal(users.voice(b.token),'bailin')
  assert.throws(()=>users.setVoice(a.token,'unsupported'),{status:400})
  users.leave(a.token)
  assert.throws(()=>users.setVoice(a.token,'bailin'),{status:401})
  const again=await users.enter({mode:'select',name:'A'})
  assert.equal(users.voice(again.token),'tanyang')
  assert.deepEqual(users.list(),[{name:'A'},{name:'B'}])
  users.setVoice(other.token,'bailin')
  assert.equal(users.voice(again.token),'bailin')
})

test('所有内置音色均可按人保存，拒绝任意自定义 ID',async t=>{
  const users=accounts(t)
  const a=await users.enter({mode:'create',name:'A'})
  const b=await users.enter({mode:'create',name:'B'})
  for (const {id} of liveVoices) {
    assert.equal(users.setVoice(a.token,id).voiceId,id)
    assert.equal(users.voice(a.token),id)
    assert.equal(users.voice(b.token),'bailin')
  }
  assert.throws(()=>users.setVoice(a.token,{id:'voice_custom'}),{status:400})
  assert.equal(users.voice(a.token),liveVoices.at(-1).id)
})
