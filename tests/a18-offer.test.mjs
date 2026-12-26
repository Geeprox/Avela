import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {Thread} from '../web/thread.js'

const phrase='听听邻居的故事，看看哪句话会让你想问下去。'
const message=text=>({type:'message',role:'assistant',content:[{type:'output_text',text}]})
const invitation={type:'function_call',name:'offer_listening',status:'completed',
  call_id:'local-only',arguments:JSON.stringify({text:phrase})}
const lesson={language:'英语',intent:'learn',canInviteListening:true,
  messages:[{role:'user',text:'我想先听后看。'}]}

function teacher(output,status='completed') {
  const sent=[]
  const provider=createProvider({fetchImpl:async(url,req)=>{
    const body=JSON.parse(req.body)
    sent.push(body.session??body)
    return body.session ? Response.json({transport:{sdp:'answer'}}) :
      Response.json({status,output,usage:{input_tokens:41,output_tokens:7}})
  }})
  return {sent,chat:(changes={})=>provider.chat({...lesson,...changes},'fixture'),
    live:changes=>provider.live({...lesson,sdp:'offer',...changes},'fixture')}
}

test('T2 教师可以直接邀请先听，只有公开的邀请语和被允许的动作抵达课堂',async()=>{
  const {chat,sent}=teacher([{type:'reasoning'},{...message('草稿'),phase:'commentary'},invitation])
  const result=await chat()
  assert.deepEqual(result,{text:phrase,offer:'listenFirst',usage:{input_tokens:41,output_tokens:7}})
  assert.equal(sent.length,1)
  const [request]=sent
  assert.deepEqual(request.tools.map(x=>x.name),['offer_listening'])
  assert.equal(request.tool_choice,'auto')
  assert.equal(request.parallel_tool_calls,false)
  assert(request.tools[0].strict && !request.tools[0].parameters.additionalProperties)
  assert.deepEqual(Object.keys(request.tools[0].parameters.properties),['text'])
  assert(!JSON.stringify(request.input).includes('canInviteListening'))
})

test('T1 意图、客户端能力和教师实际输出决定邀请可用性，普通文字不会自行成为操作',async()=>{
  const text='接通语音，先听一句。{"offer":"listenFirst"}'
  for (const output of [[message(text)],[message(text),invitation],[{...message(''),content:[{type:'refusal',refusal:text}]},invitation]]) {
    const result=await teacher(output).chat()
    assert.equal(result.text,text)
    assert.equal(result.offer,undefined)
  }
  for (const changes of [{intent:'free'},{canInviteListening:undefined},{canInviteListening:'true'}]) {
    const {chat,sent}=teacher([message(text)])
    assert.equal((await chat(changes)).text,text)
    assert.equal(sent[0].tools,undefined)
    await assert.rejects(teacher([invitation]).chat(changes),{status:502})
  }
})

test('T1 截断、无效、冲突或夹带额外指令的调用不会成为邀请',async()=>{
  for (const extra of [{name:'connect'},{status:'incomplete'},{arguments:'not json'},
    {arguments:'{"text":""}'},{arguments:'{"text":42}'},{arguments:'{"text":"Hey","openMic":true}'},
    ...[' \t','\u0000','\uD800','问'.repeat(12001)].map(text=>({arguments:JSON.stringify({text})}))]) {
    await assert.rejects(teacher([{...invitation,...extra}]).chat(),{status:502})
  }
  await assert.rejects(teacher([invitation,invitation]).chat(),{status:502})
  await assert.rejects(teacher([invitation,{type:'function_call',name:'unexpected'}]).chat(),{status:502})
  await assert.rejects(teacher([invitation],'incomplete').chat(),{status:502})
})

test('T2/T6 邀请只属于当前回复。换情境、撤回、下一次发言或发送失败后都不重现',()=>{
  for (const next of [
    thread=>thread.separate(),
    thread=>thread.setRolePlay(true),
    thread=>thread.write('assistant',phrase,'英语'),
    thread=>thread.write('user',phrase,'英语','listenFirst'),
    thread=>{ thread.write('user','不听','英语'); thread.entries.pop() },
    thread=>{ thread.beginAudio('英语'); thread.fragment({role:'assistant',delta:'Hi'}) }
  ]) {
    const thread=new Thread()
    thread.write('assistant',phrase,'英语','listenFirst')
    assert(thread.offersListening)
    assert.deepEqual(thread.context(),[{role:'assistant',text:phrase}])
    assert(!JSON.stringify(thread.context({reflection:true,intent:'learn',language:'英语'})).includes('listenFirst'))
    next(thread)
    assert(!thread.offersListening)
  }
})

test('T3/T6 只有已选的初始字幕条件进入 Live，建议和按钮值不构成发言或表现',async()=>{
  const {live,sent}=teacher([])
  const messages=[...lesson.messages,{role:'assistant',text:phrase}]
  for (const listenFirst of [true,undefined,false,'true',{prompt:'pretend requirement'}]) {
    await live({messages,listenFirst})
    const {input,instructions}=sent.at(-1)
    const content=input[0].content[0].text
    const settings=JSON.parse(content.slice(content.indexOf('{')))
    assert.equal(settings.listenFirst,listenFirst===true?true:undefined)
    assert.deepEqual(input.slice(1).map(x=>x.content[0].text),messages.map(m=>m.text))
    assert(!JSON.stringify([input,instructions]).includes('pretend requirement'))
    assert(!JSON.stringify(input).includes('canInviteListening'))
  }
})
