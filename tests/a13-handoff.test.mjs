import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {first, reactions, resume, suggestion} from './a13-cases.mjs'
import {ordinary,example} from './a14-lesson.mjs'
import {Thread} from '../web/thread.js'

async function sent(method, {body,prior,memories=[]}) {
  let input
  const provider=createProvider({fetchImpl:async (_,request)=>{
    const data=JSON.parse(request.body)
    input=(data.session||data).input.map(({role,content})=>({role,content:typeof content==='string'?content:content[0].text}))
    return Response.json(data.session ? {transport:{sdp:'answer'}} :
      {output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'ok'}]}]})
  }})
  await provider[method]({...body,sdp:'offer'},'local',undefined,memories,prior)
  const [{content},...history]=input
  if (method==='live') {
    assert(history.length<=127)
    assert(Buffer.byteLength(content)+Buffer.byteLength(JSON.stringify(history))<=7600)
  }
  return {settings:JSON.parse(content.slice(content.indexOf('{'))),history}
}

test('T2/T7 转入 Live 时，旧记录不能挤掉老师的提示、本人反应和随后澄清的完整顺序',async()=>{
  for (const key of Object.keys(reactions)) {
    const example=resume(key)
    const {history}=await sent('live',example)
    assert.equal(history[0].content,first)
    const original=example.body.messages
    const start=original.findIndex(m=>m.text===suggestion)
    assert.deepEqual(history.slice(start-original.length),original.slice(start).map(({role,text})=>({role,content:text})))
  }
})

test('T2/T8 Live 保留分段目标、接近中途的最后一次换语种和紧邻当前的交流',async()=>{
  const thread=new Thread()
  thread.beginAudio('英语')
  const opening=['嗯，我想','出门的时候','自己点菜，','这个已经会了。','想练的其实是','怎么和别人多聊聊。']
  for (const delta of opening) {
    thread.fragment({role:'user',delta})
    thread.fragment({role:'assistant',delta:'嗯。'})
  }
  for (let i=0;i<58;i++) {
    thread.entries.push({role:'user',text:i===22?'接下来换成法语':i===12?'换成日语':'Something else '+i},
      {role:'assistant',text:'Thank you, that is interesting, would you mind sharing more about what you just said?'})
  }
  const messages=thread.context()
  const {history}=await sent('live',{body:{messages}})
  assert.deepEqual(history.slice(0,12).filter(m=>m.role==='user').map(m=>m.content),opening)
  assert(history.some(x=>x.content.endsWith('接下来换成法语')))
  assert.deepEqual(history.slice(-8).map(x=>x.content),messages.slice(-8).map(x=>x.text))
})

test('T6 Live 的条数上限、字节上限和既有省略合并时，按原时间位置标出每个缺口',async()=>{
  for (const length of [0,80]) {
    const messages=Array.from({length:128},(_,i)=>({
      role:i%2?'assistant':'user',text:i+' '+('🌱"\n'.repeat(length)),gapBefore:i===126
    }))
    const {history}=await sent('live',{body:{messages}})
    if (!length) assert.equal(history.length,127)
    assert.equal(history[0].content,messages[0].text)
    assert.equal(history.at(-1).content,messages.at(-1).text)
    let previous=-1
    for (const {role,content} of history) {
      const index=messages.findIndex(m=>content.endsWith(m.text) && content.replace(/^〔[^〕]*〕/,'')===m.text)
      assert(index>previous)
      assert.equal(role,messages[index].role)
      assert.equal(content.includes('省略'),messages[index].gapBefore || index>previous+1)
      previous=index
    }
  }
})

test('T2 超长教师发言末尾仍带回本人最新意愿，截断处可见，保留完整 Unicode 与转义字符',async()=>{
  for (const fill of ['🌌'.repeat(5500),'\u0001"\\\n'.repeat(2900)]) {
    const example=resume()
    const latest=example.body.messages.at(-1).text
    const end='最后一个例子。'
    example.body.messages.push({role:'assistant',text:fill+end})
    const {history}=await sent('live',example)
    assert.equal(history[0].content,first)
    assert(history.some(m=>m.content===reactions.boundary))
    assert.equal(history.at(-2).content,latest)
    const last=history.at(-1)
    assert.equal(last.role,'assistant')
    assert.match(last.content,/省略.*最后一个例子。$/s)
    assert(last.content.isWellFormed() && !last.content.includes('�'))
  }
})

test('T2 能容下的长教师答复保持完整，前文的缺口仍然清楚',async()=>{
  const example=resume()
  const text='这句话还可以这么理解。'.repeat(130)
  const latest=example.body.messages.at(-1).text
  example.body.messages.push({role:'assistant',text})
  const {history}=await sent('live',example)
  assert.equal(history[0].content,first)
  assert.equal(history.at(-2).content,latest)
  assert.equal(history.at(-1).content,text)
  assert(history.some(m=>m.content.includes('省略')))
})

test('T2 连续超长的发言保留学员开场和双方各自的末尾',async()=>{
  const example=resume()
  const over='\u0001'.repeat(11500)
  example.body.messages.push({role:'user',text:over+'先教我怎么委婉拒绝。'},{role:'assistant',text:over+'你来试试看。'})
  const {history}=await sent('live',example)
  assert.equal(history[0].content,first)
  assert.match(history.at(-2).content,/省略.*先教我怎么委婉拒绝。$/s)
  assert.match(history.at(-1).content,/省略.*你来试试看。$/s)
})

