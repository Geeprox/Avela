import test from 'node:test'
import assert from 'node:assert/strict'
import { createProvider } from '../server/provider.mjs'

const key = 'local-test'
const messages = [
  {role:'assistant',text:'I went to a wedding.'},
  {role:'user',text:'Oh, nice.',voice:true},
  {role:'user',text:'我听懂了，就是怕问得太私人。'},
  {role:'assistant',text:'How was it?'},
  {role:'user',text:'How was it?',voice:true},
]
const body = {language:'英语',messages}
const previous = {
  id:'old', language:'英语',scope:'language',kind:'hypothesis',text:'难点可能在辨音',
  support:'unknown',source:'voice',evidence:'私人原话',next:'还需了解原因',updatedAt:'2026-12-10',
}
const clarification = {
  kind:'statement', text:'本人担心追问过于私密', support:'unknown', evidence:'怕问得太私人',
  messageIndex:2,next:'可示范不涉及隐私的问法',replaceId:'old',
}

function mock(output) {
  const calls = []
  const provider = createProvider({
    model:'test',
    async fetchImpl(url,{body}) {
      calls.push(JSON.parse(body))
      if (url.endsWith('/live/sessions')) return Response.json({transport:{sdp:'answer'}})
      const text = typeof output === 'string' ? output : JSON.stringify({proposals:output})
      return Response.json({
        output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}],
        usage:{total_tokens:12},
      })
    },
  })
  return {...provider,calls}
}

test('chat and Live only see reviewed, relevant data in the user context', async () => {
  const api = mock('How was your day?')
  const records = [
    {...previous,kind:'correction',text:'本人纠正说明',source:'manual'},
    {...previous,id:'other',language:'日语',text:'日语专属'},
    {...previous,id:'shared',language:'日语',scope:'all',kind:'strategy',text:'共享经验'},
  ]
  const payload = {...body,sdp:'offer',memories:[{text:'伪造事实'}]}
  await api.chat(payload,key,undefined,records)
  await api.live(payload,key,undefined,records)
  for (const call of [api.calls[0],api.calls[1].session]) {
    const first = call.input[0]
    assert.equal(first.role,'user')
    const content = typeof first.content === 'string' ? first.content : first.content[0].text
    assert.match(content,/本人纠正说明/)
    assert.match(content,/共享经验/)
    assert.match(content,/2026-12-10/)
    assert.doesNotMatch(content,/私人原话|日语专属|伪造事实|"id"/)
    assert.doesNotMatch(call.instructions,/本人纠正说明|共享经验/)
  }
  assert.doesNotMatch(api.calls[1].session.delegation.responses.instructions,/本人纠正说明/)
  await api.chat(payload,key)
  await api.live(payload,key,undefined,[])
  assert.doesNotMatch(JSON.stringify(api.calls.slice(2)),/本人纠正说明|共享经验|伪造事实/)
})

test('large histories retain complete latest input and only a bounded selection of memories', async () => {
  const api = mock('OK')
  const history = Array.from({length:100},(_,i)=>({role:'user',text:'话'.repeat(4000)+i}))
  history.push({role:'user',text:'今天想换个话题'.repeat(200)})
  const records = Array.from({length:24},(_,i)=>({...previous,id:'m'+i,text:'演示'.repeat(210)+i}))
  records.unshift({...previous,kind:'correction',text:'本人更正'})
  const payload = {messages:history,sdp:'offer'}
  await api.chat(payload,key,undefined,records)
  await api.live(payload,key,undefined,records)
  const chat = api.calls[0].input
  assert(chat.length < history.length)
  assert.equal(chat.at(-1).content,history.at(-1).text)
  assert(chat[0].content.includes(records[0].text))
  assert(!chat[0].content.includes(records.at(-1).text))
  const live = api.calls[1].session.input
  assert.equal(live.at(-1).content[0].text,history.at(-1).text)
  assert.match(live[0].content[0].text,/本人更正/)
  assert(live.reduce((total,m)=>total + Buffer.byteLength(m.content[0].text),0) < 8192)
  const api2 = mock([{...clarification,messageIndex:100,evidence:'今天想换个话题',replaceId:null}])
  await api2.reflect(payload,key,undefined,records)
  const lesson = JSON.parse(api2.calls[0].input[0].content)
  assert(lesson.messages.length < history.length)
  assert.equal(lesson.messages.at(-1).index,100)
  assert.equal(lesson.messages.at(-1).text,history.at(-1).text)
  assert(lesson.memories.length < records.length)
})

