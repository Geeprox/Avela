import {test} from 'node:test'
import assert from 'node:assert/strict'
import {request,guidance} from '../server/planning.mjs'
import {createMemory} from '../server/memory.mjs'
import {moment,note,responseToHint} from './a13-cases.mjs'

const course={destination:'在旅行中聊近况',method:'先聊一件感兴趣的事',focus:'接话',profile:[],
  today:{title:'一个兴趣'},course:[],milestones:[],scene:null,assessment:'上回的课堂'}
const lesson=moment('boundary')
const ref='message:4'
const id=lesson.messages[4].turnId
const candidate=note(ref)
function read(raw,plan=course,body=lesson) {
  return request('plan','stub','',{...body,memories:[]},{language:'英语',plan}).read(JSON.stringify(raw))
}

test('T2/T7 反馈可单独改变下次想弄清的问题，不能借笔记改写原课或把自述当成独立表现',()=>{
  const plan=read({...candidate,method:'排满四周',focus:'背句子'})
  const {revisit}=guidance({plan})
  assert.equal(revisit?.question,responseToHint.question)
  assert.equal(revisit.basis.basis,'self')
  assert.equal(revisit.basis.help,'老师给了问句开头')
  assert(!JSON.stringify(revisit).includes(id))
  assert.equal(plan.revisit.sourceId,id)
  for (const key of ['destination','method','focus','today']) assert.deepEqual(plan[key],course[key])
  assert.equal(read({...candidate,revisit:null}).revisit,undefined)
  assert.equal(read({...candidate,decision:'keep'}),course)
  const observed={...candidate.profile[0],basis:'observed',ref:'message:2'}
  assert.equal(read({...note('message:2'),profile:[observed]}).revisit?.sourceId,lesson.messages[2].turnId)
})

test('T6 笔记只用本课一条新依据，旧引用、重复来源和不确定的引用不能顶替它',()=>{
  const saved=read(candidate)
  const fresh=moment('meaning')
  const previous={...candidate.profile[0],ref:'previous:0'}
  const rerouted={...note('previous:0'),profile:[...candidate.profile,previous],
    revisit:{...note('previous:0').revisit,question:'这个问题不该替换上一次'}}
  assert.deepEqual(read(rerouted,saved,fresh).revisit,saved.revisit)
  assert(!read({...candidate,profile:[...candidate.profile,...candidate.profile]}).revisit)
  assert(!read({...candidate,revisit:{...candidate.revisit,ref:'message:3'}}).revisit)
  const ambiguous=moment('boundary')
  ambiguous.messages[0].turnId=ambiguous.messages[4].turnId
  assert(!read(candidate,course,ambiguous).revisit)
  const duplicate={...saved,profile:[...saved.profile,...saved.profile]}
  assert(!guidance({plan:duplicate}).revisit)
})

test('T8 不把学员整段原话藏在备课问题里，其他合格依据仍可保留',()=>{
  for (const decision of ['note','revise']) for (const field of ['question','reconsider']) {
    const raw={...candidate,decision,revisit:{...candidate.revisit,[field]:'当时说过'+lesson.messages[4].text+'还需要提示吗？'}}
    const plan=read(raw)
    assert(!plan.revisit)
    assert.equal(plan.profile[0].finding,responseToHint.finding)
    assert(!JSON.stringify(guidance({plan})).includes(lesson.messages[4].text))
  }
})

test('T7/T8 新增笔记后，保留有效问题，清掉已经失去依据的问题',()=>{
  const saved=read(candidate)
  const fresh=moment('meaning')
  const raw={...candidate,revisit:null}
  assert.deepEqual(read(raw,saved,fresh).revisit,saved.revisit)
  const full={...saved,profile:[...Array.from({length:35},()=>({basis:'unknown'})),...saved.profile]}
  const plan=read(raw,full,fresh)
  assert.equal(plan.profile.length,36)
  assert(!plan.revisit)
  assert(!guidance({plan}).revisit)
})

test('T8 旧来源标识不能把新问题挂到库里另一条原话上，重读和撤回仍然有效',t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const write=(version,plan)=>db.writePlan({language:'英语',version,revision:0,brief:'',automatic:true,plan})
  const saved=read(candidate)
  write(0,saved)
  assert.equal(db.plan('英语').plan.revisit.sourceId,id)
  write(1,course)
  const changed={...saved.profile[0],finding:'不对应原来的自述'}
  write(2,{...saved,profile:[changed]})
  assert(!db.plan('英语').plan.revisit)
  assert.equal(db.plan('英语').plan.profile[0].finding,responseToHint.finding)
  db.reviseEvidence({language:'英语',revision:0,version:3,id,correction:'那时想再听一遍。'})
  const latest=db.plan('英语')
  assert(!guidance(latest).revisit)
  assert(!JSON.stringify(latest).includes(responseToHint.finding))
})
