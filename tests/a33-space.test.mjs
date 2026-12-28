import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Thread} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord} from '../server/recall.mjs'
import {request} from '../server/planning.mjs'
import {ordinary,inClassNote} from './a14-lesson.mjs'

const language='英语'
const lesson={language,intent:'learn',memoryRevision:0,canLeaveSpace:true}
const answer='How long does it take when it rains?'
const help='How long does it take'
const user=text=>({role:'user',text,voice:false})
const spoken=content=>typeof content==='string'?content:content[0].text
function settings({input}) {
  const data=spoken(input[0].content)
  return JSON.parse(data.slice(data.indexOf('{')))
}

function service(output=[{type:'message',role:'assistant',content:[{type:'output_text',text:'I walk faster.'}]}]) {
  const calls=[]
  const provider=createProvider({fetchImpl:async(_,{body})=>{
    const payload=JSON.parse(body)
    calls.push(payload.session||payload)
    return Response.json(payload.session?{transport:{sdp:'answer'}}:{output})
  }})
  return {calls,provider}
}

test('T2 自己组织、只要开头或请老师接话均可。未声明支持或无有效回复时不能静默',async()=>{
  const chat={...lesson,messages:[user('How…')]}
  const space=hint=>({type:'function_call',name:'leave_space',status:'completed',arguments:JSON.stringify({hint})})
  for (const hint of ['',help]) {
    const {provider,calls}=service([space(hint)])
    const reply=await provider.chat(chat,'fixture')
    assert.deepEqual(reply,{space:{hint}})
    assert.equal(calls[0].tool_choice,'auto')
    const t=new Thread()
    t.write('user','How…',language)
    t.reply(reply,language)
    assert(t.hasSpace)
    assert.equal(t.spokenHint?.hint,hint||undefined)
    t.write('user',answer,language)
    assert(!t.hasSpace && !t.spokenHint)
    assert.deepEqual(t.context(lesson),[{...user('How…'),leftSpace:true},{...user(answer),afterSpace:true}])
    assert.deepEqual(t.entries.map(({role,text})=>[role,text]),[['user','How…'],['user',answer]])
  }
  for (const changes of [{intent:'free'},{canLeaveSpace:false},{comparison:true},{opening:true,messages:[]}]) {
    const {provider,calls}=service([space('')])
    await assert.rejects(provider.chat({...chat,...changes},'fixture'),{status:502})
    assert(!calls[0].tools?.some(tool=>tool.name==='leave_space'))
  }
  for (const bad of [[],[space(1)],[space('a\nb')],[space('x'.repeat(65))],[space(''),space(help)]])
    await assert.rejects(service(bad).provider.chat(chat,'fixture'),{status:502})
  assert((await service().provider.chat(chat,'fixture')).text)
})

test('T6 同一句回答看过不同部分。只给本课实际展开的线索，取消重发、切语言和撤回均不串用',async()=>{
  for (const hint of [help,'when it rains']) {
    const t=new Thread()
    t.write('user','How…',language)
    t.reply({space:{hint}},language)
    t.openSpokenHint(t.spokenHint)
    t.write('user','Wait.',language)
    t.restoreDraft()
    t.write('user',answer,language)
    const messages=t.context(lesson)
    assert.deepEqual(messages.at(-1),{...user(answer),afterSpace:true,afterHint:true,openedHint:hint})
    assert(!t.context({...lesson,memoryRevision:null}).some(m=>m.openedHint))
    assert(!t.context({...lesson,intent:'free'}).some(m=>m.openedHint))
    const {provider,calls}=service()
    await provider.chat({...lesson,messages},'fixture')
    const history=[...messages,{role:'assistant',text:'About twenty minutes.'},user('Which part did I add?')]
    await provider.live({...lesson,messages:history,sdp:'offer'},'fixture')
    for (const call of calls) {
      assert.deepEqual(settings(call).openedHints,{2:hint})
      assert.equal(spoken(call.input[2].content),answer)
      assert(!call.instructions.includes(hint))
    }
    for (const change of [{afterHint:false},{contextOnly:true},{openedHint:'not\nvalid'}]) {
      await provider.chat({...lesson,messages:[{...messages.at(-1),...change}]},'fixture')
      assert(!settings(calls.at(-1)).openedHints)
    }
    t.reply({space:{hint}},language)
    t.openSpokenHint(t.spokenHint)
    t.write('user','行きますか','日语')
    assert(!t.context({...lesson,language:'日语'}).at(-1).afterHint)
  }
})

