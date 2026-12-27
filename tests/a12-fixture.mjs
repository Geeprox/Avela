import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {adjustPractice,planReply} from './a15-service.mjs'
import {listeningCue} from './a17-paired.mjs'
import {listeningOffer,offerReply} from './a18-paired.mjs'
import {answerTo,inClassNote,other as newQuestion,sameLesson} from './a14-lesson.mjs'
import {moment,note,reactions,responseToHint,suggestion} from './a13-cases.mjs'

export const words=['How did you get into gardening?', 'What made you join the choir?']
export const method='让我先说完，卡住时再借我半句。'
export const approved='我说到一半，给我点时间。'
const results=[
  ['借着句首，问起邻居种菜的经历。','先听了提问的开头','prompted','在屋顶花园遇到邻居'],
  ['自己问起新朋友加入合唱团的原因。','自己组织了整句话','independent','和朋友聊音乐']
]
export function simulation() {
  const calls=[]
  const provider=createProvider({fetchImpl:async(url,req)=>{
    const payload=JSON.parse(req.body)
    if (payload.text?.format?.name==='avela_visual') return Response.json({output:[{type:'message',role:'assistant',
      content:[{type:'output_text',text:JSON.stringify({change:'keep',material:null,opportunity:''})}]}]})
    calls.push(payload.session??payload)
    if (payload.transport) return Response.json({transport:{sdp:'answer'}})
    const offer=offerReply(payload)
    if (offer) return offer
    const answer=answerTo(payload.input.at(-1).content)
    if (answer) return reply(answer)
    let text=payload.input.at(-1).content==='Oh, nice.'?suggestion:'I went with a friend who loves to sing.'
    const spec=payload.text?.format
    if (spec?.name==='avela_plan') {
      const data=JSON.parse(payload.input[0].content)
      const responsePlan=planReply(data)
      if (responsePlan) return reply(JSON.stringify({...responsePlan,...spec.schema.properties.connections && {connections:[]}}))
      const {lesson,previous}=data
      if (lesson.messages.some(m=>m.text===newQuestion)) return reply(JSON.stringify(inClassNote(lesson.messages)))
      const response=lesson.messages.find(x=>x.text===reactions.boundary)
      if (response) return reply(JSON.stringify(note(response.ref)))
      const sample=lesson.messages.find(x=>words.includes(x.text))
      const index=words.indexOf(sample.text)
      const [finding,help,support,context]=results[index]
      const profile=[{skill:'顺着细节追问',basis:'observed',support,ref:sample.ref,context,
        finding,help,evidence:'接着朋友提到的爱好问了一句',reliability:'只看到文字',probe:''}]
      const earlier=previous?.profile?.find(x=>x.basis==='observed')??previous?.history?.find(x=>x.basis==='observed')
      const connections=earlier && index ? [{earlierRef:earlier.ref,currentRef:sample.ref,material:'changed',outcome:'met'}] : []
      text=JSON.stringify({decision:'revise',destination:'能和陌生人聊下去',focus:'听到新鲜事，顺着聊下去',
        assessment:'遇到有意思的细节，已经试过接着问。',next:'听完回答，说说自己的经历。',method,
        adjustment:'',course:[],milestones:[],profile,scene:null,today:null,...spec.schema.properties.connections && {connections}})
    }
    return reply(text)
  }})
  function reply(text) {
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }
  return {provider,calls}
}