test('T2 超长学员发言保留最后的换题，预算允许时不截断完整原话',async()=>{
  const end='今天先聊这个。'
  for (const length of [1200,4900]) {
    const text='🎷'.repeat(length)+end
    const example=resume()
    example.body.messages.push({role:'user',text})
    const {history}=await sent('live',example)
    const last=history.at(-1).content
    if (length===1200) assert.equal(last,text)
    else assert.match(last,/省略.*今天先聊这个。$/s)
    assert(last.isWellFormed() && !last.includes('�'))
  }
})

test('T6/T7 复访先带完整的近期自述与表现，来源、帮助和反例条件不被旧建议挤掉',async()=>{
  const {body,prior}=resume()
  const fact=(basis,finding,day,origin)=>({
    basis,finding,skill:'加入对话',context:'只看到字幕',evidence:'文字交流',support:'prompted',
    help:'给过句首',reliability:'听力仍未知',
    provenance:{id:crypto.randomUUID(),source:'text',at:`2026-09-${day}T10:00:00Z`,...origin && {origin}}
  })
  const goal=fact('self','我更想说上自己的经历',23)
  const observed=fact('observed','用给出的开头提到自己养的猫',22)
  const correction=fact('self','上次有小抄',24,'correction')
  const old=fact('observed','这条只有更早的记录',11)
  const recent=fact('self','当时想先听',12)
  prior.history=[recent,goal,old]
  prior.plan={profile:[{basis:'observed',finding:'无日期的旧摘要'},correction,observed],
    focus:'建议'.repeat(140),next:'再试'.repeat(155),
    today:{title:'旧活动',why:'缘由'.repeat(115),activity:'内容'.repeat(175),check:'检查'.repeat(115)},
    insights:[{skill:'接话',assessment:'猜测'.repeat(130),scope:'场合'.repeat(90),probe:'追问'.repeat(105)}]}
  for (const method of ['live','chat']) {
    const {settings:{longTerm}}=await sent(method,{body,prior})
    for (const [key,source] of [['history',goal],['profile',observed],['correction',correction]]) {
      const {id,...provenance}=source.provenance
      const rows=[longTerm[key]].flat()
      assert.deepEqual(rows.filter(row=>row?.finding===source.finding),[{...source,provenance}])
      assert(!JSON.stringify(longTerm).includes(id))
    }
  }
})

test('T7/T8/T9 忙碌档案仍保留更正、同意的试验、两次条件与跨语言许可，免评估时隔离',async()=>{
  const {body,prior}=resume()
  const [before,after]=prior.history
  const self={...before,basis:'self',finding:'不想追问私人经历',provenance:{...before.provenance,id:crypto.randomUUID()}}
  prior.plan.profile=[self]
  prior.connections=[{before,after,material:'changed',outcome:'unclear'}]
  prior.study={status:'active',question:'什么时候更容易开口？',methods:['等一下','给个开头'],
    burden:'多等一会',check:'换话题再试',checks:[],
    trials:prior.history.map(source=>({method:'等一下',source,sourceId:source.provenance.id}))}
  body.comparison=true
  const correction={kind:'correction',language:body.language,text:'是看着字幕回答的。'}
  const shared={kind:'strategy',scope:'all',language:'日语',text:'等我说完再示范',next:'仅限日语'}
  const memories=[correction,shared]
  const {settings,history}=await sent('live',{body,prior,memories})
  assert(history.some(m=>m.content===reactions.boundary))
  assert.equal(settings.longTerm.study.question,prior.study.question)
  assert(settings.longTerm.study.omitted && settings.longTerm.study.trials.length)
  assert.equal(settings.longTerm.profile?.[0].finding,self.finding)
  assert.equal(settings.longTerm.history?.[0].basis,'observed')
  const pair=settings.longTerm.connections[0]
  assert.equal(pair.before.finding,before.finding)
  assert.equal(pair.after.finding,after.finding)
  assert.deepEqual(settings.memories.map(m=>m.text),[correction.text,shared.text])
  assert(!JSON.stringify(settings).includes(shared.next))
  const free=await sent('live',{body:{...body,intent:'free'},prior,memories})
  assert(!free.settings.longTerm)
  assert(!JSON.stringify(free.settings).includes(shared.text))
})

test('同一次示范切换文字或语音时，只给老师一个线索，保留原话与学员主动改写的空间',async()=>{
  for (const method of ['live','chat']) {
    const body=ordinary('echo')
    const {settings,history}=await sent(method,{body})
    assert.equal(settings.latestMayRepeatExample,true)
    assert.deepEqual(history,body.messages.map(({role,text})=>({role,content:text})))
    assert(!JSON.stringify(settings).includes(example))
    for (const other of [ordinary(),{...body,intent:'free'},{...body,messages:body.messages.slice(-1)}]) {
      assert(!('latestMayRepeatExample' in (await sent(method,{body:other})).settings))
    }
  }
})

test('长聊省略中段示范时保留疑点，换课后不带过来',async()=>{
  const body=ordinary('echo')
  const thread=new Thread()
  const passage=Array.from({length:140},(_,i)=>({role:i%2?'assistant':'user',text:'new detail '+i}))
  const turns=[...passage,...body.messages.slice(-2,-1),...passage,body.messages.at(-1)]
  thread.entries.push(...turns.map(m=>({...m,language:body.language})))
  const messages=thread.context(body)
  assert(!messages.some(m=>m.text===body.messages.at(-2).text))
  assert(messages.at(-1).possibleRepeat)
  assert(!messages.some(m=>m.turnId || m.allowed))
  for (const method of ['live','chat']) {
    const {settings}=await sent(method,{body:{...body,messages}})
    assert(settings.latestMayRepeatExample)
  }
  assert(!thread.context({intent:'free'}).at(-1).possibleRepeat)
  thread.separate()
  thread.entries.push({role:'user',text:example,language:body.language})
  assert(!thread.context(body).at(-1).possibleRepeat)
})
