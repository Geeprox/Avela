import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'

async function classroom(t) {
  const calls=[]
  const response=Promise.withResolvers()
  const started=Promise.withResolvers()
  const provider={async plan(input,key,signal) {
    calls.push(input)
    started.resolve(signal)
    return response.promise
  }}
  const {server,origin,url}=await launch({vault:{get:async()=>'fixture'},provider})
  t.after(()=>{
    response.resolve({unchanged:true})
    server.closeAllConnections()
    server.close()
  })
  let learnerSession
  async function send(path,body={},status=200) {
    const r=await fetch(origin+'/api/'+path,{method:'POST',headers:{
      origin,authorization:'Bearer '+url.split('#')[1],'content-type':'application/json'
    },body:JSON.stringify({learnerSession,language:'英语',...body})})
    assert.equal(r.status,status,path)
    return r.json()
  }
  const login=(mode='create')=>send('learners/enter',{mode,name:'Kit',password:'synthetic'})
  learnerSession=(await login()).token
  const first={version:0,memoryRevision:0,auto:true,background:true,firstReview:true,intent:'learn',
    operation:crypto.randomUUID(),messages:[{role:'user',voice:false,text:'我想跟同事聊聊周末。'}]}
  return {send,login,calls,response,started:started.promise,first}
}

test('首次同意只随现有证据一起落盘，迟到的重试不重复生成',async t=>{
  const {send,login,calls,response,started,first}=await classroom(t)
  const pending=send('plan',first)
  await started
  const before=await send('plan/read')
  assert.equal(before.review.operation,first.operation)
  assert.equal(before.automatic,false)
  assert.equal(before.version,0)
  response.resolve({plan:{focus:'周末闲谈'}})
  const {record}=await pending
  assert.equal(record.automatic,true)
  assert.equal(record.version,1)
  const after=await send('plan/read',{learnerSession:(await login('login')).token})
  assert.equal(after.plan.focus,'周末闲谈')
  assert.equal(after.automatic,true)
  assert.equal((await send('plan',first)).replayed,true)
  assert.equal(calls.length,1)
})

test('新档案、空白输入、拒绝、不参加及已关闭的设置都不能推导出首次同意',async t=>{
  const {send,calls,response,first}=await classroom(t)
  response.resolve({plan:{focus:'不应写入'}})
  for(const fields of [{firstReview:undefined},{firstReview:1},{firstReview:'true'},{background:false}])
    await send('plan',{...first,...fields},409)
  await send('plan',{...first,intent:'free'},403)
  await send('plan',{...first,messages:[{role:'user',text:'这次别评估我'}]},403)
  await send('plan',{...first,messages:[{role:'user',text:'今天别记录'}]},400)
  await send('plan',{...first,messages:[{role:'assistant',text:'你好'}]},400)
  await send('plan',{...first,messages:[]},400)
  await send('plan',{...first,operation:undefined},400)
  await send('plan/save',{version:0,memoryRevision:0,automatic:false,brief:''})
  await send('plan',first,409)
  await send('plan',{...first,version:1},409)
  assert.equal((await send('plan/read')).automatic,false)
  assert.equal(calls.length,0)
})

test('首次整理无结论或本人取消时，不产生空课程或长期同意',async t=>{
  const {send,response,first}=await classroom(t)
  response.resolve({unchanged:true})
  await send('plan',first)
  assert.equal((await send('plan',first)).replayed,true)
  const next={...first,operation:crypto.randomUUID()}
  await send('plan/cancel',next)
  await send('plan',next,409)
  const after=await send('plan/read')
  assert.equal(after.version,0)
  assert.equal(after.automatic,false)
  assert.equal(after.plan,null)
})

test('另一窗口关闭自动整理时，撤销已受理的首次整理和旧结果',async t=>{
  const {send,response,first,started,login}=await classroom(t)
  const pending=send('plan',first,409)
  const signal=await started
  const other=(await login('login')).token
  await send('plan/save',{learnerSession:other,version:0,memoryRevision:0,automatic:false,brief:''})
  assert(signal.aborted)
  response.resolve({plan:{focus:'旧结果'}})
  await pending
  const after=await send('plan/read')
  assert.equal(after.version,1)
  assert.equal(after.automatic,false)
  assert.equal(after.plan,null)
})
