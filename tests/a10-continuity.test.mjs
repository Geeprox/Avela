import {test} from 'node:test'
import assert from 'node:assert/strict'
import {attempts,correction,message,school} from './a10-fixture.mjs'

test('跨课依据在本人授权下进入下次教学，纠正和撤回使旧课与迟到总结失效',async t=>{
  const {provider,calls,shutdown,origin,url}=await school()
  t.after(shutdown)
  const send=async(path,body,status=200)=>{
    const response=await fetch(origin+'/api/'+path,{method:'POST',headers:{origin,authorization:'Bearer '+url.split('#')[1],
      'content-type':'application/json'},body:JSON.stringify(body)})
    assert.equal(response.status,status,path)
    return response.json()
  }
  const student=async name=>({learnerSession:(await send('learners/enter',{mode:'create',name,password:'synthetic'})).token,
    language:'英语',memoryRevision:0,intent:'learn',version:0})
  const a=await student('One'),b=await student('Two')
  const turns=attempts.map(([words])=>message(words))
  for (const turn of turns) {
    const {record}=await send('plan',{...a,messages:[turn]})
    a.version=record.version
  }
  const read=await send('plan/read',a)
  assert.equal(read.plan.profile.length,1)
  assert.deepEqual(read.linkedEvidence.map(x=>x.finding),[attempts[1][3],attempts[0][3]])
  const data=await send('plan/history',a)
  assert.equal(data.items.length,3)
  const initial=data.items.find(x=>x.finding===attempts[0][3])
  const evidenceId=initial.provenance.id
  const recall={...a,query:'露天集市'}
  assert.equal((await send('lesson/recall',recall)).clues[0].help,initial.help)
  await send('lesson/recall',{...recall,intent:'free'},403)
  await send('plan/history',{...a,memoryRevision:null},400)
  await send('plan/history',{...a,memoryRevision:1},409)
  for(const student of [b,{...a,language:'日语',version:0}]) {
    assert.deepEqual((await send('plan/history',student)).items,[])
    await send('plan/correct',{...student,evidenceId,correction},409)
  }
  const has=(value)=>JSON.stringify(calls.at(-1).input).includes(value)
  for(const person of [b,{...a,language:'日语'},{...a,intent:'free'},{...a,memoryRevision:null},a]) {
    await send('live',{...person,sdp:'offer'})
    assert.equal(has(initial.help),person===a)
    assert(!has(attempts[0][0]))
  }
  const started=Promise.withResolvers(),finish=Promise.withResolvers()
  provider.plan=async()=>{started.resolve();await finish.promise;return {plan:read.plan}}
  const pending=send('plan',{...a,messages:[message('Later.')]},409)
  await started.promise
  const corrected=await send('plan/correct',{...a,evidenceId,correction})
  finish.resolve()
  await pending
  await send('lesson/recall',recall,409)
  await send('plan/retract',{...a,evidenceId},409)
  a.version=corrected.version
  assert(!corrected.plan?.insights && !corrected.linkedEvidence)
  await send('chat',{...a,opening:true})
  assert(!has(initial.help) && has(correction) && has(attempts[1][3]))
  assert.equal(JSON.stringify(calls.at(-1).input).split(correction).length,2)
  const changed=(await send('plan/history',a)).items.find(x=>x.finding===correction)
  assert.equal(changed.basis,'self')
  assert.equal(changed.provenance.origin,'correction')
  const clean=await send('plan/retract',{...a,evidenceId:changed.provenance.id})
  a.version=clean.version
  await send('live',{...a,sdp:'offer'})
  assert(!has(initial.help) && !has(correction) && has(attempts[1][3]))
  assert.equal((await send('plan/history',a)).items.length,2)
  for (const value of [...turns.map(x=>x.turnId),a.learnerSession,b.learnerSession,evidenceId])
    assert(!JSON.stringify(calls).includes(value))
  const done=await send('plan/forget',a)
  assert.deepEqual((await send('plan/history',{...a,version:done.version})).items,[])
})
