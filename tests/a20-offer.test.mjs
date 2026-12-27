import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'

const text='I used to dread Mondays. Now I love them.'
const hint='听听以前和现在有什么不同。'
const anchor='used to'
const lesson={language:'英语',intent:'learn',canOfferHint:true,messages:[{role:'user',text:'OK.'}]}
const message=value=>({type:'message',role:'assistant',content:[{type:'output_text',text:value}]})
const call=(args={})=>({type:'function_call',name:'offer_hint',status:'completed',
  arguments:JSON.stringify({text,anchor,hint,...args})})
const listen={...call(),name:'offer_listening',arguments:JSON.stringify({text:'先听一句？'})}

function teacher(output) {
  const sent=[]
  const provider=createProvider({fetchImpl:async(url,request)=>{
    const payload=JSON.parse(request.body)
    sent.push(payload)
    return Response.json({status:'completed',output,usage:{total_tokens:90}})
  }})
  return {sent,chat:(changes={})=>provider.chat({...lesson,...changes},'fixture'),
    reflect:changes=>provider.reflect({...lesson,...changes},'fixture')}
}

test('T2 一条回复可以带一处可选提示，学生不必先选练法',async()=>{
  const {chat,sent}=teacher([{type:'reasoning'},{...message('草稿'),phase:'commentary'},call()])
  assert.deepEqual(await chat(),{text,offer:{anchor,hint},usage:{total_tokens:90}})
  assert.equal(sent.length,1)
  const [request]=sent
  assert.equal(request.tool_choice,'auto')
  assert.equal(request.parallel_tool_calls,false)
  assert.deepEqual(request.tools.map(tool=>tool.name),['offer_hint'])
  const [{strict,parameters}]=request.tools
  assert(strict && !parameters.additionalProperties)
  assert.deepEqual(parameters.required.toSorted(),['anchor','hint','text'])
  assert.deepEqual(Object.keys(parameters.properties).toSorted(),parameters.required.toSorted())
  assert(!JSON.stringify(request.input).includes('canOfferHint'))
  const opening=await chat({opening:true,messages:[]})
  assert.deepEqual(opening.offer,{anchor,hint})
})

test('T1/T3 只有明确支持提示的教学课堂可以使用该动作，且与先听邀请独立',async()=>{
  for (const changes of [{intent:'free'},{intent:'lesson'},{intent:undefined},{canOfferHint:'true'},{canOfferHint:undefined}]) {
    const {chat,sent}=teacher([message(text)])
    assert.equal((await chat(changes)).text,text)
    assert.equal(sent[0].tools,undefined)
    await assert.rejects(teacher([call()]).chat(changes),{status:502})
  }
  const {chat,sent}=teacher([listen])
  assert.equal((await chat({canInviteListening:true})).offer,'listenFirst')
  assert.deepEqual(sent[0].tools.map(tool=>tool.name).toSorted(),['offer_hint','offer_listening'])
  await assert.rejects(chat(),{status:502})
  await assert.rejects(teacher([call()]).chat({canOfferHint:false,canInviteListening:true}),{status:502})
  const ordinary=await teacher([message(JSON.stringify({anchor,hint}))]).chat()
  assert.equal(ordinary.offer,undefined)
})

test('T2 只有能原样定位的完整字素才可画线。缺少、重叠或切开字素时仍保留原句',async()=>{
  for (const [line,part] of [
    [text,'Used to'],[text,''],[text,' '],['yes yes','yes'],['aaaa','aaa'],['go\non','go\non'],
    ['cafe\u0301','cafe'],['cafe\u0301','\u0301'],['🏄🏽‍♀️','🏄'],['🏄🏽‍♀️','♀️'],['Hi\u200b','\u200b']
  ]) {
    const {chat}=teacher([call({text:line,anchor:part})])
    assert.deepEqual(await chat(),{text:line,usage:{total_tokens:90}})
  }
  for (const part of ['cafe\u0301','🏄🏽‍♀️','変わった','لماذا']) {
    const reply=await teacher([call({text:'Try '+part,anchor:part})]).chat()
    assert.deepEqual(reply.offer,{anchor:part,hint})
  }
})

test('T2 越界、不可见或多行的提示都不出现在回复里',async()=>{
  for (const value of ['','  ','\u200d','\ud800','x\0','x\ry','x\u2028y','x\ny','x\u202ey','🪁'.repeat(60)+'!']) {
    assert.deepEqual(await teacher([call({hint:value})]).chat(),{text,usage:{total_tokens:90}})
  }
  const limit='🪁'.repeat(60)
  assert.equal((await teacher([call({hint:limit})]).chat()).offer.hint,limit)
})

test('T2 伪造动作、额外字段、多个调用或未完成的调用都不能给课堂添加操作',async()=>{
  for (const output of [
    [call(),listen],[call(),call()],[call({openMic:true})],[{...call(),status:'incomplete'}],
    [{...call(),name:'other'}],[{...call(),arguments:'invalid'}],[{...call(),arguments:JSON.stringify({text,hint})}],
    [call({anchor:{action:'connect'}})],[call({hint:null})],[call({text:'x\0'})],[call({text:'\ud800'})]
  ]) await assert.rejects(teacher(output).chat({canInviteListening:true}),{status:502})
  const reply=await teacher([call(),message('慢慢想。')]).chat()
  assert.deepEqual(reply,{text:'慢慢想。',usage:{total_tokens:90}})
})

test('T6 帮助只随教学中确实标记的学习者回应传给反思',async()=>{
  const {sent,reflect}=teacher([message('{"proposals":[]}')])
  const messages=[{role:'assistant',text,afterHint:true},{role:'user',text:'What changed?',afterHint:true},
    {role:'user',text:'Was it your new class?',afterHint:false}]
  for (const intent of ['learn','free',undefined]) {
    await reflect({messages,intent})
    const payload=sent.at(-1)
    assert.equal(payload.tools,undefined)
    const rows=JSON.parse(payload.input[0].content).messages
    assert.deepEqual(rows.map(m=>m.afterHint),[undefined,intent==='learn'?true:undefined,undefined])
  }
  await assert.rejects(reflect({messages:[{...messages[1],afterHint:'true'}]}),{status:400})
  assert.equal(sent.length,3)
  await reflect({messages,memoryRevision:null})
  assert(JSON.parse(sent.at(-1).input[0].content).messages.every(m=>m.afterHint===undefined))
})
