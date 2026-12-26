import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createChecks,scopeLesson} from '../server/checks.mjs'

const sourceId=randomUUID(),studyId=randomUUID()
const source={skill:'委婉加入活动',finding:'借给出的开始问是否能加入',context:'摄影展'}
const study={id:studyId,status:'active',trials:[{method:'提示句首',sourceId,source}],checks:[]}
const record={language:'英语',version:4,study,plan:{focus:'偶遇新朋友'}}
const body={intent:'learn',language:'英语',memoryRevision:1,comparison:true,studyId,sourceId,version:4}
const task={partner:'同事',place:'茶室',opening:'Our reading club is starting!',skill:'礼貌问能否加入',hint:'请说 Could I?'}
const user={session:'token',id:'owner'}
const fresh=(changes={})=>({...body,...changes})
const failure=fn=>assert.throws(fn,e=>[400,403,409].includes(e.status))

test('T9 仅在本次确切允许时才把已同意的问题带到课堂',()=>{
  assert.equal(scopeLesson(record,body).study,study)
  for(const other of [fresh({comparison:false}),fresh({intent:'free'}),fresh({memoryRevision:null})])
    assert(!scopeLesson(record,other).study)
  for(const other of [fresh({studyId:'old'}),fresh({studyId:undefined})])
    failure(()=>scopeLesson(record,other))
  failure(()=>scopeLesson({...record,study:{...study,status:'paused'}},body))
})

test('T9 已看提示不能伪称独立，题目、提示、对照来源和观察结论都由服务持有',async()=>{
  const checks=createChecks()
  const run=changes=>checks.open(user,record,fresh(changes))
  const work=run({phase:'scene'})
  assert.equal(work.target.skill,source.skill)
  assert(!JSON.stringify(work.target).includes(study.trials[0].method))
  const issued=work.finish({task})
  assert(!issued.task.hint)
  const {challenge}=issued
  const assessment={phase:'assess',challenge,answer:'May I join you?',support:'none',elapsedMs:310,shownHint:false,task:{opening:'faked'}}
  for(const other of [{sourceId:randomUUID()},{version:3},{language:'日语'},{comparison:false},{memoryRevision:2}])
    failure(()=>run({...assessment,...other}))
  failure(()=>checks.open({...user,session:'other'},record,fresh(assessment)))
  const hint=checks.hint(user,record,fresh({challenge}))
  assert.equal(hint.hint,task.hint)
  const answer=run(assessment)
  assert.deepEqual(answer.verified.task,task)
  assert(answer.verified.shownHint)
  const result=answer.finish({status:'independent',feedback:'接住了。',item:{evidence:assessment.answer}})
  assert(!result.item)
  assert.equal(result.status,'prompted')
  failure(()=>run(assessment))
  const save=fresh({receipt:result.receipt,material:'new',note:'希望慢一点'})
  await assert.rejects(checks.save({...user,id:'peer'},record,save,()=>{}),{status:409})
  await assert.rejects(checks.save(user,record,save,async()=>{throw Error('disk unavailable')}),/disk unavailable/)
  const check=await checks.save(user,record,{...save,status:'independent'},value=>value)
  assert.equal(check.status,'prompted')
  assert.equal(check.help,'prompted')
  assert.equal(check.partner,task.partner)
  assert(!JSON.stringify(check).includes(assessment.answer))
  await assert.rejects(checks.save(user,record,save,()=>{}),{status:409})
})

test('T10 已见材料、无机会、旧页面或重复生成都不能充当新的独立达成',async()=>{
  const checks=createChecks()
  const scene=()=>checks.open(user,record,fresh({phase:'scene'})).finish({task})
  const {challenge}=scene()
  assert.throws(scene,{status:422})
  const input=fresh({phase:'assess',challenge,answer:'',support:'noOpportunity',elapsedMs:1})
  checks.hint(user,record,input)
  const work=checks.open(user,record,input)
  const result=work.finish({status:'independent',feedback:'不充分'})
  assert.equal(result.status,'unobserved')
  const save=fresh({receipt:result.receipt,material:'unsure'})
  await assert.rejects(checks.save(user,{...record,version:5},save,()=>{}),{status:409})
  const check=await checks.save(user,record,save,value=>value)
  assert.equal(check.status,'unobserved')
  assert.equal(check.help,'prompted')
  const renewed={...record,study:{...study,checks:[check]}}
  assert.throws(()=>createChecks().open(user,renewed,fresh({phase:'scene'})).finish({task}),{status:422})
  const other={...task,opening:'We are heading out now.'}
  const next=checks.open(user,record,fresh({phase:'scene'})).finish({task:other})
  const second=checks.open(user,record,{...input,answer:'Can I come?',support:'none',challenge:next.challenge})
  const evaluated=second.finish({status:'independent',feedback:'已问能否同行'})
  const known=await checks.save(user,record,{...save,receipt:evaluated.receipt,material:'familiar'},value=>value)
  assert.notEqual(known.status,'independent')
})
