import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Thread,sampleWithGaps} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord} from '../server/recall.mjs'
import {ordinary,inClassNote} from './a14-lesson.mjs'

const language='英语'
const options={language,intent:'learn',memoryRevision:0,canLeaveSpace:true,canGuide:true,canOfferHint:true}
const hint='What about the weather?'
const guidance={direction:'听她想问哪件事，也许她想聊自己的经历。',keep:true}
const answer='How did you even get it out?'
const ask={role:'user',text:'How…',voice:false}
const text=value=>({type:'message',role:'assistant',content:[{type:'output_text',text:value}]})
const tool=(name,args)=>({type:'function_call',name,status:'completed',arguments:JSON.stringify(args)})
function teacher(reply=()=>text('We took the door off.')) {
  const calls=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const p=JSON.parse(body)
    calls.push(p.session||p)
    return Response.json(p.session?{transport:{sdp:'answer'}}:{output:[reply(p)]})
  }})
  return {calls,api}
}
function settings(call) {
  const first=call.input[0].content
  const info=typeof first==='string'?first:first[0].text
  return JSON.parse(info.slice(info.indexOf('{')))
}

test('T2 讲到一半时可选留意图和原话。自己连发、老师等待和提供线索能区分，不猜有没有用',async()=>{
  for (const mode of ['sent','space','hidden','available','opened']) {
    const t=new Thread()
    t.write('user',ask.text,language)
    if (mode!=='sent') {
      t.reply({space:{hint:mode==='space'?'':hint},guidance},language)
      if (mode==='available'||mode==='opened') t.offerVisible(t.spokenHint)
      if (mode==='opened') t.openSpokenHint(t.spokenHint)
    }
    const {calls,api}=teacher()
    const context=()=>({...options,lessonDirection:t.direction(language),messages:t.context(options)})
    await api.live({...context(),sdp:'offer'},'fixture')
    assert.equal(calls[0].instructions.includes('"leftSpace":[1]'),mode!=='sent')
    assert.equal(settings(calls[0]).lessonDirection,mode!=='sent'?guidance.direction:undefined)
    t.write('user','I',language)
    t.restoreDraft()
    t.write('user',answer,language)
    await api.chat(context(),'fixture')
    const last=context().messages.at(-1)
    assert.equal(!!last.afterSpace,mode!=='sent')
    assert.equal(!!last.hintAvailable,mode==='available')
    assert.equal(!!last.afterHint,mode==='opened')
    assert.equal(calls[1].instructions.includes('"afterSpace":[2]'),mode!=='sent')
    assert.equal(calls[1].instructions.includes('"hintAvailable":[2]'),mode==='available')
    assert.equal(JSON.stringify(calls).includes(hint),mode==='opened')
    assert.deepEqual(t.entries.map(e=>e.text),[ask.text,answer])
    for (const override of [{intent:'free'},{memoryRevision:null}]) {
      const messages=t.context({...options,...override})
      assert(!messages.some(m=>m.leftSpace || m.afterSpace || m.hintAvailable || m.openedHint))
    }
    t.separate()
    t.write('user','Next.',language)
    assert(!t.direction(language))
    assert.deepEqual(t.context(options),[{...ask,text:'Next.'}])
  }
})

test('T2 一次回应可以只留白、递线索并改主意或照常说话，不要求填教学意图',async()=>{
  const chat={...options,messages:[ask]}
  for (const [name,params] of [['leave_space',{hint}],['offer_hint',{text:'Do you walk?',anchor:'walk',hint}]]) {
    for(const choice of [null,guidance,{keep:false,direction:''}]) {
      const {api,calls}=teacher(()=>tool(name,{...params,guidance:choice}))
      const result=await api.chat(chat,'fixture')
      assert.equal(calls[0].tool_choice,'auto')
      assert.equal(result.offer?.hint??result.space?.hint,hint)
      assert.deepEqual(result.guidance,choice??undefined)
    }
    for(const bad of [{...guidance,keep:1},{...guidance,direction:'two\nlines'},{...guidance,other:1}]) {
      const {api}=teacher(()=>tool(name,{...params,guidance:bad}))
      await assert.rejects(api.chat(chat,'fixture'),{status:502})
    }
    const {api}=teacher(()=>tool(name,{...params,guidance}))
    await assert.rejects(api.chat({...chat,memoryRevision:null},'fixture'),{status:502})
  }
  assert((await teacher().api.chat(chat,'fixture')).text)
})

test('T6 省略和迟到的语音不补出留白，切换角色和拒绝后不携带旧提示',()=>{
  const t=new Thread()
  t.beginAudio(language)
  const say=(role,delta,start_ms)=>t.fragment({role,delta,start_ms,end_ms:start_ms+200})
  say('assistant','I go on foot.',400)
  say('user','Nice.',1100)
  t.guideLive({...guidance,hint},true)
  const offer=t.spokenHint
  t.offerVisible(offer)
  assert(say('user','I used to walk too.',3900).hintAvailable)
  assert.equal(say('assistant','The river flooded.',2400),undefined)
  const messages=t.context(options)
  assert.equal(messages.filter(m=>m.hintAvailable).length,1)
  assert(messages.at(-1).hintAvailable && !messages.at(-1).afterHint)
  assert(!JSON.stringify(messages).includes(hint))
  t.guideLive({...guidance,hint},true)
  t.offerVisible(t.spokenHint)
  t.setRolePlay(true)
  t.offerVisible(offer)
  t.write('user','I take a ferry.',language)
  assert(!t.context(options).at(-1).hintAvailable)
  t.write('user','这次别记。',language)
  assert(!t.context(options).some(m=>m.hintAvailable))
})

