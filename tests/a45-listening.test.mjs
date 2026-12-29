import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate as flush} from 'node:timers/promises'
import {recordingRequest} from '../server/listening.mjs'
import {voiceNote,createListening,playback} from '../web/listening.js'
import {reviewPartner,partnerInput} from '../server/partner.mjs'
import {Thread} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'
import {mp3,take} from './a31-fixture.mjs'

const note={line:'I meant Monday at four.',speaker:'同事',voice:'marin',speed:1}
test('T4/T6 重音只能取自原话，换重音另做一条，调速可以复用，没有重音原文留档',async t=>{
  const calls=[]
  const room=createListening({render(){},make:async n=>{calls.push(n);return {data:'audio'}},
    player:async()=>({dispose(){},setSpeed(){}})})
  t.after(room.clear)
  const stressed={...note,emphasis:'Monday'}
  assert.deepEqual(JSON.parse(recordingRequest(stressed).messages[1].content),{line:note.line,emphasis:'Monday'})
  assert(!voiceNote({...note,emphasis:'Tuesday'}))
  room.direct(stressed,room.version())
  await flush()
  room.direct({...stressed,speed:0.8},room.version())
  await flush()
  assert.equal(calls.length,1)
  room.direct({...stressed,emphasis:'four'},room.version())
  await flush()
  assert.equal(calls.length,2)
  assert(!('emphasis' in playback({...stressed,state:'ended',plays:1})))
})
test('重音片段读错数字时只在原时限内再做一次，仍然读错则不播',async()=>{
  for(const correct of [true,false]) {
    const attempts=[]
    const provider=createProvider({fetchImpl:async(_,{body})=>{
      const request=JSON.parse(body)
      attempts.push(request)
      return Response.json(take(correct && attempts.length===2?note.line:'I meant Monday at five.'))
    }})
    const body={intent:'learn',clip:{...note,emphasis:'four'}}
    if(correct)assert.equal((await provider.clip(body,'fixture')).data,mp3)
    else await assert.rejects(provider.clip(body,'fixture'),{status:502})
    assert.equal(attempts.length,2)
    assert.deepEqual(JSON.parse(attempts[1].messages[1].content),{line:note.line})
    assert.equal(attempts[1].audio.voice,note.voice)
    assert.match(attempts[1].messages[0].content,/19 through 22/)
  }
})

test('T6/T9 搭档收到的是交流内容，回顾时才能看到呈现条件。播放干扰不作能力失败',async()=>{
  const language='英语',thread=new Thread()
  thread.beginAudio(language)
  const say=(role,delta,start_ms,end_ms)=>thread.fragment({role,delta,start_ms,end_ms})
  say('assistant','The meeting is on Monday.',0,900)
  thread.present({audio:'blocked',text:'hidden'})
  say('user','Could you say that again?',1020,1430)
  say('assistant','Did you mean Thursday?',1400,1650)
  thread.finishAudio(true)
  const turns=thread.entries.map(entry=>({...entry,...thread.listeningContext(entry)}))
  assert(turns[1].overlapAfter)
  assert.equal(turns[1].cue.audio,'blocked')
  const task={partner:'A colleague',opening:'How about next week?',skill:'确认时间',place:'前台'}
  const packet=partnerInput({language,phase:'partner',guest:task,turns:turns.slice(0,2)})
  assert(!JSON.stringify(packet).includes('blocked'))
  const body={language,task,turns,support:'none',shownHint:false}
  const result=await reviewPartner({body,model:'fixture',respond:async req=>{
    assert(JSON.stringify(req.input).includes('blocked'))
    return {text:JSON.stringify({learner:1,listener:2,status:'notYet',exchange:'missed',feedback:'需要重说'})}
  }})
  assert.equal(result.status,'invalid')
  assert(!result.item)
})
