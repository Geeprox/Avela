import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate as flush} from 'node:timers/promises'
import {createProvider} from '../server/provider.mjs'
import {readRecording,recordingRequest} from '../server/listening.mjs'
import {readVisual,visualRequest} from '../server/studio.mjs'
import {voiceNote,createListening,playback,audible} from '../web/listening.js'
import {Thread} from '../web/thread.js'
import {clip,mp3,take,forecast} from './a31-fixture.mjs'

const scope={intent:'learn',memoryRevision:0,language:'英语',goal:'',messages:[]}
const full={...clip,plays:1,state:'ended'}

test('T2 only the authorized fictional line leaves for synthesis and a matching MP3 take is playable',async()=>{
  const payload=recordingRequest({...clip,history:'private'})
  assert.deepEqual(JSON.parse(payload.messages.at(-1).content),{line:clip.line})
  assert.equal(payload.store,false)
  assert(!JSON.stringify(payload).includes('private'))
  assert.equal(payload.audio.format,'mp3')
  assert.equal(readRecording(take('Five minutes late!'),clip.line).data,mp3)
  assert(!readRecording(take('Fifteen minutes late.'),clip.line))
  assert(!readRecording(take('A part.'),'Apart.'))
  assert(!readRecording(take('3.5 minutes'),'35 minutes'))
  assert(!readRecording(take(clip.line,mp3.slice(0,80)),clip.line))
  const silent={duration:2,getChannelData:()=>new Float32Array(48000)}
  assert(!audible(silent))
  assert(!audible({...silent,duration:45}))
  assert(audible({...silent,getChannelData:()=>new Float32Array([0,0.1,0])}))
  for(const invalid of [{speed:4},{voice:'cloned'},{line:' '},{line:'a\nb'},{speaker:'x'.repeat(33)}])assert(!voiceNote({...clip,...invalid}))
  for(const invalid of [{plays:0},{plays:1000},{state:'heard'}])assert(!playback({...full,...invalid}))
  const provider=createProvider({fetchImpl:async()=>assert.fail('no upstream call')})
  for(const body of [{intent:'free',clip},{intent:'learn',comparison:true,clip},{intent:'learn',clip:{}}])
    await assert.rejects(provider.clip(body,'fixture'),e=>[400,403].includes(e.status))
})

test('T4 a model can reserve or withdraw a voice independently from the page and camera',()=>{
  const options={forecast:true,canPrepareClip:true,reserveSound:clip}
  const payload=visualRequest(options,scope,'fixture')
  assert.deepEqual(JSON.parse(payload.input).reserveSound,clip)
  assert(payload.text.format.schema.properties.sound)
  assert(!visualRequest(options,{...scope,comparison:true},'fixture').text.format.schema.properties.sound)
  for(const sound of [clip,'discard','reveal','keep']) {
    const text=JSON.stringify({...forecast,sound})
    assert.deepEqual(readVisual(text,true,true),{...forecast,sound})
    assert.throws(()=>readVisual(text,true,false))
  }
  assert.deepEqual(readVisual(JSON.stringify({...forecast,sound:{voice:'unavailable'}}),true,true),forecast)
})

