import test from 'node:test'
import assert from 'node:assert/strict'
import {Thread,sampleWithGaps} from '../web/thread.js'

const lesson={language:'英语',intent:'learn'}
const review={...lesson,reflection:true,identify:true}
const speak=(thread,role,delta,start_ms,end_ms)=>thread.fragment({role,delta,start_ms,end_ms})
const ask=(thread,start=100,end=1100)=>speak(thread,'assistant','Can you make it?',start,end)
const reply=(thread,start=1200,end=2000)=>speak(thread,'user','Just before six.',start,end)
const last=(thread,options=review)=>thread.context(options).at(-1)
function room() {
  const thread=new Thread()
  thread.beginAudio(lesson.language)
  return thread
}

test('T6 前一句文字曾经可用，关掉字幕后作答也保留这一点。开口后再切换不能回填',()=>{
  const thread=room()
  ask(thread)
  thread.present({text:'available'})
  thread.present({text:'hidden'})
  reply(thread)
  const a=last(thread)
  assert.deepEqual(a.cue,{text:'available',audio:'unknown'})
  assert.deepEqual(last(thread,lesson).cue,a.cue)
  ask(thread,2300,3100)
  thread.present({text:'hidden'})
  thread.present({audio:'signal'})
  reply(thread,3200,3900)
  thread.present({text:'available',audio:'blocked'})
  const b=last(thread)
  assert.deepEqual(b.cue,{text:'hidden',audio:'signal'})
  assert.deepEqual(thread.context(review)[1],a)
  assert.deepEqual(Object.keys(b).sort(),['cue','role','text','turnId','voice'])
})

test('T6 在教师尚未说完时开口只标区间交叠。恢复播放不能消除先前的阻碍',()=>{
  const thread=room()
  speak(thread,'assistant','Are you free',100,600)
  thread.present({text:'hidden',audio:'blocked'})
  speak(thread,'assistant',' on Monday?',650,1400)
  thread.present({text:'hidden',audio:'signal'})
  reply(thread,1300)
  assert.deepEqual(last(thread).cue,{text:'hidden',audio:'blocked',overlap:true})
  ask(thread,2100,2600)
  thread.present({text:'unknown'})
  reply(thread,2600,3200)
  assert.deepEqual(last(thread).cue,{text:'unknown',audio:'unknown'})
})

test('T6 字幕分段不是切换说话人，连续提示中出现过的文字与播放受阻都保留',()=>{
  const thread=room()
  speak(thread,'assistant','Would you',100,600)
  thread.present({text:'hidden',audio:'blocked'})
  thread.present({text:'available'})
  speak(thread,'assistant','like to join us?',3100,3800)
  thread.present({text:'hidden',audio:'signal'})
  reply(thread,3900,4800)
  assert.deepEqual(last(thread).cue,{text:'available',audio:'blocked'})
  ask(thread,5000,5800)
  thread.present({text:'hidden'})
  reply(thread,5900,6500)
  assert.deepEqual(last(thread).cue,{text:'hidden',audio:'unknown'})
})

test('T6 观察不全不推断全程隐藏，补交的教师片段不能冒充当时的呈现',()=>{
  const thread=room()
  speak(thread,'assistant','Would you',100,600)
  speak(thread,'assistant',' like to join us?',850,1100)
  thread.present({text:'hidden'})
  reply(thread)
  assert.deepEqual(last(thread).cue,{text:'unknown',audio:'unknown'})
  const reordered=room()
  speak(reordered,'assistant',' like to join us?',850,1100)
  reordered.present({text:'hidden'})
  speak(reordered,'assistant','Would you',100,600)
  reordered.present({text:'hidden'})
  reply(reordered)
  assert(!last(reordered).cue)
})

test('T6 只有直接相邻的同次语音能关联。文字、换角色、缺少时间或未采集时不猜',()=>{
  for (const path of ['restart','story','write','noTime','noSample','invalid','empty']) {
    const thread=room()
    if (path==='noTime') speak(thread,'assistant','Monday?')
    else if (path==='empty') speak(thread,'assistant',' … ',50,1000)
    else ask(thread)
    if (path!=='noSample') thread.present({text:'hidden'})
    if (path==='restart') thread.beginAudio(lesson.language)
    if (path==='story') thread.setRolePlay(true)
    if (path==='write') thread.write('user','Just before six.',lesson.language)
    else if (path==='invalid') reply(thread,900,450)
    else reply(thread)
    assert(!('cue' in last(thread)),path)
  }
})

test('T6 字幕分行与重排不能凭空生成新条件，后续完整对话的来源不受影响',()=>{
  const thread=room()
  ask(thread)
  thread.present({text:'available'})
  reply(thread)
  speak(thread,'user','Or a bit later.',4000,4300)
  assert(!last(thread).cue)
  ask(thread,4600,5400)
  thread.present({text:'hidden'})
  reply(thread,5600,6100)
  const later=last(thread)
  assert.deepEqual(later.cue,{text:'hidden',audio:'unknown'})
  speak(thread,'assistant',' on Monday?',800,1150)
  assert.deepEqual(last(thread),later)
  assert(!thread.context(review)[1].cue)
  const delayed=room()
  reply(delayed)
  ask(delayed)
  delayed.present({text:'available',audio:'signal'})
  assert(!last(delayed).cue)
})

test('T3/T8 不评估、不记录、换语言或省略上一句时不发送提示条件',()=>{
  for(const restriction of ['不要评估我','今天别记']) {
    const thread=room()
    ask(thread)
    thread.present({text:'hidden'})
    reply(thread)
    assert(last(thread).cue)
    const sampled=sampleWithGaps(thread.context(review),{maxItems:1})
    assert.equal(sampled.length,1)
    assert(sampled[0].gapBefore)
    assert(!sampled[0].cue)
    assert(!last(thread,{...lesson,intent:'free'}).cue)
    assert(!last(thread,{...lesson,language:'日语'}).cue)
    thread.write('user',restriction,lesson.language)
    for (const options of [lesson,review]) assert(!thread.context(options).some(m=>m.cue))
  }
})

test('T8 课中口头要求切换语言后，教师接续与课后复盘都不会把这段话算回原语言',()=>{
  const thread=room()
  speak(thread,'user','换成法语',10,100)
  speak(thread,'assistant','Vous arrivez quand ?',150,1100)
  thread.present({text:'hidden',audio:'signal'})
  speak(thread,'user','À six heures.',1200,1800)
  for (const options of [lesson,review]) {
    assert.equal(last(thread,options).text,'À six heures.')
    assert(!last(thread,options).cue)
  }
  speak(thread,'user','换回英语',4000,4700)
  ask(thread,5000,6000)
  thread.present({text:'available'})
  reply(thread,6200,7100)
  for (const options of [lesson,review]) assert.equal(last(thread,options).cue.text,'available')
})
