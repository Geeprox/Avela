import test from 'node:test'
import assert from 'node:assert/strict'
import {Thread,exchanges,sampleWithGaps} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'

const language='英语'
const lesson={language,intent:'learn',memoryRevision:0,canKeepExchange:true}
const wish='我宁愿分享我的通勤故事。'
const reply='I walk to work. What about you?'
const choice='I take the ferry.'
const user=text=>({role:'user',text,voice:false})
const teacher=text=>({role:'assistant',text,voice:false})
const text={type:'message',role:'assistant',content:[{type:'output_text',text:reply}]}
const keep={type:'function_call',name:'keep_exchange',status:'completed',arguments:JSON.stringify({text:reply})}

function fixture(output=[text]) {
  const sent=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const payload=JSON.parse(body)
    sent.push(payload.session || payload)
    return Response.json(payload.session ? {transport:{sdp:'answer'}} : {output})
  }})
  const input=()=>sent.at(-1).input.slice(1).map(m=>typeof m.content==='string'?m.content:m.content[0].text)
  return {sent,input,api}
}

test('T2 同一条原话可直接接话，也可由老师选留，只有一条用户可见的回复和一次请求',async()=>{
  const request={...lesson,messages:[user(wish)]}
  for (const output of [[text],[keep],[text,keep]]) {
    const {api,sent}=fixture(output)
    const answer=await api.chat(request,'fixture')
    assert.deepEqual(answer,output[0]===keep?{text:reply,keepExchange:true}:{text:reply})
    assert.equal(sent.length,1)
    assert.equal(sent[0].tool_choice,'auto')
    assert(sent[0].tools.some(tool=>tool.name==='keep_exchange'))
    assert(!sent[0].instructions.includes(wish))
  }
  for (const extra of [{canKeepExchange:false},{opening:true,messages:[]},{intent:'free'},{memoryRevision:null}]) {
    const {api,sent}=fixture([keep])
    await assert.rejects(api.chat({...request,...extra},'fixture'),{status:502})
    assert(!sent[0].tools?.some(t=>t.name==='keep_exchange'))
  }
  for (const invalid of [{...keep,status:'incomplete'}, {...keep,arguments:'{}'},
    {...keep,arguments:JSON.stringify({text:reply,diagnosis:'independent'})}]) {
    await assert.rejects(fixture([invalid]).api.chat(request,'fixture'),{status:502})
  }
})

test('T2/T6 老师选择的来回经过浏览器和语音两次裁剪，仍携带真实后续，不让提示替代学员的选择',async()=>{
  const thread=new Thread()
  function fill(count) {
    for(let i=0;i<count;i++) {
      thread.write('assistant','This is my way to the park. '.repeat(5),language)
      thread.write('user','That route looks great to me. '.repeat(4),language)
    }
  }
  thread.write('user','想跟邻居聊起来。',language)
  fill(57)
  thread.write('assistant','What about asking where I live?',language)
  thread.write('user',wish,language)
  thread.reply({text:reply,keepExchange:true},language)
  thread.write('user',choice,language)
  fill(84)
  thread.write('assistant','The boat always leaves at seven.',language)
  thread.write('user','Nice.',language)
  const messages=thread.context(lesson)
  assert(messages.length<=128)
  assert.equal(messages.filter(m=>m.keepExchange).length,1)
  for(const method of ['chat','live']) {
    const {api,sent,input}=fixture()
    await api[method]({...lesson,messages,sdp:'fixture'},'fixture')
    const history=input()
    const i=history.indexOf(reply)
    assert(i>0)
    assert(history[i-1].endsWith(wish))
    assert.equal(history[i+1],choice)
    assert.equal(history.at(-1),'Nice.')
    assert.equal(history.filter(t=>t.includes(reply)).length,1)
    assert(!JSON.stringify(sent).includes('"keepExchange"'))
    if(method==='live') {
      const [settings,...rest]=sent[0].input
      const bytes=Buffer.byteLength(settings.content[0].text)+Buffer.byteLength(JSON.stringify(
        rest.map(({role,content})=>({role,content:content[0].text}))))
      assert(bytes<=7600)
      assert.equal(history[i-2],'〔前文有省略〕What about asking where I live?')
      assert(history[i+2].startsWith('〔前文有省略〕'))
    }
  }
})

