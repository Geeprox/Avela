import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'

async function classroom(t) {
  const calls=[]
  const response=Promise.withResolvers()
  const started=Promise.withResolvers()
  const provider={async plan(input,key,signal) {
    calls.push(input)
    if (!input.background) return {unchanged:true}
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
    },body:JSON.stringify({learnerSession,...path.startsWith('plan') && {language:'英语'},...body})})
    assert.equal(r.status,status,path)
    return r.json()
  }
  const login=(mode='create',name='Kit')=>send('learners/enter',{mode,name,password:'synthetic'})
  learnerSession=(await login()).token
  const first={version:0,memoryRevision:0,auto:true,background:true,firstReview:true,intent:'learn',
    operation:crypto.randomUUID(),messages:[{role:'user',voice:false,text:'我想跟同事聊聊周末。'}]}
  const {operation,version,memoryRevision}=first
  return {send,login,calls,response,started:started.promise,first,query:{operation,version,memoryRevision}}
}

test('首次同意只随现有证据一起落盘，迟到的重试不重复生成',async t=>{
  const {send,login,calls,response,started,first,query}=await classroom(t)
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
  const learnerSession=(await login('login')).token
  const after=await send('plan/read',{learnerSession})
  assert.equal(after.plan.focus,'周末闲谈')
  assert.equal(after.automatic,true)
  assert.equal(after.review,undefined)
  assert.deepEqual(await send('plan/read',{...query,learnerSession}),
    {...after,review:{operation:first.operation,state:'saved'}})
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
  const {send,response,first,query}=await classroom(t)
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
  assert.equal(after.review,undefined)
  assert.deepEqual(await send('plan/read',query),{...after,review:{operation:first.operation,state:'unchanged'}})
})

test('另一窗口关闭自动整理时，撤销已受理的首次整理和旧结果',async t=>{
  const {send,response,first,started,login,query}=await classroom(t)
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
  assert.deepEqual(await send('plan/read',query),after)
})

test('整理中的同一档案不能从另一窗口重复付费，换语言、换人和停止后可单独评估',async t=>{
  const {send,response,first,started,login,query,calls}=await classroom(t)
  const learnerSession=(await login('login')).token
  const other=(await login('create','Sky')).token
  const manual={version:0,memoryRevision:0,intent:'learn',messages:first.messages,auto:false,background:false}
  const pending=send('plan',first,409)
  const signal=await started
  try {
    await send('plan',{...manual,learnerSession,operation:crypto.randomUUID()},409)
    await send('plan',manual,409)
    assert.equal(calls.length,1)
    await send('plan',{...manual,language:'日语'})
    await send('plan',{...manual,learnerSession:other})
    assert.equal(calls.length,3)
    assert.deepEqual((await send('plan/read',{...query,learnerSession})).review,{operation:first.operation,state:'working'})
    for (const fields of [{language:'日语'},{learnerSession:other},{operation:crypto.randomUUID()},{version:1}])
      assert.equal((await send('plan/read',{...query,...fields})).review,undefined)
  } finally {
    await send('plan/cancel',{...query,learnerSession})
    response.resolve({plan:{focus:'已取消'}})
    await pending
  }
  assert(signal.aborted)
  assert.deepEqual((await send('plan/read',query)).review,{operation:first.operation,state:'cancelled'})
  await send('plan',manual)
  assert.equal(calls.length,4)
})

test('按原操作查回失败，拒绝无效标识、缺失的版本和已撤回的记忆授权',async t=>{
  const {send,response,first,started,query,calls}=await classroom(t)
  const pending=send('plan',first,503)
  await started
  response.reject(Object.assign(new Error('暂时无法整理'),{status:503}))
  await pending
  const next={...first,operation:crypto.randomUUID()}
  await send('plan',next,503)
  assert.equal((await send('plan/read')).review.operation,next.operation)
  assert.deepEqual((await send('plan/read',query)).review,{operation:first.operation,state:'failed'})
  for (const fields of [{operation:'?'},{operation:null},{version:undefined},{version:-1},
    {version:'0'},{memoryRevision:undefined},{memoryRevision:null},{memoryRevision:'0'}])
    await send('plan/read',{...query,...fields},400)
  await send('memory/commit',{revision:0,changes:[
    {op:'add',item:{kind:'goal',scope:'language',language:'日语',text:'想听懂车站广播。'}}]})
  await send('plan/read',query,409)
  assert.equal((await send('plan/read',{...query,memoryRevision:1})).review,undefined)
  assert.equal(calls.length,2)
})
