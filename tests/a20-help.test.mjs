import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Thread,sampleWithGaps} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'

const lesson={language:'英语',intent:'learn'}
const review={...lesson,reflection:true,identify:true}
const phrase='I used to dread Mondays. Now I look forward to them.'
const offer=Object.freeze({anchor:'look forward to',hint:'What changed?'})
const own='What made Mondays special?'

function room(text=phrase) {
  const thread=new Thread()
  thread.write('assistant',text,lesson.language,offer)
  return thread
}

test('T2/T6 不展开时，原话、复述检测与评估不含折起的提示',()=>{
  const thread=room()
  assert.deepEqual(thread.hintOffer,offer)
  assert(!thread.offersListening)
  for (const value of [thread,thread.context(lesson),thread.context(review)]) {
    assert(!JSON.stringify(value).includes(offer.hint))
  }
  thread.write('user',offer.hint,lesson.language)
  assert(!thread.hintOffer)
  thread.revealHint()
  const [before,reply]=thread.context(review)
  assert.equal(before.text,phrase)
  assert(!reply.possibleRepeat && !reply.afterHint)
})

test('T2/T6 展开只在老师原话中补一条提示，保留原文并区分照读和自行改写',()=>{
  for (const input of [own,offer.hint]) {
    const thread=room()
    thread.revealHint()
    thread.revealHint()
    assert.equal(thread.entries[0].text,phrase)
    assert.equal(thread.entries.length,1)
    thread.write('user',input,lesson.language)
    thread.write('assistant','The new baker always saves me the first loaf.',lesson.language)
    thread.write('user','How early do you go?',lesson.language)
    for (const mode of [lesson,review]) {
      const messages=thread.context(mode)
      assert.equal(messages.length,4)
      assert(messages[0].text.startsWith(phrase))
      assert.equal(messages[0].text.split(offer.hint).length,2)
      assert.equal(messages[1].text,input)
      assert.equal(messages[1].afterHint,true)
      assert.equal(!!messages[1].possibleRepeat,input===offer.hint)
      assert(!messages[3].afterHint)
    }
  }
})

test('T6 展开旁注不会让原来示范的短句在后续复述时被误当成学员独创',()=>{
  const thread=new Thread()
  const question='What happened?'
  thread.write('assistant',question,lesson.language,{anchor:'happened',hint:'留意过去时。'})
  thread.revealHint()
  thread.write('user','OK',lesson.language)
  thread.write('assistant','The cake fell off the table.',lesson.language)
  thread.write('user',question,lesson.language)
  const reply=thread.context(review).at(-1)
  assert(!reply.afterHint && reply.possibleRepeat)
})

test('T6/T8 提示不再可点，角色或语言切换、拒绝和重置不会误算后续帮助',()=>{
  for (const action of [
    thread=>thread.setRolePlay(true),
    thread=>thread.separate(),
    thread=>thread.write('assistant','Tomorrow?',lesson.language,'listenFirst'),
    thread=>thread.dismissOffer(),
    thread=>{thread.write('user','Oops',lesson.language);thread.entries.pop()},
    thread=>{thread.beginAudio(lesson.language);thread.fragment({role:'assistant',delta:'Hi'})}
  ]) {
    const thread=room()
    action(thread)
    thread.revealHint()
    assert(!thread.hintOffer)
    assert(!JSON.stringify(thread.context(review)).includes(offer.hint))
  }
  for (const change of ['role','language','separate','不要评估我','本次不记']) {
    const thread=room()
    thread.revealHint()
    if (change==='role') thread.setRolePlay(true)
    if (change==='separate') thread.separate()
    const language=change==='language'?'日语':lesson.language
    thread.write('user',change==='language'?'そうなんですか？':change,language)
    for (const mode of [lesson,review]) {
      const messages=thread.context({...mode,language})
      assert(!messages.at(-1).afterHint,change)
      if (change!=='role') assert(!JSON.stringify(messages).includes(offer.hint),change)
    }
  }
})

