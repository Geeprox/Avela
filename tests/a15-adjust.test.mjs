import {test} from 'node:test'
import assert from 'node:assert/strict'
import {request,guidance} from '../server/planning.mjs'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord} from '../server/recall.mjs'
import {brief,course,firstWords,language,oldEvidence,recent,start} from './a15-cases.mjs'

const {before,contrast,current}=oldEvidence('share')
const prior={language,brief,history:[contrast],plan:{...current,profile:[before],
  today:{title:'问近况',why:'让对话继续',activity:'追问近来的变化',check:'能接着问吗？'},
  scene:{title:'初见',place:'车站',role:'旅伴',situation:'聊起旅行经历'}}}
const fact={ref:'message:3',basis:'self',support:'unknown',skill:'分享经历',finding:'你想接一句自己的经历，觉得总提问太像采访。',
  context:'聊起乐队',help:'老师问了当时的想法',evidence:'本人解释了停顿的原因',reliability:'尚未看到独立回应',probe:''}
const revisit={ref:fact.ref,question:'你想讲自己的经历时，难在找到开头吗？',reconsider:'若能自己接话，就先听故事。'}
const draft={decision:'adjust',destination:'',course:[],milestones:[],assessment:'',profile:[fact],insights:[],connections:[],revisit,
  focus:'接一句自己的经历',method:'借对方说的细节自然开头',next:'听你说说自己的爱好',adjustment:'你想让交流更有来有往。',
  today:{title:'你也有过吗',why:'你有类似的经历想聊',activity:'从对方的爱好聊到自己的趣事',check:'能自然接话吗？'},scene:null}

function prepare(lesson=recent('share'),record=prior) {
  const {payload,read}=request('plan','stub','',{memories:[],...lesson},record)
  return {choices:payload.text.format.schema.properties.decision.enum,messages:JSON.parse(payload.input[0].content).lesson.messages,
    read:fields=>read(JSON.stringify({...draft,...fields}))}
}

test('T7 本人的新解释可改变眼前练习，旧方向、课程、里程碑和已有判断原样保留',t=>{
  const lesson=recent('share')
  const {choices,read}=prepare(lesson)
  for (const option of ['keep','note','revise','adjust']) assert(choices.includes(option),option)
  const other=course('change')
  const changed=read({destination:other.destination,course:[],milestones:[],profile:[{...fact,ref:'previous:0',basis:'observed'},fact]})
  for (const key of ['today','focus','method','next','adjustment','scene']) assert.deepEqual(changed[key],draft[key])
  for (const key of ['destination','course','milestones','insights']) assert.deepEqual(changed[key],prior.plan[key])
  assert.equal(changed.revisit.sourceId,lesson.messages.at(-1).turnId)
  assert.equal(changed.adjustSourceId,changed.revisit.sourceId)
  assert.equal(changed.profile[0].basis,'self')
  assert.deepEqual(changed.profile.slice(1),[before])
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const write=(version,plan)=>db.writePlan({language,version,revision:0,automatic:true,brief,plan})
  write(0,{...prior.plan,profile:[before,contrast]})
  write(1,changed)
  const next=lessonRecord(db,language,firstWords())
  assert(!('adjustSourceId' in next.plan))
  assert.deepEqual(next.plan.insights,prior.plan.insights)
  const advice=guidance(next)
  assert.equal(advice.today.activity,draft.today.activity)
  assert.equal(advice.revisit.basis.finding,fact.finding)
  assert(!JSON.stringify(advice).includes(changed.revisit.sourceId))
  assert.throws(()=>prepare(lesson,next).read(),{status:502})
  db.reviseEvidence({language,revision:0,version:next.version,id:changed.revisit.sourceId})
  const after=JSON.stringify(guidance(lessonRecord(db,language,firstWords())))
  for (const removed of [fact.finding,draft.today.activity,revisit.question]) assert(!after.includes(removed))
})