function fixture() {
  const jobs=[],players=[],screen=[],guards=[],reports=[]
  const room=createListening({
    make:(note,signal)=>new Promise((resolve,reject)=>jobs.push({note,signal,resolve,reject})),
    render:state=>screen.push(state),guard:v=>guards.push(v),report:r=>reports.push(r),
    player(data,speed,events) {
      const item={events,speed,plays:0,setSpeed(value){this.speed=value},play(){this.plays++;events.playing()},pause(){},dispose(){this.disposed=true}}
      players.push(item)
      return item
    }
  })
  return {room,jobs,players,screen,guards,reports}
}
test('T4 prewarming stays invisible, revealing reuses the same take and only the learner plays it',async()=>{
  const {room,jobs,players,screen,guards}=fixture()
  room.direct(clip,room.version())
  const old=room.version()
  jobs[0].resolve({data:'pcm'})
  await flush()
  assert.equal(screen.length,0)
  room.direct('reveal',old)
  room.direct({...clip,line:'new'},old)
  assert.equal(players[0].plays,0)
  assert.equal(players[0].speed,clip.speed)
  assert.equal(jobs.length,1)
  await room.toggle()
  players[0].events.ended()
  await room.toggle()
  players[0].events.ended()
  assert.deepEqual(room.take(),{...full,plays:2})
  assert.equal(room.take(),undefined)
  assert(players[0].disposed)
  assert.deepEqual(guards,[true,false,true,false])
})
test('T4 replaying at a different speed reuses the take, but a changed fact or lesson needs a new one',async()=>{
  const {room,jobs,players}=fixture()
  room.offer(clip)
  jobs[0].resolve({data:'pcm'})
  await flush()
  await room.toggle()
  players[0].events.ended()
  room.repoint()
  assert.deepEqual(room.take(),full)
  room.offer({...clip,speed:1})
  await flush()
  assert.equal(players[1].speed,1)
  assert.equal(jobs.length,1)
  room.clear()
  room.offer(clip)
  assert.equal(jobs.length,2)
  room.offer({...clip,line:'Ten minutes late.'})
  assert(jobs[1].signal.aborted)
  assert.equal(jobs.length,3)
  room.clear()
})
test('T4 delayed decoding keeps play unavailable and cancellation disposes a late buffer',async()=>{
  const ready=Promise.withResolvers(),stale=Promise.withResolvers()
  const pending=[ready,stale],states=[]
  let played=0,disposed=0
  const track={play(){played++},dispose(){disposed++}}
  const room=createListening({make:async()=>({data:'compressed'}),render:s=>states.push(s),
    player:()=>pending.shift().promise})
  room.direct(clip,room.version())
  await flush()
  room.direct('reveal',room.version())
  assert(states.at(-1).pending)
  await room.toggle()
  assert.equal(played,0)
  ready.resolve(track)
  await flush()
  assert.equal(states.at(-1).pending,false)
  await room.toggle()
  assert.equal(played,1)
  room.clear()
  room.offer(clip)
  await flush()
  room.clear()
  stale.resolve(track)
  await flush()
  assert.equal(disposed,2)
  assert.equal(states.at(-1),null)
})
test('T4 typing to Live preserves the draft, retunes locally and reports each outcome only once',async()=>{
  const {room,jobs,players,reports}=fixture()
  room.direct(clip,room.version())
  const earlier=room.version()
  jobs[0].resolve({data:'pcm'})
  await flush()
  room.handoff(true)
  room.direct('discard',earlier)
  assert.deepEqual(room.facts().reserveSound,clip)
  const adjusted={...clip,speed:1.1}
  room.direct(adjusted,room.version())
  assert(room.offer(adjusted,true))
  await flush()
  assert.equal(jobs.length,1)
  assert.equal(players.length,1)
  assert.equal(players[0].speed,adjusted.speed)
  assert.equal(room.facts().offeredSound.state,'unplayed')
  await room.toggle()
  room.pause()
  assert.deepEqual(reports,[])
  await room.toggle()
  players[0].events.ended()
  assert(!room.offer(adjusted,true))
  await room.toggle()
  room.pause()
  await room.toggle()
  players[0].events.ended()
  assert.deepEqual(reports,[{...full,speed:1.1}])
  assert.deepEqual(room.take(),{...full,speed:1.1,plays:2})
  room.clear()
})

test('T8 a draft may change speed during decode, but cannot survive a change in permission',async()=>{
  const ready=Promise.withResolvers()
  const track={setSpeed(speed){this.speed=speed},dispose(){this.disposed=true}}
  let decodes=0
  const room=createListening({make:async()=>({data:'mp3'}),player:()=>{decodes++;return ready.promise},render(){}})
  room.direct(clip,room.version())
  await flush()
  room.handoff(true)
  room.offer({...clip,speed:0.75},true)
  ready.resolve(track)
  await flush()
  assert.equal(track.speed,0.75)
  assert.equal(decodes,1)
  room.handoff(false)
  assert(track.disposed)
  assert.equal(room.take(),undefined)
  assert.equal(room.facts().reserveSound,undefined)
  const {room:pending,jobs,players}=fixture()
  pending.direct(clip,pending.version())
  pending.handoff(false)
  assert(jobs[0].signal.aborted)
  jobs[0].resolve({})
  await flush()
  assert.equal(players.length,0)
})