test('T3/T8 无记忆授权或只聊天时不传已展开的帮助，原课的私有补充也不会进入新课',()=>{
  const thread=room()
  thread.revealHint()
  thread.write('user',own,lesson.language)
  for (const options of [lesson,review]) {
    const messages=thread.context({...options,memoryRevision:0})
    assert(messages[0].text.includes(offer.hint))
    assert(messages[1].afterHint)
    for (const change of [{memoryRevision:null},{intent:'free'}]) {
      const hidden=thread.context({...options,...change})
      assert.deepEqual(hidden.map(m=>m.text),[phrase,own])
      assert(!hidden[1].afterHint)
    }
  }
  thread.separate()
  assert.deepEqual(thread.context(lesson),[])
})

test('T6 转语音后第一段连续回答保留帮助，改段或抽样不会造出独立尝试',()=>{
  const thread=room()
  thread.revealHint()
  thread.beginAudio(lesson.language)
  thread.fragment({role:'user',delta:'How did',start_ms:100,end_ms:400})
  thread.fragment({role:'user',delta:' that happen?',start_ms:2300,end_ms:2700})
  const messages=thread.context(review)
  assert.equal(messages.length,3)
  assert(messages.slice(1).every(m=>m.afterHint && !m.possibleRepeat))
  const [tail]=sampleWithGaps(messages,{maxItems:1})
  assert(tail.gapBefore && tail.afterHint)
  thread.fragment({role:'assistant',delta:'Take a look.',start_ms:3100,end_ms:3660})
  thread.fragment({role:'user',delta:'Is this your picture?',start_ms:3800,end_ms:4350})
  assert(!thread.context(review).at(-1).afterHint)
})

test('T6 超长原句和提示分片后仍可辨认复述，片段不生成独立依据',()=>{
  const thread=room(offer.anchor+'x'.repeat(11998-offer.anchor.length)+'🌼')
  thread.revealHint()
  thread.write('user',offer.hint,lesson.language)
  const messages=thread.context(review)
  assert(messages.every(m=>m.text.length<=12000 && m.text.isWellFormed()))
  assert(messages.slice(0,-1).every(m=>m.role==='assistant' && m.contextOnly))
  assert(messages.at(-1).afterHint && messages.at(-1).possibleRepeat)
})

test('T6/T7 同一条回应，只有展开过的提示进入文字、语音、备课和反思并限制独立判断',async()=>{
  for (const opened of [false,true]) {
    const thread=room()
    if (opened) thread.revealHint()
    thread.write('user',own,lesson.language)
    let support='independent'
    const teacher=createProvider({fetchImpl:async(url,req)=>{
      const body=JSON.parse(req.body)
      const input=body.session?.input??body.input
      assert.equal(JSON.stringify(input).includes(offer.hint),opened)
      if (body.session) return Response.json({transport:{sdp:'answer'}})
      let text='I work at a bakery now.'
      if (body.text) {
        const data=JSON.parse(input[0].content)
        const reply=(data.lesson??data).messages.at(-1)
        assert.equal(!!reply.afterHint,opened)
        assert(!reply.possibleRepeat)
        text=JSON.stringify(data.lesson ? {
          decision:'note',destination:'',assessment:'',focus:'',method:'',adjustment:'',next:'',
          course:[],milestones:[],today:null,scene:null,profile:[{basis:'observed',ref:reply.ref,support,
            skill:'追问',finding:'追问了变化',evidence:'问了周一有什么特别的',probe:''}]
        } : {proposals:[{kind:'observation',text:'追问了变化',messageIndex:reply.index,evidence:own,support,next:'',replaceId:null}]})
      }
      return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
    }})
    const body={...lesson,messages:thread.context(lesson)}
    await teacher.chat(body,'fixture')
    await teacher.live({...body,sdp:'offer'},'fixture')
    const record={...lesson,messages:thread.context(review)}
    if (opened) {
      await assert.rejects(teacher.plan(record,'fixture'),{status:502})
      await assert.rejects(teacher.reflect(record,'fixture'),{status:502})
      support='prompted'
    }
    assert.equal((await teacher.plan(record,'fixture')).plan.profile[0].support,support)
    assert.equal((await teacher.reflect(record,'fixture')).proposals[0].item.support,support)
  }
})