test('T3/T8 课内选择不作为档案、跨语言记录或对另一人的提示',()=>{
  const thread=new Thread()
  thread.write('user',wish,language)
  thread.reply({text:reply,keepExchange:true},language)
  assert(thread.context(lesson)[1].keepExchange)
  assert(!JSON.stringify(thread.entries).includes('keepExchange'))
  for(const extra of [{reflection:true,identify:true},{intent:'free'},{memoryRevision:null},{language:'日语'}]) {
    assert(!thread.context({...lesson,...extra}).some(m=>m.keepExchange))
  }
  thread.write('user','不要记录这段话。',language)
  assert(!thread.context(lesson).some(m=>m.keepExchange))
  thread.separate()
  assert.deepEqual(thread.context(lesson),[])
  const other=new Thread()
  other.reply({text:reply,keepExchange:true},language)
  assert(!other.context(lesson)[0].keepExchange)
})

test('T6 帮助与复述条件跟随实际位置重新编号，没有把无标记的回答判为独立',async()=>{
  const a=teacher('Where do you live?')
  const result={...user('Where do you live?'),afterHint:true}
  const fill=Array.from({length:48},(_,i)=>i%2?user('I remember. '.repeat(14)):teacher('I went by boat. '.repeat(10)))
  const messages=[...fill,a,result,teacher('By the sea.'),...fill,teacher('What about you?'),user('Here.')]
  for (const method of ['chat','live']) {
    const {api,input,sent}=fixture()
    await api[method]({...lesson,messages,sdp:'fixture'},'fixture')
    const origins=JSON.parse(sent[0].instructions.split('\n').find(s=>s.startsWith('{"typed":')))
    const index=input().lastIndexOf(result.text)
    assert(index>=1)
    assert(input()[index-1].endsWith(a.text))
    assert.deepEqual(origins.afterHint,[index+1])
    assert(origins.possibleRepeat.includes(index+1))
    assert.equal(input().at(-1),'Here.')
  }
})

test('T6 裁剪不能跨缺口、跨角色或把只有一半的发言当成一段问答',()=>{
  const pair=[user(wish),{...teacher(reply),keepExchange:true}]
  for(const extra of [{gapBefore:true},{rolePlay:1},{contextOnly:true}]) {
    assert.deepEqual([...exchanges([pair[0],{...pair[1],...extra}])],[])
  }
  assert.deepEqual([...exchanges([...pair,{...user(choice),gapBefore:true}])],[[0,1]])
  const latest=user('today')
  assert.deepEqual(sampleWithGaps([...pair,latest],{maxItems:1}),[{...latest,gapBefore:true}])
})

test('T3 不评估或不记录时，旧课堂标记不进入随堂资料，学员原话仍能接着聊',async()=>{
  const messages=[user(wish),{...teacher(reply),keepExchange:true},{...user(choice),afterHint:true,possibleRepeat:true}]
  for(const method of ['live','chat']) {
    for(const extra of [{intent:'free'},{memoryRevision:null}]) {
      const {api,input,sent}=fixture()
      await api[method]({...lesson,...extra,messages,sdp:'offer'},'fixture')
      assert.deepEqual(input(),messages.map(m=>m.text))
      assert(!JSON.stringify(sent[0].input).includes('latestMayRepeatExample'))
      assert(!sent[0].instructions.includes('"afterHint"') && !sent[0].instructions.includes('"possibleRepeat"'))
      assert(!sent[0].tools?.some(t=>t.name==='keep_exchange'))
    }
  }
})

test('T1/T6 Live 只在可核对的交接时同步呈现条件，迟到重排不重发，停顿不触发教学',()=>{
  const thread=new Thread()
  thread.beginAudio(language)
  const send=(role,delta,start_ms,end_ms)=>thread.fragment({role,delta,start_ms,end_ms})
  send('assistant','Have you tried the ferry?',0,1900)
  thread.present({text:'available',audio:'blocked'})
  assert.equal(send('user',' ',2000,2100),undefined)
  assert.deepEqual(send('user','Well',2100,2900),{replyCue:{text:'available',audio:'blocked'}})
  assert.equal(send('user',' I',3000,3110),undefined)
  assert.equal(send('user',' prefer walking.',6900,8000),undefined)
  assert.deepEqual(send('assistant','Oh,',7500,8300),{overlapAfter:true})
  assert.equal(send('assistant',' sorry.',8300,8600),undefined)
  assert.equal(send('user',' sometimes',7250,7590),undefined)
  thread.beginAudio(language)
  assert.equal(send('user','Yes.',20,70),undefined)
  send('assistant','Can you hear me?')
  thread.present({text:'hidden'})
  assert.equal(send('user','Yes.',100,600),undefined)
})
