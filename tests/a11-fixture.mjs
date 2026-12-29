import {keepVisual,emptyPreparation} from './visual-fixture.mjs'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'

export const offer={question:'哪种帮助让你下次更容易接住新话题？',methods:['听一句开头','先留一点时间'],
  burden:'在原来的闲聊里试试，想停就停。',check:'换一个搭档后，能自己接着问下去吗？'}
const opening='I just signed up for a calligraphy class.'
const task={place:'等车时闲聊',partner:'刚认识的乘客',skill:'从对方刚说的事情接着聊',opening,hint:'想想对方为什么喜欢它。'}
const facts=[
  ['What got you into pottery?', '听过开头后，问起朋友为何喜欢陶艺。','老师先给了问句开头','prompted'],
  ['How was your first class?', '自己问起初次上课的感受。','只留出思考时间','independent']
]
export const words=facts.map(x=>x[0])
export const utterance=text=>({role:'user',text,turnId:crypto.randomUUID()})
const draft={decision:'revise',focus:'和刚认识的人继续聊',destination:'旅行时自然闲聊',
  assessment:'试着跟进了朋友提到的爱好。',next:'',method:'',adjustment:'',course:[],milestones:[],profile:[],scene:null,today:null}
export function simulation(scene=task) {
  const calls=[]
  const provider=createProvider({fetchImpl:async(url,req)=>{
    const payload=JSON.parse(req.body)
    const prepared=emptyPreparation(payload)
    if(prepared)return prepared
    if (payload.text?.format?.name==='avela_visual') return keepVisual(payload)
    calls.push(payload.session??payload)
    if (payload.transport) return Response.json({transport:{sdp:'answer'}})
    const spec=payload.text?.format
    let text='I started learning pottery last weekend.'
    if (spec?.name==='avela_plan') {
      const {lesson}=JSON.parse(payload.input[0].content)
      const schema=spec.schema.properties
      const sample=lesson.messages.find(x=>words.includes(x.text))
      if (schema.proposal) text=JSON.stringify({decision:'keep',proposal:offer})
      else if (schema.trials && sample) {
        const index=words.indexOf(sample.text)
        const [,finding,help,support]=facts[index]
        const item={skill:'顺着兴趣接话',basis:'observed',finding,help,support,evidence:'根据爱好提问',
          ref:sample.ref,probe:'',context:'认识新邻居',reliability:'只观察到文字作答'}
        text=JSON.stringify({...draft,profile:[item],trials:[
          {method:offer.methods[index],ref:sample.ref,reflectionRef:'',effort:'试着问了一次'}]})
      } else text=JSON.stringify({...draft,focus:'聊旅途见闻'})
    } else if (spec?.name==='transfer_scene') text=JSON.stringify(scene)
    else if(spec?.name==='partner_review')text=JSON.stringify({status:'independent',
      exchange:'direct',learner:0,listener:1,feedback:'问到了她为什么开始学书法。'})
    else if (spec?.name==='transfer_assess') text=JSON.stringify({status:'independent',feedback:'问到了新朋友感兴趣的事。'})
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  return {provider,calls}
}

export async function exercise({post,invoke,who,restore}) {
  const {provider,calls}=simulation()
  let scope={...who,comparison:true,intent:'learn'}
  const service=(path,extra={})=>invoke('/api/'+path,{...scope,...extra},provider)
  const route=(path,extra={},status=200)=>post('/api/plan/'+path,{...scope,...extra},null,status)
  const study=(action,extra={})=>route('study',{action,...extra})
  function update(record) {
    scope={...scope,version:record.version,studyId:record.study?.id}
    return record
  }
  const plan=async (text,extra)=>update((await service('plan',{messages:[utterance(text)],...extra})).record)
  const proposed=await plan('可以先一起商量几种办法吗？')
  assert.equal(proposed.study.status,'proposed')
  assert(!proposed.plan?.studyChange)
  await service('chat',{studyId:undefined,opening:true})
  assert(!JSON.stringify(calls.at(-1)).includes(offer.question))
  const active=update(await study('accept'))
  assert.notEqual(active.study.id,proposed.study.id)
  await plan(words[0])
  const {study:{trials}}=await plan(words[1])
  assert.equal(trials.length,2)
  const sourceId=trials[0].sourceId
  const next=await plan('今天我想聊点别的。',{studyId:undefined,comparison:false})
  assert.equal(next.study.trials.length,2)
  assert(!JSON.stringify(calls.at(-1)).includes(offer.question))
  const scene=await service('transfer',{phase:'scene',sourceId})
  assert(!Object.hasOwn(scene.task,'hint'))
  assert(JSON.parse(calls.at(-1).input[0].content).target)
  const challenge=scene.challenge
  const {hint}=await study('hint',{sourceId,challenge})
  assert.equal(hint,task.hint)
  const answer='What made you pick that one?'
  const rated=await service('transfer',{phase:'assess',task:{opening:'fake'},answer,sourceId,
    support:'none',elapsedMs:20800,shownHint:false,challenge})
  assert.equal(rated.status,'prompted')
  assert(!rated.item)
  const blind=JSON.parse(calls.at(-1).input[0].content)
  assert.deepEqual(blind,{language:scope.language,...task,answer,help:'prompted'})
  assert(!JSON.stringify(calls.at(-1)).includes(offer.methods[0]))
  const confirm={action:'save',receipt:rated.receipt,material:'new',note:'多想几秒会更好。'}
  await route('study',{...confirm,receipt:crypto.randomUUID()},409)
  const saved=update(await study('save',{...confirm,status:'independent'}))
  assert.equal(saved.study.checks[0].status,'prompted')
  assert(!JSON.stringify(saved).includes(answer))
  await route('study',confirm,409)
  if (restore) scope.learnerSession=await restore()
  const back=await route('read')
  assert.equal(back.study.checks[0].note,confirm.note)
  const otherTask={...task,opening:'There is a new teacher at the community studio.'}
  const nextTeacher=simulation(otherTask)
  const again=extra=>invoke('/api/transfer',{...scope,sourceId,...extra},nextTeacher.provider)
  const issued=await again({phase:'scene'})
  const spoken=[{role:'user',voice:true,text:'Did you sign up for the class?'},{role:'assistant',voice:true,text:'I signed up yesterday.'}]
  const response=await again({phase:'assess',challenge:issued.challenge,turns:spoken,support:'none',elapsedMs:17500})
  assert(!response.item)
  assert.equal(response.status,'independent')
  const second=update(await study('save',{receipt:response.receipt,material:'new'}))
  assert.equal(second.study.checks[1].exchange,'direct')
  assert.equal(second.study.checks[1].medium,'voice')
  assert(!JSON.stringify(second).includes(spoken[0].text))
  await service('live',{sdp:'offer'})
  assert(JSON.stringify(calls.at(-1).input).includes('direct'))
  assert(JSON.stringify(calls.at(-1).input).includes(confirm.note))
  assert(!JSON.stringify(calls).includes(scope.studyId))
  assert(!JSON.stringify(calls).includes(sourceId))
  for (const extra of [{comparison:false},{intent:'free'},{memoryRevision:null},
    {messages:[{role:'user',text:'停止比较'}]}]) {
    await service('chat',{messages:[{role:'user',text:'上次聊到哪了？'}],...extra})
    assert(!JSON.stringify(calls.at(-1)).includes(confirm.note))
  }
  const stale=scope.studyId
  const paused=update(await study('pause'))
  assert.equal(paused.study.status,'paused')
  await route('study',{action:'resume',studyId:stale},409)
  const resumed=update(await study('resume'))
  assert.equal(resumed.study.checks.length,2)
  const removed=update(await route('retract',{evidenceId:sourceId}))
  assert(!JSON.stringify(removed).includes(confirm.note))
  const gone=update(await study('discard'))
  assert(!gone.study)
  if (restore) scope.learnerSession=await restore()
  assert(!(await route('read')).study)
}
