import test from 'node:test'
import assert from 'node:assert/strict'
import * as classroom from '../web/thread.js'

const user = text => ({role:'user',text,language:'英语'})
const teacher = text => ({role:'assistant',text,language:'英语'})
const review = thread => thread.context({reflection:true,language:'英语'})

test('T2/T6 长谈后保留开场需要、中间示范与回答、最新更正，跳过的部分不伪装成相邻发言',()=>{
  const thread = new classroom.Thread()
  thread.entries.push(teacher('想聊什么？'), user('点单没问题，想和邻桌接上话。'))
  for(let i=0;i<260;i++) thread.entries.push(teacher('Try asking about project '+i), user('Which project? '+i))
  thread.entries.push(user('我想了解对方的经历，但不想冒犯。'))
  for (const messages of [thread.context(),review(thread)]) {
    assert(messages.length<=128)
    assert(messages.some(m=>m.text===thread.entries[1].text))
    assert.equal(messages.at(-1).text,thread.entries.at(-1).text)
    const indices=messages.map(m=>thread.entries.findIndex(entry=>entry.text===m.text))
    assert(indices.some((n,i)=>n>200 && n<320 && n%2===1 && indices[i-1]===n-1))
    for(const [i,n] of indices.entries()) {
      if(!i) continue
      assert(n>indices[i-1])
      assert.equal(!!messages[i].gapBefore,n>indices[i-1]+1)
    }
  }
  assert.equal(thread.entries.length,523)
  assert(!thread.entries.some(m=>m.gapBefore))
})

test('T6 截取长课时保留整段，不截半条提示，不破坏多字节文本',()=>{
  const thread = new classroom.Thread()
  for(let i=0;i<20;i++) thread.entries.push(user(i+'😀学'.repeat(3300)))
  const original=thread.entries.map(m=>m.text)
  const context=thread.context()
  assert.equal(context[0].text,original[0])
  assert.equal(context.at(-1).text,original.at(-1))
  assert(context.every(m=>original.includes(m.text)))
  assert(context.reduce((n,m)=>n+m.text.length,0)<=48000)
  const bytes=Buffer.byteLength(JSON.stringify(thread.entries.slice(0,4)))
  const selected=classroom.sampleMessages(thread.entries,{maxBytes:bytes,maxItems:4})
  assert.equal(selected[0],thread.entries[0])
  assert.equal(selected.at(-1),thread.entries.at(-1))
  assert(selected.length<=4)
  assert(selected.every(m=>thread.entries.includes(m)))
  assert(Buffer.byteLength(JSON.stringify(selected))<=bytes)
  assert.deepEqual(classroom.sampleMessages(thread.entries,{maxBytes:10}),[])
})

test('T2 开场愿望被简短应答分成多段，保留上下文让老师理解完整意思',()=>{
  const thread=new classroom.Thread()
  thread.beginAudio('英语')
  const opening=['嗯，我想','出门的时候','自己点菜，','这个已经会了。','想练的其实是','怎么和别人多聊聊。']
  for(const delta of opening) {
    thread.fragment({role:'user',delta})
    thread.fragment({role:'assistant',delta:'嗯。'})
  }
  for(let i=0;i<450;i++) thread.entries.push(user('Something else '+i))
  const messages=review(thread)
  assert.deepEqual(messages.slice(0,12).filter(m=>m.role==='user').map(m=>m.text),opening)
})

test('T6 多次相同的短答依然按时间位置标记省略，标记也计入网络预算',()=>{
  const short=Object.freeze(user('Oh…'))
  const items=Array(200).fill(short)
  const sampled=classroom.sampleWithGaps(items,{maxBytes:720})
  assert.equal(sampled[0],short)
  assert(sampled.some(m=>m.gapBefore))
  assert(Buffer.byteLength(JSON.stringify(sampled))<=720)
})

test('T6 极长的连续语音保留完整文字与转写来源，服务端可按单条长度处理',()=>{
  const thread=new classroom.Thread()
  thread.beginAudio('英语')
  const delta='A'+'🎶'.repeat(7200)+'结束'
  thread.fragment({role:'user',delta})
  const messages=review(thread)
  assert(messages.every(m=>m.text.length<=12000 && m.text.isWellFormed() && m.voice && m.contextOnly))
  assert.equal(messages.map(m=>m.text).join(''),delta)
})

test('T6 长课抽样前识别换语种与早先示范，避免把另一语言或跟读记作独立表现',()=>{
  const thread=new classroom.Thread()
  thread.entries.push(user('我想练问路。'),teacher('How do I get there?'))
  for(let i=0;i<200;i++) thread.entries.push(user('Something else '+i))
  thread.entries.push(user('换成法语'),user('Où se trouve la gare ?'),user('换回英语'),user('How do I get there?'))
  const messages=review(thread)
  assert(messages.some(m=>m.text==='换成法语'))
  assert(messages.find(m=>m.text.startsWith('Où')).contextOnly)
  assert(!messages.at(-1).contextOnly)
  assert(messages.at(-1).possibleRepeat)
})

test('T3/T8 已隔开的旧课堂、迟到的语音片段及另一语言的记录不能进入复盘',()=>{
  const thread=new classroom.Thread()
  thread.beginAudio('英语')
  thread.fragment({role:'user',delta:'old',start_ms:100,end_ms:140})
  thread.separate()
  thread.fragment({role:'assistant',delta:'late',start_ms:20,end_ms:40})
  assert.deepEqual(thread.context(),[])
  thread.entries.push(user('first'),{...user('later'),language:'日语'},user('now'))
  assert.deepEqual(review(thread),[{role:'user',text:'now',voice:false}])
  assert.equal(thread.entries[0].text,'old')
})

test('T3 取消发送或迟到转写不能撤销本段已经提出的拒绝',()=>{
  const thread=new classroom.Thread()
  thread.entries.push(user('Hi.'),user('这次别记，也别评估我'))
  assert.equal(thread.limits().privateSession,true)
  thread.entries.pop()
  assert.deepEqual(thread.limits(),{privateSession:true,noAssessment:true,stopComparison:false})
  thread.separate()
  assert.deepEqual(thread.limits(),{privateSession:false,noAssessment:false,stopComparison:false})
})

test('T3 自然语言拒绝记录覆盖分段转写，免评估、暂停纠错与中止实验相互独立',()=>{
  const check=(...input)=>classroom.restrictions(input.map(user))
  const normal={privateSession:false,noAssessment:false,stopComparison:false}
  for(const request of [
    ['这段话不要写进我的学习档案'],['这段话不','要写','进我的学习档案'],
    ['别把这段对话记下来'],['先别参考以前的记录'],['这次别记'],
    ['今日は記録しないでください'], ['この話は保存しないで'],
    ['Keep this off the record.'],['Please don’t write this down.'],
    ['Please do','not save this'],['Keep this off','the record.'],['Don’t sa','ve this.']
  ]) assert.equal(check(...request).privateSession,true,request.join(' '))
  for(const request of ['别评估我','Just chat, don’t evaluate me.','評価しないでください'])
    assert.deepEqual(check(request),{...normal,noAssessment:true})
  assert.deepEqual(check('请停止比较'),{...normal,stopComparison:true})
  for(const request of ['先别打断我纠错','我不记得怎么说了','I don’t remember the word','请比较一下两个单词'])
    assert.deepEqual(check(request),normal)
  assert.deepEqual(classroom.restrictions([teacher('这次别记'),user('继续吧')]),normal)
  assert(classroom.restrictions([user('不要写进'),teacher('明白了'),user('我的学习档案')]).privateSession)
})
