import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createMemory} from '../server/memory.mjs'
import {request} from '../server/planning.mjs'
import {lessonRecord} from '../server/recall.mjs'
import {brief,course,language,loadCourse,recent} from './a15-cases.mjs'
import {finding,planReply,practice} from './a15-service.mjs'

function classroom(t) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const write=plan=>db.writePlan({language,version:db.plan(language).version,revision:0,brief,automatic:true,plan})
  const history=()=>db.history(language,{limit:100})
  return {db,write,history}
}

function prepare(lesson,prior) {
  const {payload,read}=request('plan','fixture','',{memories:[],...lesson},prior)
  return read(JSON.stringify(planReply(JSON.parse(payload.input[0].content))))
}

test('T7 新依据和调整一起入库，再保存不要求重复提交这条发言',t=>{
  const {db,write,history}=classroom(t)
  const lesson=recent('share')
  const id=lesson.messages.at(-1).turnId
  const draft=prepare(lesson,write(course('share')))
  write(draft)
  const {plan}=db.plan(language)
  assert.equal(plan.today.activity,practice.today.activity)
  assert.equal(plan.revisit.sourceId,id)
  assert(!('adjustSourceId' in plan))
  assert.deepEqual(history().items.map(item=>[item.provenance.id,item.finding]),[[id,finding]])
  assert.deepEqual(write(plan).plan,plan)
  const prior=db.plan(language)
  assert.throws(()=>write(draft),{status:409})
  assert.deepEqual(db.plan(language),prior)
})

test('T6/T8 未被召回的旧发言不能算作新依据，即使内容相同也要回滚同批写入',t=>{
  const {db,write,history}=classroom(t)
  const {seed}=loadCourse(db,'share')
  const lesson=recent('share')
  const prior=lessonRecord(db,language,lesson)
  const hidden=seed.profile.find(item=>!prior.history.some(x=>x.provenance.id===item.provenance.id))
  assert(hidden)
  lesson.messages.at(-1).turnId=hidden.provenance.id
  const draft=prepare(lesson,prior)
  const before=db.plan(language),archive=history()
  const fact=draft.profile[0]
  const extra={...fact,provenance:{...fact.provenance,id:randomUUID()}}
  for (const anchor of [fact,hidden]) {
    assert.throws(()=>write({...draft,profile:[extra,anchor]}),{status:409})
    assert.deepEqual(db.plan(language),before)
    assert.deepEqual(history(),archive)
  }
})

test('T8 复访问题丢失、依据含糊或指向其他发言时整次调整失效，普通计划仍可放弃问题',t=>{
  const {db,write,history}=classroom(t)
  const prior=write(course('share'))
  const draft=prepare(recent('share'),prior)
  const [fact]=draft.profile
  const other={...fact,provenance:{...fact.provenance,id:randomUUID()}}
  const corrected={...fact,provenance:{...fact.provenance,source:'manual',origin:'correction'}}
  for (const patch of [
    {profile:null},{profile:[]},{profile:[fact,fact]},{profile:[corrected]},
    {revisit:null},{profile:[fact,other],revisit:{...draft.revisit,sourceId:other.provenance.id}},
    {profile:[{...fact,provenance:{...fact.provenance,origin:'memory'}}]}
  ]) {
    assert.throws(()=>write({...draft,...patch}),{status:409})
    assert.deepEqual(db.plan(language),prior)
    assert.deepEqual(history().items,[])
  }
  const saved=write({...prior.plan,profile:[other],revisit:draft.revisit})
  assert(!saved.plan.revisit)
  assert.equal(history().items[0].provenance.id,other.provenance.id)
})
