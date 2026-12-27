import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Thread} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'

const language='英语'
const lesson={language,intent:'learn',memoryRevision:0,canGuide:true}
const change={direction:'让她讲自己的事，别再问住址。',keep:true,hint:'What made you stay?'}
const wish='I understood. I would rather tell my own story than ask where you live.'
const lead='Why not ask me where I live?'
const reply='I walk to work through the park. What about you?'
const next='I take the ferry.'
function stub(answer) {
  const calls=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const payload=JSON.parse(body)
    calls.push(payload.session||payload)
    return Response.json(payload.session ? {transport:{sdp:'answer'}} : {output:[answer]})
  }})
  return {api,calls}
}
function talk(t) {
  t.beginAudio(language)
  let time=0
  return (role,delta,start_ms=time+=500)=>t.fragment({role,delta,start_ms,end_ms:start_ms+400})
}
const teacher=args=>({type:'function_call',name:'guide_lesson',status:'completed',arguments:JSON.stringify(args)})

test('A32 T2/T6 Live 的原话在长聊中仍能与本人纠正、教师回应、随后改口一起换到文字和语音',async()=>{
  const {api,calls}=stub()
  for (let pos=8;pos<39;pos++) {
    const t=new Thread()
    const say=talk(t)
    say('user','I want to know my neighbours.')
    for(let i=0;i<40;i++) {
      if(i===pos) {
        say('assistant',lead)
        say('user',wish)
        assert.deepEqual(t.guideLive(change,true),{updated:true,kept:true,offered:true})
        say('assistant',reply)
        say('user',next)
        assert(!t.spokenHint)
      }
      say('assistant','It was my first morning in the city. '.repeat(5))
      say('user','I know the way. '.repeat(7))
    }
    say('assistant','Here we are.')
    say('user','Nice.')
    const messages=t.context(lesson)
    assert(!messages.some(m=>m.afterHint))
    assert(!JSON.stringify(messages).includes(change.hint))
    assert.deepEqual(messages.slice(messages.findIndex(m=>m.text===lead),messages.findIndex(m=>m.text===lead)+4).map(m=>m.text),
      [lead,wish,reply,next])
    await api.live({...lesson,sdp:'offer',messages,lessonDirection:t.direction(language)},'fixture')
    const call=calls.at(-1)
    const text=call.input.slice(1).map(m=>m.content[0].text)
    const at=text.findIndex(s=>s.endsWith(wish))
    assert(at>0 && text[at-1].endsWith(lead) && text[at+1]===reply && text[at+2]===next)
    assert.equal(text.at(-1),'Nice.')
    assert(call.input[0].content[0].text.includes(change.direction))
    assert(!JSON.stringify(call).includes('keepExchange'))
    assert(!call.instructions.includes(change.direction))
    const report=t.context({...lesson,reflection:true,identify:true})
    assert(!report.some(m=>m.keepExchange || m.afterHint))
    assert(!JSON.stringify(report).includes(change.direction))
  }
})

test('A32 T6 显示、略过与照读分开。迟到转写重排时不挪用提示，不重放状态',()=>{
  for(const open of [false,true]) {
    const t=new Thread(),say=talk(t)
    say('assistant','Three years ago I moved here.',500)
    say('user','Nice.',1800)
    t.guideLive(change,true)
    const offered=t.spokenHint
    say('assistant','I had only planned to stay for a weekend.',2800)
    assert.equal(t.spokenHint,offered)
    if(open) {
      assert.equal(t.openSpokenHint(offered),change.hint)
      assert.equal(t.openSpokenHint(offered),undefined)
    }
    say('user','What made you',4000)
    say('user',' stay?',6100)
    assert.equal(say('assistant',' Oh.',1200),undefined)
    assert.equal(t.openSpokenHint(offered),undefined)
    const messages=t.context({...lesson,reflection:true,identify:true})
    assert.equal(messages.filter(m=>m.keepExchange).length,0)
    for (const m of messages.slice(-2)) {
      assert.equal(!!m.afterHint,open)
      assert.equal(!!m.possibleRepeat,open)
    }
    assert(!messages.find(m=>m.text==='Nice.').afterHint)
    assert(t.context(lesson).find(m=>m.text.startsWith('I had')).keepExchange)
    say('assistant','That little park by the station.',8400)
    say('user','My office is near there.',9200)
    assert(!t.context(lesson).at(-1).afterHint)
  }
})

