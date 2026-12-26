import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'
import {answer,samplePlan} from './family.mjs'

async function setup(t) {
  const calls=[]
  const provider=createProvider({fetchImpl:async (url,req)=>{
    const payload=JSON.parse(req.body)
    calls.push(payload)
    if (payload.transport) return Response.json({transport:{sdp:'answer'}})
    const reply=payload.text ? answer(payload) : 'Good morning!'
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text:reply}]}]})
  }})
  const {server,origin,url}=await launch({vault:{get:async()=>'local-test'},provider})
  t.after(()=>{server.closeAllConnections();server.close()})
  async function send(path,body,status=200) {
    const r=await fetch(origin+'/api/'+path,{method:'POST',headers:{origin,authorization:'Bearer '+url.split('#')[1],
      'content-type':'application/json'},body:JSON.stringify(body)})
    assert.equal(r.status,status,path)
    return r.json()
  }
  async function enter(name) {
    const {token}=await send('learners/enter',{mode:'create',name,password:'fake-password'})
    return {learnerSession:token,language:'英语',memoryRevision:0}
  }
  return {calls,send,provider,enter}
}

test('同一浏览器使用不同的教师资料。私人课和其他语言不会带出原计划，身份与口令不进模型',async t=>{
  const {calls,send,enter}=await setup(t)
  const a=await enter('Study-One'),b=await enter('Study-Two')
  const brief='museum-conversation-private'
  await send('plan/save',{...a,version:0,brief,automatic:true,plan:{next:'forged'}})
  const initial=await send('plan/read',a)
  assert.equal(initial.plan,null)
  await send('plan',{...a,version:1,auto:true})
  assert((await send('plan/read',a)).plan)
  assert.equal((await send('plan/read',b)).plan,null)
  await send('live',{...a,sdp:'offer'})
  assert.match(JSON.stringify(calls.at(-1).session.input),/museum-conversation-private/)
  for (const person of [b,{...a,memoryRevision:null},{...a,language:'日语'},{language:'英语',memoryRevision:0}]) {
    await send('live',{...person,sdp:'offer',longTerm:initial})
    assert(!JSON.stringify(calls.at(-1)).includes(brief))
    assert(!JSON.stringify(calls.at(-1)).includes(samplePlan.focus))
  }
  await send('plan',{...b,version:0,auto:true},409)
  await send('plan',{...a,version:2,memoryRevision:null},400)
  await send('plan/read',{},403)
  await send('learners/leave',a)
  await send('plan/read',a,401)
  for (const secret of ['Study-One','Study-Two',a.learnerSession,b.learnerSession,'fake-password'])
    assert(!JSON.stringify(calls).includes(secret))
})

test('删除计划后，尚在路上的调整不能重建它',async t=>{
  const {provider,send,enter}=await setup(t)
  const who=await enter('Lin')
  const started=Promise.withResolvers(),finish=Promise.withResolvers()
  provider.plan=async()=>{started.resolve();await finish.promise;return {plan:samplePlan}}
  const pending=send('plan',{...who,version:0},409)
  await started.promise
  await send('plan/forget',{...who,version:0})
  finish.resolve()
  await pending
  assert.equal((await send('plan/read',who)).plan,null)
})

test('模型返回不完整时保留旧计划，连接检查不触发任何生成',async()=>{
  const routes=[]
  const provider=createProvider({fetchImpl:async(url,req)=>{
    routes.push([url,req.method])
    if (req.method==='GET') return Response.json({id:url.split('/').at(-1)})
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'{}'}]}]})
  }})
  assert.deepEqual(await provider.check({},'local-test'),{live:'可读取',teacher:'可读取'})
  assert.equal(routes.length,2)
  assert(routes.every(([url,method])=>method==='GET' && url.includes('/v1/models/')))
  await assert.rejects(provider.plan({},'local-test'),{status:502})
})

test('T3 / T8 本人拒绝时不调用备课，不记时不注入历史，暂停纠错仍可交流',async t=>{
  const {send,calls,enter}=await setup(t)
  const a=await enter('Private')
  const brief='birthday-visit'
  await send('plan/save',{...a,version:0,brief,automatic:true})
  const body=text=>({...a,version:1,intent:'learn',messages:[{role:'user',text}]})
  await send('plan',body('今天别评估我'),403)
  await send('plan',body('这次不记'),400)
  await send('reflect',body('不要评估我'),403)
  assert.equal(calls.length,0)
  for (const text of ['这次别记','不要用历史','今天不要评估我']) {
    await send('chat',body(text))
    assert(!JSON.stringify(calls.at(-1)).includes(brief))
  }
  await send('chat',body('先别打断我纠错'))
  assert(JSON.stringify(calls.at(-1)).includes(brief))
  assert.equal((await send('plan/read',a)).version,1)
})
test('T8 重投同一次调整不再次生成或写入，撤回后同一操作不能恢复旧计划',async t=>{
  const {send,calls,enter}=await setup(t)
  const a=await enter('Retry')
  const params={...a,version:0,operation:crypto.randomUUID(),messages:[{role:'user',text:'How did you get into it?'}]}
  const {record}=await send('plan',params)
  const id=record.plan.profile[0].provenance.id
  const replay=await send('plan',params)
  assert(replay.replayed)
  assert.equal(replay.record.version,1)
  assert.equal(calls.length,1)
  await send('plan/retract',{...a,version:1,evidenceId:'other'},409)
  await send('plan/retract',{...a,version:1,evidenceId:id})
  await send('plan',params,409)
  assert.equal((await send('plan/read',a)).plan,null)
  await send('live',{...a,intent:'learn',sdp:'offer'})
  assert(!JSON.stringify(calls.at(-1)).includes(record.plan.focus))
})