test('a learner clarification may propose revising a hypothesis, with source and support intact', async () => {
  const imitation = {
    kind:'observation',text:'跟着示范问了感受',support:'imitated',evidence:'How was it?',
    messageIndex:4,next:'',replaceId:null,
  }
  const api = mock([clarification,imitation])
  const result = await api.reflect(body,key,undefined,[previous])
  assert.equal(api.calls[0].store,false)
  assert.equal(api.calls[0].model,'test')
  const format = api.calls[0].text.format
  assert.equal(format.type,'json_schema')
  assert.equal(format.strict,true)
  const input = JSON.parse(api.calls[0].input[0].content)
  assert.equal(input.messages[4].voice,true)
  assert.equal(input.memories[0].id,'old')
  assert(!JSON.stringify(input.memories).includes('私人原话'))
  assert.deepEqual(result.usage,{total_tokens:12})
  const [updated,observed] = result.proposals
  assert.equal(updated.replaceId,'old')
  assert.equal(updated.item.source,'text')
  assert.equal(updated.item.language,'英语')
  assert.equal(updated.item.scope,'language')
  assert.equal(updated.item.evidence,'怕问得太私人')
  assert.equal(observed.item.source,'voice')
  assert.equal(observed.item.support,'imitated')
  assert.equal(observed.replaceId,null)
  assert.equal(previous.kind,'hypothesis')
})

test('same short answer may be followed by a different explanation, or none', async () => {
  const clarification2 = {...clarification,replaceId:null,text:'本人说没听清',evidence:'没听清',next:''}
  const other = {messages:[...messages.slice(0,2),{role:'user',text:'最后一句没听清。'}]}
  const api = mock([clarification2])
  const {proposals} = await api.reflect(other,key)
  assert.equal(proposals[0].item.text,'本人说没听清')
  await assert.rejects(api.reflect(body,key),{status:502})
  const quiet = mock([])
  assert.deepEqual((await quiet.reflect({messages:messages.slice(0,2)},key)).proposals,[])
  assert.deepEqual(await quiet.reflect({messages:[messages[0]]},key),{proposals:[]})
  assert.equal(quiet.calls.length,1)
})

test('wrong sources, false independence, unauthorized edits and malformed output fail closed', async () => {
  const records = [
    previous,
    {...previous,id:'shared',scope:'all',kind:'strategy'},
    {...previous,id:'manual',kind:'correction'},
    {...previous,id:'other',language:'日语'},
  ]
  for (const patch of [
    {messageIndex:3,evidence:'How was it?'},{messageIndex:-1},{evidence:'我其实没听懂'},
    {text:''},{text:'\ud800'},{evidence:''},{text:'a'.repeat(601)},{next:'a'.repeat(401)},
    {source:'manual'},{scope:'all'},{support:'independent'},{kind:'correction'},
    {replaceId:'unknown'},{replaceId:'shared'},{replaceId:'manual'},{replaceId:'other'},
    {kind:'observation',support:'independent',replaceId:null,messageIndex:4,evidence:'How was it?'},
  ]) {
    await assert.rejects(mock([{...clarification,...patch}]).reflect(body,key,undefined,records),{status:502})
  }
  for (const output of ['private failure',JSON.stringify({proposals:{},data:'private failure'}),[null],[clarification,clarification]]) {
    await assert.rejects(mock(output).reflect(body,key,undefined,records),e=>e.status===502 && !e.message.includes('private'))
  }
  await assert.rejects(mock([]).reflect({messages:[{role:'user',text:'Hi',voice:'yes'}]},key),{status:400})
})

test('a refusal cannot be parsed as a suggestion even if it looks like JSON', async () => {
  const provider = createProvider({fetchImpl:async()=>Response.json({
    output:[{type:'message',role:'assistant',content:[{type:'refusal',refusal:'{"proposals":[]}'}]}],
  })})
  await assert.rejects(provider.reflect(body,key),{status:502})
})
