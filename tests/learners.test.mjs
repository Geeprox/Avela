import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createLearners} from '../server/learners.mjs'

function accounts(t) {
  const users = createLearners(':memory:')
  t.after(()=>users.close())
  return users
}

test('同一设备上的两位学习者和再次登录的会话分别隔离，名单只含名字',async t=>{
  const users = accounts(t)
  assert.deepEqual(users.list(),[])
  const one = await users.enter({mode:'create',name:'  小\t 云 ',password:'first'})
  const two = await users.enter({mode:'create',name:'Kai',password:'second'})
  const again = await users.enter({mode:'login',name:'小 云',password:'first'})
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

test('规范化后重名的并发注册只产生一个档案，未成功一方不能覆盖口令',async t=>{
  const users = accounts(t)
  const candidates = [
    {mode:'create',name:'  Ｃａｆé ',password:'first'},
    {mode:'create',name:'cafe\u0301',password:'second'}
  ]
  const results = await Promise.allSettled(candidates.map(c=>users.enter(c)))
  const index = results.findIndex(r=>r.status==='fulfilled')
  assert.notEqual(index,-1)
  assert.equal(results[1-index].reason.status,409)
  const {id,name} = results[index].value
  assert.deepEqual(users.list(),[{name}])
  const login = password=>users.enter({mode:'login',name:'CAFÉ',password})
  assert.equal((await login(candidates[index].password)).id,id)
  await assert.rejects(login(candidates[1-index].password),{status:401})
})

test('失败的登录不泄露账号、口令、已有会话或存储信息',async t=>{
  const users = accounts(t)
  const created = await users.enter({mode:'create',name:'Morgan',password:' secret '})
  const errors = []
  for (const name of ['Morgan','Other']) {
    await assert.rejects(users.enter({mode:'login',name,password:'secret'}),err=>{
      assert.equal(err.status,401)
      assert.doesNotMatch(err.message,/Morgan|Other|secret|sqlite/i)
      assert(!err.message.includes(created.token))
      errors.push(err.message)
      return true
    })
  }
  assert.equal(errors[0],errors[1])
  assert.deepEqual(users.list(),[{name:'Morgan'}])
})

test('无效参数和不够四个字符的口令不能建档，关闭后不再签发会话',async t=>{
  const users = accounts(t)
  const valid={mode:'create',name:'学习者',password:'口令测试'}
  const malformed = [{mode:'update'},{name:1},{name:'  '},{name:'a\0b'},
    {name:'\ud800'},{password:{}},{password:'  '},{password:' 🌙🌙🌙 '}]
  for (const bad of [null,{},...malformed.map(item=>({...valid,...item}))]) {
    await assert.rejects(users.enter(bad),{status:400})
  }
  assert.deepEqual(users.list(),[])
  const one = await users.enter(valid)
  const pending = users.enter({...valid,mode:'login'})
  users.close()
  assert.throws(()=>users.resolve(one.token),{status:401})
  await assert.rejects(pending,{status:503})
})
