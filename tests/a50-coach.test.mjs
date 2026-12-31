import assert from 'node:assert/strict'
import test from 'node:test'
import {createProvider} from '../server/provider.mjs'

const reply='How long does it take when it rains?'
const question='她想问雨天的车程，还是在担心赶不上车？可以留个机会听她说。'
const listenFor={words:'when it rains',question}
const hint='How long does it take'
const other='也可以说说路上的风景。'
const messages=[{role:'assistant',text:'I drive there most days.'},
  {role:'user',text:reply,afterHint:true,openedHint:hint,voice:false}]
const ask={intent:'learn',language:'英语',memoryRevision:null,messages}

function rehearsal(notes) {
  const calls=[]
  const api=createProvider({fetchImpl:async(url,{body})=>{
    const p=JSON.parse(body)
    calls.push(p.session||p)
    if(p.session)return Response.json({transport:{sdp:'answer'}})
    const text=p.text?.format?.name==='avela_coach'?JSON.stringify(notes):'It depends on the traffic.'
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  return {calls,api}
}

test('A50 T2/T6 同一句问话只换展开过的半句，老师能收到不同的线索，疑问不能冒充学员发言',async()=>{
  const {calls,api}=rehearsal({ideas:[other],listenFor})
  const {ideas}=await api.coach(ask,'fixture')
  await api.coach({...ask,messages:[messages[0],{...messages[1],openedHint:'when it rains'}]},'fixture')
  assert.equal(JSON.parse(calls[0].input).recent[1].openedHint,hint)
  assert.equal(JSON.parse(calls[1].input).recent[1].openedHint,'when it rains')
  assert.ok(ideas.some(idea=>idea.includes(question)))
  assert.ok(ideas.includes(other))
  const live={...ask,canGuide:true,memoryRevision:0,ideas}
  await api.chat(live,'fixture')
  await api.live({...live,sdp:'offer'},'fixture')
  for(const {input,instructions} of calls.slice(2)) {
    assert.ok(JSON.stringify(input[0]).includes(question))
    assert.ok(!instructions.includes(question))
    assert.ok(!JSON.stringify(input.slice(1)).includes(question))
    assert.ok(JSON.stringify(input.slice(1)).includes(reply))
  }
})

test('A50 T2/T8 没有完整原话不能附会。只给普通想法和完全留空都可以',async()=>{
  for(const item of [null,{}, {...listenFor,words:'I drive'}, {...listenFor,words:'   '},
    {...listenFor,words:'a late train'}, {...listenFor,question:'ab\nc'}, {...listenFor,question:'很'.repeat(130)}]) {
    const {api}=rehearsal({ideas:[other],listenFor:item})
    assert.deepEqual((await api.coach(ask,'fixture')).ideas,[other])
  }
  const {api,calls}=rehearsal({ideas:[],listenFor})
  for(const rows of [messages.slice(0,1),[...messages,{role:'user',text:'I changed my mind.'}],
    [{...messages[1],gapBefore:true}],[{...messages[1],leftSpace:true}]]) {
    assert.deepEqual((await api.coach({...ask,messages:rows},'fixture')).ideas,[])
  }
  assert.equal(calls[0].text.format.schema.properties.listenFor,undefined)
  assert.deepEqual((await rehearsal({ideas:[],listenFor:null}).api.coach(ask,'fixture')).ideas,[])
})

test('A50 不能把英文单词的一部分当成本人说的词，中文和同词再次出现可以引用',async()=>{
  for(const [text,words,valid] of [['When is the bus?','he',false],['When is he coming?','he',true],
    ['想问明天会不会下雨。','明天',true],['I can’t wait.','can',false]]) {
    const {api}=rehearsal({ideas:[],listenFor:{words,question}})
    const {ideas}=await api.coach({...ask,messages:[{role:'user',text}]},'fixture')
    assert.equal(ideas.length,Number(valid))
  }
})