test('T6 长聊后转 Live，提示编号仍指向窗口中实际保留的回答',async()=>{
  const {provider,calls}=service()
  const messages=[user('I want to make conversation.'),...Array.from({length:76},(_,i)=>({
    role:i%2?'user':'assistant',voice:false,text:i+' '+('In my neighbourhood. '.repeat(29))
  })),{...user(answer),afterHint:true,openedHint:help}]
  await provider.live({...lesson,messages,sdp:'offer'},'fixture')
  const [session]=calls
  assert(session.input.length<messages.length)
  const number=session.input.length-1
  assert(spoken(session.input[number].content).endsWith(answer))
  assert.deepEqual(settings(session).openedHints,{[number]:help})
})

test('T6 Live 说到一半才打开提示，不能倒推前半句，迟到的字幕也不能改变提示对象',()=>{
  const t=new Thread()
  t.beginAudio(language)
  const say=(role,delta,start_ms)=>t.fragment({role,delta,start_ms,end_ms:start_ms+100})
  say('user',help,400)
  t.guideLive({direction:'',keep:false,hint:help},true)
  t.openSpokenHint(t.spokenHint)
  say('user',' when it rains?',600)
  say('assistant','It depends.',100)
  const [earlier,later]=t.context(lesson).slice(-2)
  assert.equal(earlier.text,help)
  assert(!earlier.afterHint && !earlier.possibleRepeat)
  assert.equal(later.openedHint,help)
  assert(later.afterHint && !later.possibleRepeat)
})

test('T6/T7 看到句首后独自想到一个细节，老师可以比较两次尝试。更正后从下次文字和 Live 都撤回',async t=>{
  const body=ordinary()
  const last=body.messages.at(-1)
  Object.assign(last,{afterHint:true,openedHint:'How did she'})
  const prepare=()=>request('plan','fixture','',{...body,memories:[]})
  const {payload,read}=prepare()
  const {messages}=JSON.parse(payload.input[0].content).lesson
  assert.equal(messages.at(-1).openedHint,last.openedHint)
  const note=inClassNote(messages)
  assert.throws(()=>read(JSON.stringify(note)),{status:502})
  const attempt=note.profile[1]
  for (const support of ['unknown','imitated']) {
    attempt.support=support
    assert(!read(JSON.stringify(note)).connections)
  }
  Object.assign(attempt,{support:'prompted',help:'看过句首',finding:'你想到了怎么把船搬出门。'})
  const {connections,...plan}=read(JSON.stringify(note))
  assert.equal(connections.length,1)
  assert(!read(JSON.stringify({...note,connections:[]})).connections)
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const saved=db.writePlan({language,brief:'',version:0,revision:0,automatic:true,plan,connections})
  assert(!JSON.stringify(saved).includes(last.openedHint))
  const {provider,calls}=service()
  async function open(present) {
    const prior=lessonRecord(db,language,{intent:'learn',messages:[]})
    const opening={...lesson,messages:[]}
    await provider.chat({...opening,opening:true},'fixture',undefined,[],prior)
    await provider.live({...opening,sdp:'offer'},'fixture',undefined,[],prior)
    for (const call of calls.slice(-2)) {
      const pair=settings(call).longTerm?.connections?.[0]
      assert.equal(!!pair,present)
      assert.equal(JSON.stringify(call).includes(attempt.finding),present)
      if (present) {
        assert.equal(pair.after.support,'prompted')
        assert.equal(pair.after.help,attempt.help)
        assert(pair.after.provenance.afterHint)
      }
    }
  }
  await open(true)
  db.reviseEvidence({language,version:saved.version,revision:0,id:last.turnId,correction:'其实我当时照着书念的。'})
  await open(false)
  for(const change of [{openedHint:last.text},{openedHint:undefined},{gapBefore:true},{possibleRepeat:true},{contextOnly:true}]) {
    body.messages[6]={...last,...change}
    const available=prepare().payload.text.format.schema.properties.connections
    assert(!available?.items.properties.currentRef.enum.includes(attempt.ref))
  }
})