test('T4 repeated Live delegations cannot displace or restart an unanswered recording',async()=>{
  const {room,jobs,screen}=fixture()
  assert(room.offer(clip,true))
  assert(room.offer(clip,true))
  const next={...clip,line:'We changed platforms.'}
  assert(!room.offer(next,true))
  assert.equal(jobs.length,1)
  assert(!jobs[0].signal.aborted)
  jobs[0].resolve({})
  await flush()
  assert.equal(screen.at(-1).pending,false)
  assert(!room.offer(next,true))
  assert.equal(room.take().line,clip.line)
  assert(room.offer(next,true))
  room.clear()
})
test('T8 a change of mind, interrupted playback, synthesis failure and a late result remain distinct',async()=>{
  const {room,jobs,players,screen}=fixture()
  room.direct(clip,room.version())
  room.direct('discard',room.version())
  assert(jobs[0].signal.aborted)
  room.offer(clip)
  assert.equal(room.take().state,'unplayed')
  jobs[0].resolve({})
  jobs[1].resolve({})
  room.offer(clip)
  jobs[2].reject(new Error())
  await flush()
  assert.equal(room.take().state,'failed')
  assert.equal(players.length,0)
  room.offer(clip)
  jobs[3].resolve({})
  await flush()
  await room.toggle()
  room.pause()
  players[0].events.ended()
  assert.equal(room.take().state,'partial')
  room.offer({...clip,voice:'ash'})
  room.clear()
  jobs[4].resolve({})
  await flush()
  assert.equal(players.length,1)
  assert.equal(screen.at(-1),null)
})
test('T6 playback never becomes learner speech, a verbatim echo stays qualified, and private mode clears it',()=>{
  const thread=new Thread()
  thread.write('assistant','What did you catch?',scope.language)
  thread.write('user',clip.line,scope.language)
  thread.heard(full)
  const rows=thread.context(scope)
  assert.equal(rows.length,2)
  assert.deepEqual(rows[1].recording,full)
  assert(rows[1].possibleRepeat)
  for(const options of [{memoryRevision:null},{intent:'free'}])
    assert(!thread.context({...scope,...options}).some(m=>m.recording))
  thread.separate()
  thread.beginAudio('英语')
  thread.fragment({role:'user',delta:'Hello',start_ms:0,end_ms:20})
  thread.fragment({role:'user',delta:'I missed it',start_ms:400,end_ms:600},full)
  assert.deepEqual(thread.context(scope).map(m=>!!m.recording),[false,true])
  thread.fragment({role:'assistant',delta:'Oh',start_ms:300,end_ms:320})
  assert(!thread.context(scope).some(m=>m.recording))
})
test('T10 the capability is opt-in, separate from personal recall and never an input instruction',async()=>{
  const calls=[]
  const client=createProvider({fetchImpl:async(url,options)=>{
    const data=JSON.parse(options.body)
    calls.push(data)
    return data.session?Response.json({transport:{sdp:'answer'}},{status:201}):Response.json({output:[
      {type:'message',role:'assistant',content:[{type:'output_text',text:'Ready?'}]}]})
  }})
  for(const extra of [{},{canOfferClip:true},{canOfferClip:true,intent:'free'},{canOfferClip:true,comparison:true}]) {
    await client.live({...scope,...extra,offeredSound:full,sdp:'sdp-offer'},'fixture')
    await client.chat({...scope,...extra,messages:[{role:'user',text:'Sorry?',recording:full}]},'fixture')
    const [live,chat]=calls.slice(-2)
    const content=live.session.input[0].content[0].text
    const settings=JSON.parse(content.slice(content.indexOf('{')))
    const expected=extra.canOfferClip && !extra.comparison && extra.intent!=='free'
    assert.deepEqual(settings.offeredSound,expected?full:undefined)
    assert(!live.session.instructions.includes(clip.line))
    for(const panel of [chat,live.session.delegation.responses])
      assert.equal(!!panel.tools?.some(t=>t.name==='offer_recording'),!!extra.canOfferClip && !extra.comparison && extra.intent!=='free')
    assert(!chat.instructions.includes(clip.line))
    assert.equal(chat.input[0].content.includes(clip.line),!extra.comparison && extra.intent!=='free')
  }
})
