import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate as flush} from 'node:timers/promises'
import {createCoach,sampleTurns} from '../web/coach.js'
import {Thread} from '../web/thread.js'

const language='英语'
const question='How long does it take when it rains?'
const ideas=['问她还想了解什么，也可以接着聊雨天的通勤。']
const teacher={role:'assistant',text:'I walk home.',voice:true}
const cue={text:'hidden',audio:'blocked',overlap:true}
const learner={role:'user',text:question,voice:true,cue}
const recording={voice:'marin',speed:0.8,state:'partial',plays:0}

async function prepare(t,messages,rolePlay) {
  const sent=Promise.withResolvers(),done=Promise.withResolvers(),updates=[]
  const coach=createCoach({allowed:()=>true,current:()=>({language,messages,rolePlay}),focus:()=>'',receipt(){},
    recentSpeakers:()=>messages.filter(row=>row.role==='user').slice(-2),update:x=>updates.push(x),
    api:(_,body)=>{sent.resolve(body);return done.promise}})
  t.after(coach.stop)
  coach.consider(true)
  return {coach,updates,body:await sent.promise,deliver:async()=>{done.resolve({ideas});await flush()}}
}

test('T6 同一句追问，只换实际展开的部分，随堂备课能分清句首和句尾',async t=>{
  for(const hint of ['How long does it take','when it rains']) {
    const thread=new Thread()
    thread.write('user','How…',language)
    thread.reply({space:{hint}},language)
    thread.openSpokenHint(thread.spokenHint)
    thread.write('user',question,language)
    const run=await prepare(t,thread.context({language,intent:'learn',memoryRevision:0}))
    assert.deepEqual(run.body.messages.at(-1),{role:'user',text:question,afterSpace:true,afterHint:true,openedHint:hint})
    await run.deliver()
  }
})

test('T6/T8 双端只传当次回执和打开的提示，不带台词、身份、未展开内容或推测',async t=>{
  const note={...recording,line:'A private script.',speaker:'A private name',emphasis:'script'}
  const messages=[{...teacher,rolePlay:3,openedHint:'hidden',afterHint:true,recording:note},
    {...learner,rolePlay:3,afterHint:true,openedHint:' when it rains ',recording:note,hintAvailable:true}]
  const run=await prepare(t,messages,3)
  const expected=[{...teacher,rolePlay:3},{...learner,rolePlay:3,recording,openedHint:'when it rains',afterHint:true}]
  assert.deepEqual(run.body.messages,expected)
  assert.deepEqual(sampleTurns(run.body.messages,3),expected)
  await run.deliver()
  for(const flags of [{hintAvailable:true},{afterHint:'yes'},{afterHint:true,openedHint:'not\na hint'},
    {afterHint:true,openedHint:'x'.repeat(121)},{afterHint:true,openedHint:''}]) {
    const [row]=sampleTurns([{...learner,openedHint:'hidden',recording:{...note,plays:1},...flags}])
    assert(!row.openedHint && !row.recording && !row.cue)
  }
})

test('T6 只给完整相邻且同一角色的语音问答附上字幕与信号条件',()=>{
  assert.deepEqual(sampleTurns([teacher,learner]),[teacher,learner])
  for(const messages of [
    [learner],[{...teacher,voice:false},learner],[teacher,{...learner,voice:false}],
    [{...teacher,gapBefore:true},learner],[teacher,{...learner,gapBefore:true}],
    [{...teacher,text:'a'.repeat(361)},learner],[teacher,{...learner,text:'a'.repeat(361)}],
    [teacher,{...teacher,contextOnly:true},learner],[teacher,{...teacher,rolePlay:1},learner],
    [teacher,{...learner,cue:{...cue,audio:'heard'}}],
    [teacher,learner,...Array(9).fill(teacher)]
  ]) {
    const rows=sampleTurns(messages)
    assert(rows.length<=10)
    assert.equal(rows.find(m=>m.role==='user').cue,undefined)
  }
  assert.deepEqual(sampleTurns([teacher,{...learner,contextOnly:true}]),[teacher])
  assert.deepEqual(sampleTurns([teacher,learner],1),[])
})

test('T6 连续说话分成两段字幕，截去前段时不能把整段的播放条件归到后半句',()=>{
  const t=new Thread()
  t.beginAudio(language)
  t.fragment({role:'assistant',delta:'At the park.',start_ms:0,end_ms:500})
  t.present({text:'available',audio:'blocked'})
  t.fragment({role:'assistant',delta:'Before five.',start_ms:2300,end_ms:2800})
  t.present({text:'hidden',audio:'signal'})
  t.fragment({role:'user',delta:'Five.',start_ms:3000,end_ms:3500})
  t.finishAudio(true)
  const rows=t.context({language,intent:'learn',memoryRevision:0})
  assert.equal(sampleTurns(rows)[2].cue.audio,'blocked')
  const tail=Array(8).fill(teacher)
  assert.equal(sampleTurns([...rows,...tail])[1].cue,undefined)
  assert.equal(sampleTurns([{...rows[0],text:'a'.repeat(361)},...rows.slice(1)])[2].cue,undefined)
  const before={role:'user',text:'I…',leftSpace:true}
  const after={role:'user',text:'I can make it!',afterSpace:true}
  assert.equal(sampleTurns([before,after])[1].afterSpace,true)
  assert.equal(sampleTurns([before,after,...tail,teacher])[0].afterSpace,undefined)
})

test('T6/T8 提示、实际播放或语音来源改变后，丢弃迟到结果和已收到的旧建议',async t=>{
  for(const change of [
    rows=>{rows[1].openedHint='when it rains'},
    rows=>{rows[1].recording={...recording,state:'ended',plays:1}},
    rows=>{rows[0].contextOnly=true},
    rows=>{rows[1]={...rows[1]}}
  ]) {
    for(const late of [true,false]) {
      const rows=[{...teacher},{...learner,afterHint:true,openedHint:'How long',recording}]
      const run=await prepare(t,rows)
      if(!late) {
        await run.deliver()
        assert.deepEqual(run.coach.ideas(),ideas)
      }
      change(rows)
      if(late) {
        await run.deliver()
        assert.deepEqual(run.updates,[])
      }
      assert.equal(run.coach.ideas(),undefined)
    }
  }
})