test('T6 同一句说到一半才有提示入口，不拆原话，也不把前半句改成提示后的表现',()=>{
  const t=new Thread()
  t.beginAudio(language)
  t.fragment({role:'user',delta:'I took',start_ms:500,end_ms:900})
  t.guideLive({...guidance,hint},true)
  t.offerVisible(t.spokenHint)
  t.fragment({role:'user',delta:' the bus.',start_ms:920,end_ms:1450})
  assert.deepEqual(t.context(options).map(m=>[m.text,!!m.hintAvailable]),[['I took the bus.',false]])
})

test('T6/T7 长聊之后保留本人的两段原话。省略前半句就不声称是接着说的',async()=>{
  const t=new Thread()
  const fill=()=>{for (let i=0;i<22;i++) {
    t.write('assistant','It was a cold day. '.repeat(7),language)
    t.write('user','That sounds familiar. '.repeat(6),language)
  }}
  fill()
  t.write('user',ask.text,language)
  t.reply({space:{hint},guidance},language)
  t.offerVisible(t.spokenHint)
  t.write('user',answer,language)
  fill()
  const messages=t.context(options)
  const limited=sampleWithGaps(messages,{maxItems:19})
  const start=limited.findIndex(m=>m.text===ask.text)
  assert(start>0 && limited[start].leftSpace && limited[start+1].afterSpace)
  assert.equal(limited[start+1].text,answer)
  const clipped=sampleWithGaps(limited.slice(0,start+2),{maxItems:1})
  assert(clipped[0].gapBefore && !clipped[0].afterSpace)
  const {calls,api}=teacher()
  await api.live({...options,messages,sdp:'offer'},'fixture')
  const rows=calls[0].input.map(m=>m.content[0].text)
  const i=rows.findIndex(t=>t.endsWith(ask.text))
  assert(i>0 && rows[i+1]===answer)
  assert(calls[0].instructions.includes('"leftSpace":['+i+']'))
  assert(calls[0].instructions.includes('"afterSpace":['+(i+1)+']'))
  assert(calls[0].instructions.includes('"hintAvailable":['+(i+1)+']'))
})

test('T6 文字和 Live 都不把分隔过的两次发言拼成一次尝试',async()=>{
  for (const [before,after] of [
    [{leftSpace:true},{gapBefore:true}],
    [{leftSpace:true,voice:true},{}],
    [{leftSpace:true,contextOnly:true},{}],
    [{},{hintAvailable:true}]
  ]) {
    const {calls,api}=teacher()
    const messages=[{...ask,...before},{...ask,text:answer,afterSpace:true,...after}]
    await api.chat({...options,messages},'fixture')
    await api.live({...options,messages,sdp:'offer'},'fixture')
    for (const call of calls) assert(!call.instructions.includes('"afterSpace":['))
  }
})

test('T7/T8 只把本次展示条件带到获准的依据，更正后文字和 Live 都不再使用',async t=>{
  const body=ordinary()
  const last=body.messages.at(-1)
  body.messages.splice(-1,0,{...ask,leftSpace:true,turnId:crypto.randomUUID()})
  Object.assign(last,{afterSpace:true,hintAvailable:true,openedHint:hint})
  let observed
  const {api,calls}=teacher(p=>{
    const {messages}=JSON.parse(p.input[0].content).lesson
    observed=messages.at(-1)
    const note=inClassNote(messages)
    note.profile[1].help='有提示可点，未见展开。'
    return text(JSON.stringify(note))
  })
  const {plan:{connections,...plan}}=await api.plan(body,'fixture')
  assert(observed.afterSpace && observed.hintAvailable && !observed.openedHint)
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const saved=db.writePlan({language,brief:'',version:0,revision:0,automatic:true,plan,connections})
  assert(!JSON.stringify(saved).includes(hint))
  assert(!JSON.stringify(saved).includes('leftSpace'))
  for (const revised of [false,true]) {
    if (revised) db.reviseEvidence({language,id:last.turnId,version:saved.version,revision:0,correction:'那是朋友给的问法。'})
    const prior=lessonRecord(db,language,{intent:'learn',messages:[]})
    const next=teacher()
    await next.api.chat({...options,messages:[],opening:true},'fixture',undefined,[],prior)
    await next.api.live({...options,messages:[],sdp:'offer'},'fixture',undefined,[],prior)
    for (const call of next.calls) {
      const p=settings(call).longTerm?.connections?.[0]?.after?.provenance
      assert.equal(!!p?.afterSpace,!revised)
      assert.equal(!!p?.hintAvailable,!revised)
    }
  }
  assert.equal(calls.length,1)
})
