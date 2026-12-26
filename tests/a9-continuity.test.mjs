import test from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'

const lesson={language:'英语',memoryRevision:0,version:1,auto:true,background:true,intent:'learn',
  messages:[{role:'user',text:'I was curious about her new dog.'}]}
async function setup(t) {
  const started=Promise.withResolvers(), finish=Promise.withResolvers()
  const requests=[]
  const provider=createProvider({fetchImpl:async(url,opts)=>{
    requests.push(JSON.parse(opts.body))
    return Response.json({transport:{sdp:'answer'}})
  }})
  let calls=0
  provider.plan=async(body,key,signal)=>{
    calls++
    started.resolve(signal)
    return finish.promise
  }
  const {server,origin,url}=await launch({vault:{get:async()=>'stub'},provider})
  t.after(()=>{finish.resolve({unchanged:true});server.closeAllConnections();server.close()})
  async function send(path,body,status=200,signal) {
    const r=await fetch(origin+'/api/'+path,{method:'POST',headers:{origin,authorization:'Bearer '+url.split('#')[1],
      'content-type':'application/json'},body:JSON.stringify(body),signal})
    assert.equal(r.status,status,path)
    return r.json()
  }
  async function login(name,mode='create'){
    const {token}=await send('learners/enter',{mode,name,password:'synthetic'})
    return {learnerSession:token,language:'英语'}
  }
  const a=await login('one')
  await send('plan/save',{...a,memoryRevision:0,version:0,brief:'想聊得更深入',automatic:true})
  const params={...a,...lesson,operation:crypto.randomUUID()}
  return {a,params,send,login,started:started.promise,finish,requests,calls:()=>calls}
}
test('T7 关页不终止已受理的自动备课，重登可查状态、读回结果且同一操作只处理一次',async t=>{
  const {a,params,send,login,started,finish,calls}=await setup(t)
  const client=new AbortController()
  const pending=send('plan',params,200,client.signal)
  const serverSignal=await started
  client.abort()
  await assert.rejects(pending,{name:'AbortError'})
  const again=await login('one','login')
  assert.equal(serverSignal.aborted,false)
  const before=await send('plan/read',again)
  assert.equal(before.review?.operation,params.operation)
  assert.equal((await send('plan/read',await login('two'))).review,undefined)
  assert.equal((await send('plan/read',{...a,language:'日语'})).review,undefined)
  await send('plan',params,409)
  finish.resolve({plan:{focus:'留意对方透露的细节'}})
  const after=await send('plan/read',again)
  assert.equal(after.version,2)
  assert.equal(after.plan.focus,'留意对方透露的细节')
  assert.equal(after.review,undefined)
  assert.equal((await send('plan',params)).replayed,true)
  assert.equal(calls(),1)
})

test('T8 明确停止后，迟到的自动备课不能写回含本次信息的建议',async t=>{
  const {a,params,send,started,finish}=await setup(t)
  const pending=send('plan',params,409)
  await started
  const cancel={...a,operation:params.operation,version:1}
  await send('plan/cancel',cancel)
  finish.resolve({plan:{focus:'已经撤回'}})
  await pending
  await send('plan',params,409)
  assert.equal((await send('plan/read',a)).plan,null)
})
for (const op of ['plan/forget','learners/leave','memory/commit']) {
  test('T8 '+op+' 使旧的整理失效，不留给下次登录也不能迟到写回',async t=>{
    const {a,params,send,login,started,finish}=await setup(t)
    const again=await login('one','login')
    const pending=send('plan',params,409)
    const signal=await started
    if (op==='plan/forget') await send(op,{...a,version:1,memoryRevision:0})
    if (op==='learners/leave') await send(op,a)
    if (op==='memory/commit') await send(op,{learnerSession:a.learnerSession,revision:0,changes:[
      {op:'add',item:{kind:'goal',text:'准备换个方向',language:'英语',scope:'language'}}]})
    finish.resolve({plan:{focus:'过时的内容'}})
    await pending
    const fresh=await send('plan/read',again)
    assert.equal(fresh.review,undefined)
    assert.equal(fresh.plan,null)
    assert(signal.aborted)
  })
}

test('T8 只有授权的学习会话可提交后台备课，重投保留决定不会再调用模型',async t=>{
  const {params,send,finish,calls}=await setup(t)
  finish.resolve({unchanged:true})
  await send('plan',{...params,auto:false},400)
  await send('plan',{...params,operation:undefined},400)
  await send('plan',{...params,messages:[]},400)
  await send('plan',{...params,intent:'free'},403)
  await send('plan',{...params,messages:[{role:'user',text:'这段话不要写进我的学习档案'}]},400)
  assert.equal(calls(),0)
  assert.equal((await send('plan',params)).record.version,1)
  assert.equal((await send('plan',params)).replayed,true)
  assert.equal(calls(),1)
})

test('T7 Live 按需查找属于当前档案且未撤回的学习线索，不暴露原话、标识或其他语言表现',async t=>{
  const {a,send,requests,login}=await setup(t)
  const item={kind:'observation',scope:'language',language:'英语',source:'voice',support:'prompted',
    text:'提醒后能问出下次开窑的时间',evidence:'sample-utterance-not-shared'}
  const {items}=await send('memory/commit',{learnerSession:a.learnerSession,revision:0,changes:[{op:'add',item},
    {op:'add',item:{...item,language:'日语',text:'开窑时的日语表现'}}]})
  const query={...a,query:'开窑',version:1,memoryRevision:1,intent:'learn'}
  await send('live',{...query,sdp:'offer'})
  const delegation=requests.at(-1).session.delegation.responses
  assert(delegation.tools?.some(t=>t.name==='recall_learning'))
  for(const opts of [{intent:'free'},{memoryRevision:null},{learnerSession:undefined}]) {
    await send('live',{...query,...opts,sdp:'offer',...('learnerSession' in opts?{memoryRevision:0}:{})})
    assert(!requests.at(-1).session.delegation.responses.tools?.length)
  }
  const result=JSON.stringify(await send('lesson/recall',query))
  assert.match(result,/提醒后能问出下次开窑的时间/)
  assert.match(result,/prompted/)
  for(const forbidden of [items[0].id,items[1].id,item.evidence,'日语表现',a.learnerSession]) assert(!result.includes(forbidden))
  await send('lesson/recall',{...query,version:0},409)
  await send('lesson/recall',{...query,memoryRevision:null},403)
  await send('lesson/recall',{...query,intent:'free'},403)
  await send('lesson/recall',{...query,learnerSession:undefined},403)
  const b=await login('two')
  assert(!JSON.stringify(await send('lesson/recall',{...b,memoryRevision:0,version:0,intent:'learn',query:'开窑'})).includes('开窑的时间'))
  await send('memory/commit',{learnerSession:a.learnerSession,revision:1,changes:[{op:'delete',id:items.find(i=>i.language==='英语').id}]})
  await send('lesson/recall',query,409)
})