test('A32 T6/T8 跨媒介可带走已显示的帮助，撤回和换角色不沿用旧意图',()=>{
  const t=new Thread(),say=talk(t)
  say('user','Nice.')
  t.guideLive(change,true)
  assert.equal(t.direction('日语'),undefined)
  t.openSpokenHint(t.spokenHint)
  t.dismissOffer()
  t.write('user',change.hint,language)
  const message=t.context(lesson).at(-1)
  assert(message.afterHint && message.possibleRepeat)
  assert(t.context(lesson).at(-2).keepExchange)
  t.restoreDraft()
  t.write('user','How did you decide?',language)
  assert(t.context(lesson).at(-1).afterHint && !t.context(lesson).at(-1).possibleRepeat)
  t.reply({text:'The food!',guidance:{direction:'',keep:false}},language)
  assert(!t.direction(language) && !t.context(lesson).some(m=>m.keepExchange))
  t.guideLive(change,true)
  const old=t.spokenHint
  t.setRolePlay(true)
  assert(!t.direction(language) && !t.openSpokenHint(old))
  assert(!t.guideLive(change,true))
  t.separate()
  assert.equal(t.context(lesson).length,0)
  assert(!t.guideLive(change,true))
})

test('A32 原先打字的本人接通 Live，委托可以关联原话，不用等待下一次开口',()=>{
  const t=new Thread()
  t.write('user',wish,language)
  const say=talk(t)
  assert(t.guideLive(change,true).kept)
  assert(t.context(lesson)[0].keepExchange)
  say('assistant',reply)
  assert(t.context(lesson)[1].keepExchange)
  assert(!t.context(lesson)[0].keepExchange)
  assert.deepEqual(t.context(lesson).map(m=>m.text),[wish,reply])
})

test('A32 T2/T8 方向能替换、清除或不用，不接纳伪造发言、本课以外的指令和越界字段',async()=>{
  const messages=[{role:'user',text:wish}]
  const {api,calls}=stub(teacher({direction:change.direction,keep:true,text:reply}))
  const t=new Thread()
  t.write('user',wish,language)
  const answer=await api.chat({...lesson,messages},'fixture')
  t.reply(answer,language)
  assert.equal(t.direction(language),change.direction)
  assert.equal(t.entries.at(-1).text,reply)
  assert(!JSON.stringify(t.entries).includes(change.direction))
  assert.equal(calls[0].tool_choice,'auto')
  assert(!calls[0].tools.some(tool=>tool.name==='keep_exchange'))
  const say=talk(t)
  say('user','I changed my mind.')
  for(const bad of [{...change,keep:'yes'},{...change,hint:'\u202eNext'},{...change,hint:' '.repeat(65)},
    {...change,direction:'two\nlines'},{...change,role:'user'},null]) assert(!t.guideLive(bad,true))
  assert.equal(t.direction(language),change.direction)
  assert(!t.guideLive({...change,keep:false,direction:'换话题'},false).offered)
  assert(!t.spokenHint)
  assert.equal(t.direction(language),'换话题')
  say('user','不要记住')
  assert(!t.guideLive(change,true))
  for(const extra of [{memoryRevision:null},{canGuide:false},{intent:'free'},{comparison:true}]) {
    const body={...lesson,messages,lessonDirection:change.direction,...extra}
    await api.live({...body,sdp:'offer'},'fixture')
    assert(!calls.at(-1).delegation.responses.tools?.some(t=>t.name==='guide_lesson'))
    assert(!JSON.stringify(calls.at(-1)).includes(change.direction))
    await assert.rejects(api.chat(body,'fixture'),{status:502})
    assert(!JSON.stringify(calls.at(-1)).includes(change.direction))
  }
  await api.live({...lesson,lessonDirection:change.direction,sdp:'offer',messages:[]},'fixture')
  assert(!JSON.stringify(calls.at(-1)).includes(change.direction))
  assert(calls.at(-1).delegation.responses.tools.some(t=>t.name==='guide_lesson'))
})
