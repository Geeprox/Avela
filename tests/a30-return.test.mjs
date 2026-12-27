import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {test} from 'node:test'
import {request,guidance} from '../server/planning.mjs'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord,learningClues} from '../server/recall.mjs'
import {createProvider} from '../server/provider.mjs'

const language='英语', intent='learn'
const scope={language,intent,goal:'想和陌生人多聊几句',memoryRevision:0}
const scenario=prior=>JSON.parse(request('scenario','fixture','',{...scope,warmup:true,messages:[],memories:[]},prior).payload.input[0].content)
const filler=Array.from({length:5},(_,i)=>({basis:'observed',skill:'问时间',finding:'确认发车时间',support:'unknown',evidence:'说明日期',provenance:{at:'2025-03-01',source:'text',id:'old'+i}}))
function classOf(t) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const read=()=>lessonRecord(db,language,scope)
  const save=plan=>db.writePlan({language,revision:0,version:db.plan(language).version,automatic:true,brief:scope.goal,plan})
  return {db,read,save}
}
function attempt(flags={},support='unknown') {
  const turnId=randomUUID()
  const line={role:'user',text:'What brought you here?',turnId,voice:false,...flags}
  const messages=[{role:'assistant',text:'I moved here last summer.'},line]
  const {read}=request('plan','fixture','',{...scope,messages,memories:[]})
  const profile=[{ref:'message:1',basis:'observed',skill:'接话',finding:'追问搬家的原因',support,probe:'',
    provenance:{afterHint:true,possibleRepeat:true},evidence:'问了搬家原因'}]
  const plan=read(JSON.stringify({decision:'revise',destination:scope.goal,next:'',assessment:'',focus:'接话',adjustment:'',
    method:'',milestones:[],course:[],today:null,scene:null,profile,
    revisit:{ref:'message:1',question:'换个话题还想接着聊吗？',reconsider:'对方更想分享。'}}))
  return {turnId,plan}
}

test('T6/T7 相同回答不同帮助，不能由教师猜测替代真实提示，也不把未知当成无帮助',t=>{
  const a=classOf(t),b=classOf(t)
  const first=attempt({afterHint:true,possibleRepeat:true}),second=attempt()
  for (const [who,sample] of [[a,first],[b,second]]) {
    const {plan}=sample
    who.save({...plan,profile:[...plan.profile,...filler]})
  }
  const prepared=scenario(a.read()),other=scenario(b.read())
  assert.notDeepEqual(prepared,other)
  assert.equal(prepared.revisit.basis.provenance.afterHint,true)
  assert.equal(prepared.revisit.basis.provenance.possibleRepeat,true)
  assert.equal(other.revisit.basis.provenance.afterHint,undefined)
  assert.equal(other.revisit.basis.provenance.possibleRepeat,undefined)
  assert(!JSON.stringify(prepared).includes(first.turnId))
  assert.throws(()=>attempt({afterHint:true},'independent'),{status:502})
})

test('T6/T7 备课能分清语音转写与打字，只保留播放条件',t=>{
  const recording={voice:'ash',speed:1,plays:1,state:'ended'}
  for(const voice of [true,false]) {
    const {read,save}=classOf(t)
    const {plan}=attempt({voice,transcriptOnly:!voice,recording:{...recording,speaker:'host',line:'Private fictional line.'}})
    save(plan)
    const prepared=scenario(read())
    const {provenance}=prepared.revisit.basis
    assert.equal(provenance.transcriptOnly,voice?true:undefined)
    assert.deepEqual(provenance.recording,recording)
    assert(!JSON.stringify(prepared).includes('Private fictional line.'))
  }
})

test('T7/T8 历史中的条件可在备课和查阅时找到，更正后不再带出旧解释',t=>{
  const {db,save,read}=classOf(t)
  const {plan,turnId}=attempt({afterHint:true})
  save(plan)
  save({focus:plan.focus,destination:plan.destination,profile:filler})
  const record=read()
  const old=guidance(record).history.find(x=>x.skill==='接话')
  assert.equal(old.provenance.afterHint,true)
  assert(learningClues('提示',record,[]).clues.some(x=>x.provenance?.afterHint))
  assert(scenario(record).observations.some(x=>x.provenance?.afterHint))
  const correction='我会问，只是不想打听住址'
  db.reviseEvidence({language,revision:0,version:record.version,id:turnId,correction})
  const fresh=scenario(read())
  assert(JSON.stringify(fresh).includes(correction))
  assert(!JSON.stringify(fresh).includes('搬家'))
  assert(!JSON.stringify(fresh).includes('afterHint'))
  assert(!JSON.stringify(lessonRecord(db,'日语',scope)).includes(correction))
})

test('T7/T10 前后两次换条件，备课、文字与 Live 一起保留相反表现和未解问题',async t=>{
  const {save,read}=classOf(t)
  const {plan}=attempt({afterHint:true},'prompted')
  const first=plan.profile[0]
  first.provenance.at='2025-06-01T00:00:00Z'
  save(plan)
  const later=attempt({},'independent').plan
  later.profile[0].finding='自己接过了话题'
  save(later)
  const record=read(), prepared=scenario(record)
  assert.equal(prepared.connections[0].before.provenance.afterHint,true)
  assert.equal(prepared.connections[0].after.support,'independent')
  assert.equal(prepared.connections[0].candidate,true)
  assert.equal(prepared.connections[0].outcome,'unclear')
  const sent=[]
  const provider=createProvider({fetchImpl:async(_,opts)=>{
    const data=JSON.parse(opts.body)
    sent.push(data.session||data)
    return Response.json(data.session?{transport:{sdp:'answer'}}:{output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Shall we?'}]}]})
  }})
  for(const method of ['chat','live']) {
    await provider[method]({...scope,messages:[],sdp:'offer',opening:true},'fixture',undefined,[],record)
    const {content}=sent.at(-1).input[0]
    const value=typeof content==='string'?content:content[0].text
    const input=JSON.parse(value.slice(value.indexOf('{')))
    assert.deepEqual(input.longTerm.connections[0],prepared.connections[0])
    assert(!value.includes(first.provenance.id))
  }
})

test('T6/T10 recording evidence retains playback conditions without the audio, character or script',t=>{
  const {read,save}=classOf(t)
  const receipt={voice:'ash',speed:0.8,plays:2,state:'ended'}
  const {plan}=attempt({recording:{...receipt,speaker:'Niko',line:'Remember our ticket.',data:'raw-bytes'}})
  save(plan)
  assert.deepEqual(plan.profile[0].provenance.recording,receipt)
  const next=scenario(read())
  assert.deepEqual(next.revisit.basis.provenance.recording,receipt)
  assert.doesNotMatch(JSON.stringify([plan,next]),/Niko|Remember our ticket|raw-bytes/)
})
