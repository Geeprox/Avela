import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Thread, sampleWithGaps} from '../web/thread.js'

const review = thread=>thread.context({reflection:true,language:'英语',identify:true})
const user = text=>({role:'user',text,language:'英语'})
const voice = (thread,delta,start_ms,role='user')=>thread.fragment({role,delta,start_ms,end_ms:start_ms+100})
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

test('T6 同一次发言在重试和长课取样后仍可追溯，不同时间说同一句话各有来源',()=>{
  const thread=new Thread()
  const first=Object.freeze(user('Could I try it?'))
  thread.entries.push(first)
  const id=review(thread)[0].turnId
  assert.match(id,uuid)
  for(let i=0;i<200;i++) thread.entries.push(user('A different question '+i))
  thread.entries.push(user(first.text))
  const messages=review(thread)
  assert(messages.length<=128)
  assert.equal(messages[0].turnId,id)
  assert.match(messages.at(-1).turnId,uuid)
  assert.notEqual(messages.at(-1).turnId,id)
  const payload=sampleWithGaps(messages,{maxBytes:1100})
  assert.equal(payload[0].turnId,id)
  assert.equal(payload.at(-1).turnId,messages.at(-1).turnId)
  assert(Buffer.byteLength(JSON.stringify(payload))<=1100)
  assert.deepEqual(review(thread),messages)
})

test('T6/T8 只在获准的复盘请求中标记可引用发言，普通聊天、教师发言和其他语种都不带标识',()=>{
  const thread=new Thread()
  thread.entries.push({...user('Ready?'),role:'assistant'},user('Yes!'),user('换成法语'),
    user('Bonjour.'),user('换回英语'),user('X'.repeat(12001)))
  const messages=review(thread)
  assert.match(messages[1].turnId,uuid)
  assert.deepEqual(messages.filter(m=>'turnId' in m).map(m=>m.text),['Yes!'])
  for(const value of [thread,thread.context(),thread.context({identify:true}),
    thread.context({reflection:true,language:'英语'})]) assert(!JSON.stringify(value).includes(messages[1].turnId))
  for(const request of ['这次不要写进我的学习档案','先别评估我']) {
    thread.entries.push(user(request))
    assert(!review(thread).some(m=>'turnId' in m))
    thread.separate()
    thread.entries.push(user('Yes!'))
    assert.match(review(thread)[0].turnId,uuid)
    assert.notEqual(review(thread)[0].turnId,messages[1].turnId)
  }
})

test('T6 迟到的前缀和插入的其他轮次不会改变原发言的来源，重新接通后可以继续',()=>{
  const thread=new Thread()
  thread.entries.push(user('Nice!'))
  thread.beginAudio('英语')
  voice(thread,'to the park.',900)
  voice(thread,'Really?',1500,'assistant')
  voice(thread,'Yes.',1900)
  const before=review(thread)
  voice(thread,'I went ',600)
  voice(thread,'Where?',250,'assistant')
  const after=review(thread)
  assert.equal(after[2].text,'I went to the park.')
  assert.match(after[2].turnId,uuid)
  assert.equal(after[2].turnId,before[1].turnId)
  assert(!JSON.stringify(thread).includes(after[2].turnId))
  assert.equal(after.at(-1).turnId,before.at(-1).turnId)
  assert.equal(after[0].turnId,before[0].turnId)
  thread.beginAudio('英语')
  voice(thread,'Yes.',1900)
  assert.equal(review(thread).at(-2).turnId,before.at(-1).turnId)
  assert.notEqual(review(thread).at(-1).turnId,before.at(-1).turnId)
})

test('T6 已引用的语音被迟到字幕拆开或合并，保留上下文但不重复计入新表现',()=>{
  for(const split of [true,false]) {
    const thread=new Thread()
    thread.beginAudio('英语')
    voice(thread,'I saw ',100)
    voice(thread,'a dog.',split?1000:2200)
    voice(thread,'Another day.',4900)
    const before=review(thread)
    assert.equal(before.length,split?2:3)
    voice(thread,split?'What?':'a cat and ',split?450:1100,split?'assistant':'user')
    voice(thread,'Tell me more.',50,'assistant')
    const after=review(thread).filter(m=>m.role==='user')
    assert.equal(after.length,split?3:2)
    assert.equal(after.at(-1).turnId,before.at(-1).turnId)
    assert(after.slice(0,-1).every(m=>m.contextOnly && !('turnId' in m)))
    assert.equal(after.slice(0,-1).map(m=>m.text).join(''),split?'I saw a dog.':'I saw a cat and a dog.')
  }
})
