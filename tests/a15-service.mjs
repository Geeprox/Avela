import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {brief,course,explanation,firstWords,recent} from './a15-cases.mjs'

export const initialPlan={...course('share'),decision:'revise',assessment:'你想和旅途中遇见的人聊得久一点。',
  revisit:null,insights:[]}
export const finding='你说已经听懂了对方，想聊聊自己的事，担心一直追问像在采访。'
export const practice={decision:'adjust',destination:'',assessment:'',course:[],milestones:[],insights:[],scene:null,
  focus:'顺着一个细节说起自己的经历',method:'聊到相似的爱好时，留点时间给你接话。',
  next:'试着说说一段和音乐有关的小事。',adjustment:'你更想分享自己的经历。',
  today:{title:'我也有过',why:'你有类似的故事想讲。',activity:'从对方的爱好聊到自己的一段回忆。',check:'能让对方接着聊吗？'},
  profile:[{basis:'self',skill:'分享经历',support:'unknown',finding,evidence:'本人解释了停顿的原因',probe:'',
    context:'聊到乐队和吉他',help:'老师问起当时的想法',reliability:'还没看到独立接话的表现'}],
  revisit:{question:'想讲自己的事时，难在找开头还是拿捏时机？',reconsider:'如果能自然接话，就顺着故事聊下去。'}}

export function planReply(data) {
  const last=data.lesson.messages.findLast(m=>m.role==='user')
  if (last?.text===brief || !last && data.brief===brief) return initialPlan
  if (last?.text!==explanation.share) return
  const {ref}=last
  return {...practice,profile:[{...practice.profile[0],ref}],revisit:{...practice.revisit,ref}}
}

export async function adjustPractice({scope,service,route,reopen,input}) {
  scope.version=(await route('plan/save',{brief,automatic:true})).version
  const {record:seed}=await service('plan',firstWords(brief))
  scope.version=seed.version
  assert.equal(seed.plan.assessment,initialPlan.assessment)
  const lesson=recent('share')
  const evidenceId=lesson.messages.at(-1).turnId
  const review={...lesson,auto:true,background:true,operation:randomUUID()}
  const {record}=await service('plan',review)
  assert.equal(record.version,seed.version+1)
  scope.version=record.version
  const saved=await reopen()
  assert.equal(saved.version,record.version)
  assert.equal(saved.brief,brief)
  assert.equal(saved.automatic,true)
  assert.equal(saved.plan.assessment,'')
  assert(!('adjustSourceId' in saved.plan))
  for (const key of ['destination','course','milestones']) assert.deepEqual(saved.plan[key],initialPlan[key])
  for (const key of ['focus','method','next','adjustment','today']) assert.deepEqual(saved.plan[key],practice[key])
  assert.equal(saved.plan.revisit.sourceId,evidenceId)
  const source=(await route('plan/history')).items.find(item=>item.provenance.id===evidenceId)
  assert.equal(source.basis,'self')
  assert.equal(source.finding,finding)
  const visits=[['chat',{opening:true}],['live',{sdp:'offer'}]]
  for (const [path,extra] of visits) {
    await service(path,extra)
    const [{content}]=JSON.parse(input())
    const text=typeof content==='string'?content:content[0].text
    const {longTerm}=JSON.parse(text.slice(text.indexOf('{')))
    assert.equal(longTerm.goal,brief)
    assert.equal(longTerm.destination,initialPlan.destination)
    assert.equal(longTerm.today.activity,practice.today.activity)
    assert.equal(longTerm.revisit.question,practice.revisit.question)
    assert.equal(longTerm.revisit.basis.finding,finding)
    assert.equal(longTerm.revisit.basis.basis,'self')
    assert(!input().includes(evidenceId) && !input().includes(explanation.share))
  }
  scope.version=(await route('plan/retract',{evidenceId})).version
  const remaining=await reopen()
  assert.equal(remaining.brief,brief)
  const history=await route('plan/history')
  const removed=[finding,practice.focus,practice.method,practice.next,practice.adjustment,practice.today.activity,
    practice.revisit.question,practice.revisit.reconsider,evidenceId]
  assert(removed.every(value=>!JSON.stringify([remaining,history]).includes(value)))
  for (const [path,extra] of visits) {
    await service(path,extra)
    assert(input().includes(brief) && removed.every(value=>!input().includes(value)))
  }
}