test('T6/T7 只有一条新的语音表现也可以调整，允许无情境和不布置任务',()=>{
  const lesson=firstWords('I play the piano for my son, too.')
  lesson.messages[0].voice=true
  const observation={...fact,basis:'observed',ref:'message:0',finding:'接着别人的爱好说了自己的经历。',
    support:'independent',evidence:'语音转写中提到了自己的乐器和家人',help:'未见提示',reliability:'只能核对转写'}
  const {read}=prepare(lesson)
  const result=read({today:null,scene:null,focus:'让对话自然延续',profile:[observation],revisit:{...revisit,ref:observation.ref}})
  assert.equal(result.today,null)
  assert.equal(result.focus,'让对话自然延续')
  assert.equal(result.profile[0].provenance.source,'voice')
  assert.equal(result.revisit.sourceId,lesson.messages[0].turnId)
  assert.equal(read({decision:'keep'}),prior.plan)
  assert.deepEqual(prepare().read({decision:'note'}).today,prior.plan.today)
  assert.equal(prepare().read({decision:'revise',destination:'换个长期方向'}).destination,'换个长期方向')
})

test('T6 同课旧发言仍可供理解，只有新依据可供调课，后续决定不沿用提交标记',()=>{
  const lesson=recent('share')
  lesson.messages[1].turnId=before.provenance.id
  const {messages,read}=prepare(lesson)
  assert.equal(messages[1].text,lesson.messages[1].text)
  assert.deepEqual(messages.filter(m=>m.fresh).map(m=>m.ref),[fact.ref])
  assert(!JSON.stringify(messages).includes(lesson.messages[3].turnId))
  const profile=[{...fact,ref:'message:1'},fact]
  const changed=read({profile})
  assert.deepEqual(changed.profile.map(row=>row.provenance.id),[lesson.messages[3].turnId,before.provenance.id])
  assert.throws(()=>read({profile,revisit:{...revisit,ref:'message:1'}}),{status:502})
  const next=prepare(recent('share'),{...prior,plan:changed})
  for (const decision of ['note','keep','revise']) assert(!('adjustSourceId' in next.read({decision})))
})

test('T3/T8 免评估、无长期建议、旧课堂、跨语言、重复或缺失发言均不能启用局部调整',()=>{
  const lesson=firstWords('我想讲讲自己的经历。')
  const [user]=lesson.messages
  const one=extra=>({...lesson,messages:[{...user,...extra}]})
  const cases=[
    [start],[{...lesson,intent:'free'}],[{...lesson,intent:undefined}],
    [lesson,{language,brief}],[lesson,{language,plan:{profile:[before]}}],[lesson,{...prior,language:'日语'}],
    [one({contextOnly:true})],[one({gapBefore:true})],[one({role:'assistant'})],[one({text:'改练日语'})],
    [one({turnId:undefined})],[one({turnId:'bad'})],[one({turnId:before.provenance.id})],[one({turnId:contrast.provenance.id})],
    [{...lesson,messages:[user,user]}],[{...lesson,messages:[user,{...firstWords().messages[0],index:0}]}]
  ]
  for (const [body,record] of cases) {
    const {choices,read}=prepare(body,record)
    assert(!choices.includes('adjust'),JSON.stringify(body))
    assert.throws(()=>read({profile:[{...fact,ref:'message:0'}],revisit:{...revisit,ref:'message:0'}}),{status:502})
  }
})

test('T6 调整只认一条直接对应的本课新事实，旁边有合格依据也不能替换所引的旧记录或缺口',()=>{
  const lesson=recent('share')
  const {read}=prepare(lesson)
  for (const fields of [{revisit:null},{revisit:{...revisit,question:''}},{revisit:{...revisit,ref:'message:2'}},
    {profile:[]},{profile:[fact,fact]},{profile:[{...fact,basis:'hypothesis'}]},
    ...['previous:0','history:0','brief'].map(ref=>({profile:[fact,{...fact,ref,basis:ref==='brief'?'self':'observed'}],
      revisit:{...revisit,ref}}))]) assert.throws(()=>read(fields),{status:502})
  const last=lesson.messages.at(-1)
  for (const patch of [{gapBefore:true},{turnId:undefined},{turnId:contrast.provenance.id}]) {
    lesson.messages[3]={...last,...patch}
    const mixed=prepare(lesson)
    assert(mixed.choices.includes('adjust'))
    assert.throws(()=>mixed.read(),{status:502})
  }
})