export async function exercise({post,invoke,who,other,restore}) {
  const {provider,calls}=simulation()
  const scope={...who,comparison:false,intent:'learn'}
  const service=(path,extra={})=>invoke('/api/'+path,{...scope,...extra},provider)
  const route=(path,extra={})=>post('/api/'+path,{...scope,...extra})
  const change=async item=>{
    const result=await post('/api/memory/commit',{learnerSession:scope.learnerSession,revision:scope.memoryRevision,changes:[item]})
    scope.memoryRevision=result.revision
    return result
  }
  const reopen=async()=>{
    if (restore) scope.learnerSession=await restore()
    return route('plan/read')
  }
  const input=()=>JSON.stringify(calls.at(-1).input)
  for (const [index,text] of words.entries()) {
    const messages=[{role:'assistant',text:index?'I joined a choir.':'I love gardening. How did you ...?'},
      {role:'user',text,turnId:crypto.randomUUID()}]
    const {record}=await service('plan',{messages})
    assert(!record.study && !record.plan?.connections)
    assert.equal(!!record.connections,index>0)
    scope.version=record.version
  }
  const course=await reopen()
  const {messages:conversation}=moment('boundary')
  const {record}=await service('plan',{messages:conversation})
  scope.version=record.version
  const saved=await reopen()
  assert.equal(saved.plan.method,method)
  assert.equal(saved.plan.destination,course.plan.destination)
  const anchor=conversation.at(-1).turnId
  assert.equal(saved.plan.revisit?.sourceId,anchor)
  assert.equal(saved.plan.profile.find(item=>item.provenance.id===anchor).basis,'self')
  const feedback=Object.values(responseToHint)
  const [pair]=saved.connections
  assert.deepEqual([pair.before.support,pair.after.support,pair.material,pair.outcome],['prompted','independent','changed','met'])
  const evidenceId=pair.before.provenance.id
  await listeningOffer({service,route,reopen,calls,other,prior:pair.before.finding})
  const opening={opening:true}
  for (const [path,extra] of [['chat',opening],['live',{sdp:'offer'}]]) {
    await service(path,extra)
    assert(input().includes('connections') && !input().includes(evidenceId))
    assert(input().includes(pair.before.finding) && input().includes(pair.after.finding))
    assert(feedback.every(x=>input().includes(x)))
    assert(!input().includes(anchor) && !input().includes(reactions.boundary))
  }
  for (const extra of [{intent:'free'},{memoryRevision:null},...other?[other]:[]]) {
    await service('chat',{messages:[{role:'user',text:'Hi'}],...extra})
    assert(feedback.every(x=>!input().includes(x)))
  }
  const ja={language:'日语',version:0,...opening}
  await service('chat',ja)
  assert(!input().includes(method))
  const result=await change({op:'adopt',language:scope.language,version:scope.version,text:approved})
  const entry=result.items.find(x=>x.text===approved)
  await reopen()
  await service('chat',ja)
  assert(input().includes(approved))
  for (const secret of [method,pair.before.finding,pair.after.finding,evidenceId,...feedback]) assert(!input().includes(secret))
  const messages=[{role:'user',text:'こんにちは'}]
  for (const extra of [{intent:'free'},{memoryRevision:null},...other?[other]:[]]) {
    await service('chat',{...ja,opening:false,messages,...extra})
    assert(!input().includes(approved))
  }
  await change({op:'localize',id:entry.id})
  await service('chat',ja)
  assert(!input().includes(approved))
  await service('chat',opening)
  assert(input().includes(approved) && input().includes(pair.before.finding))
  const updated=await route('plan/retract',{evidenceId})
  scope.version=updated.version
  const remaining=await reopen()
  assert(!remaining.connections)
  const history=await route('plan/history')
  assert(history.items.some(x=>x.provenance.id===pair.after.provenance.id))
  await service('live',{sdp:'offer'})
  assert(!input().includes(pair.before.finding))
  const withdrawn=await route('plan/retract',{evidenceId:anchor})
  scope.version=withdrawn.version
  const read=await reopen()
  assert(!read.plan?.revisit)
  assert(!JSON.stringify(await route('plan/history')).includes(responseToHint.finding))
  for (const [path,extra] of [['chat',opening],['live',{sdp:'offer'}]]) {
    await service(path,extra)
    assert(feedback.every(x=>!input().includes(x)))
  }
  await sameLesson({scope,service,route,reopen,otherUser:other,input})
  await adjustPractice({scope,service,route,reopen,input})
  await listeningCue({scope,service,route,reopen,input,other,reply:words[0]})
}
