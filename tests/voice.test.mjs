import test from 'node:test'
import assert from 'node:assert/strict'
import {createVoice} from '../web/voice.js'

class Track extends EventTarget {
  kind = 'audio'
  enabled = true
  stopped = false
  stop() { this.stopped = true }
}

function stream(track) {
  return {getTracks: () => [track], getAudioTracks: () => [track]}
}

function setup(t, overrides = {}) {
  const mic = new Track(), speaker = new Track()
  const events = [], sent = []
  const channel = Object.assign(new EventTarget(), {
    readyState: 'open',
    send(value) { sent.push(JSON.parse(value)) },
    close() { this.readyState = 'closed' }
  })
  const peer = Object.assign(new EventTarget(), {
    iceGatheringState: 'complete',
    connectionState: 'connected',
    createDataChannel(name) { this.name = name; return channel },
    addTrack(track) { this.track = track },
    async createOffer() { return {sdp: 'offer'} },
    async setLocalDescription(value) { this.localDescription = value },
    async setRemoteDescription(value) { this.remoteDescription = value },
    close() { this.connectionState = 'closed' }
  })
  const audio = {
    paused: true,
    play() { this.paused = false },
    pause() { this.paused = true }
  }
  const mediaDevices = {getUserMedia: async () => stream(mic)}
  const receive = event => channel.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(event)}))
  const track = () => peer.dispatchEvent(Object.assign(new Event('track'), {track: speaker, streams: [stream(speaker)]}))
  const voice = createVoice({
    audio, exchange: async sdp => ({sdp: sdp === 'offer' ? 'answer' : ''}),
    onEvent: event => events.push(event), ...overrides
  })
  const getters = {
    RTCPeerConnection: function () { return peer },
    navigator: {mediaDevices}
  }
  for (const [name, value] of Object.entries(getters)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {configurable: true, value})
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name])
  }
  t.after(() => voice.dispose())
  const of = type => events.filter(e => e.type === type)
  return {voice, mic, speaker, mediaDevices, audio, peer, channel, receive, track, events, sent, of}
}

test('Live observations do not create turns, crowd out materials, or retry after a failed update', async t=>{
  const {voice,receive,of,sent}=setup(t)
  const cue={replyCue:{text:'hidden',audio:'unknown'}}
  await voice.start()
  voice.observe(cue)
  assert.equal(sent.length,0)
  receive({type:'session.started'})
  for (let i=0;i<30;i++) voice.observe(cue)
  voice.inform({visible:'menu'})
  assert.deepEqual(sent.map(e=>e.type),['session.thinking.append','session.thinking.append'])
  assert(sent[0].content.endsWith(JSON.stringify(cue)))
  assert(sent[1].content.includes('menu'))
  receive({type:'error',error:{client_event_id:sent[0].event_id}})
  assert.equal(of('notice').length,0)
  voice.observe({overlapAfter:true})
  assert(sent[2].content.endsWith('{"overlapAfter":true}'))
  receive({type:'session.thinking.appended',client_event_id:sent[2].event_id})
  voice.observe(cue)
  assert.equal(sent.length,4)
  receive({type:'error',error:{client_event_id:sent[1].event_id}})
  assert.equal(of('notice').length,1)
  voice.end()
  voice.observe(cue)
  assert.equal(sent.at(-1).type,'session.close')
})

test('waits for session.started and keeps the original timestamped fragments', async t => {
  const {voice, peer, receive, of, sent} = setup(t)
  await voice.start()
  assert.equal(peer.name, 'oai-events')
  assert.deepEqual(peer.remoteDescription, {type: 'answer', sdp: 'answer'})
  assert.deepEqual(of('state').map(e => e.value), ['requesting', 'connecting'])
  voice.mute(true)
  receive({type: 'session.output_transcript.delta', delta: 'old'})
  assert.deepEqual(sent, [])
  receive({type: 'session.started'})
  receive({type: 'session.input_transcript.delta', delta: 'I', start_ms: 10, end_ms: 30})
  receive({type: 'session.output_transcript.delta', delta: ' Hey', start_ms: 5, end_ms: 23})
  assert.equal(of('state').at(-1).value, 'active')
  assert.deepEqual(of('fragment'), [
    {type: 'fragment', role: 'user', delta: 'I', start_ms: 10, end_ms: 30},
    {type: 'fragment', role: 'assistant', delta: ' Hey', start_ms: 5, end_ms: 23}
  ])
  assert.deepEqual(of('speaking'), [])
  const begin = id => receive({type: 'session.delegation.created', delegation: {id}})
  const complete = id => receive({type: 'response.event', delegation_id: id, event: {type: 'response.completed'}})
  begin('a'); begin('b'); complete('a')
  assert.deepEqual(of('busy').map(e => e.value), [true])
  complete('b')
  assert.deepEqual(of('busy').map(e => e.value), [true, false])
})

test('microphone sends silence through startup, including the interval after SDP and before confirmation',async t=>{
  const ready=Promise.withResolvers()
  const answer=Promise.withResolvers()
  const {voice,peer,mic,receive,of}=setup(t,{exchange:()=>{ready.resolve();return answer.promise}})
  const starting=voice.start()
  await ready.promise
  assert.equal(peer.track,mic)
  assert.equal(mic.enabled,false)
  answer.resolve({sdp:'answer'})
  await starting
  assert.equal(mic.enabled,false)
  receive({type:'session.started'})
  assert(mic.enabled)
  voice.mute(true)
  receive({type:'session.started'})
  assert.equal(mic.enabled,false)
  assert.equal(of('state').filter(s=>s.value==='active').length,1)
})

test('cancelled microphone is never re-enabled by a late session start',async t=>{
  const {voice,mic,receive}=setup(t)
  await voice.start()
  voice.end()
  receive({type:'session.started'})
  assert(mic.stopped)
  assert.equal(mic.enabled,false)
})

test('muting silences the local track immediately and tracks server acknowledgments', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {voice, sent, mic, receive, of} = setup(t)
  await voice.start()
  receive({type: 'session.started'})
  voice.mute(true)
  assert.equal(mic.enabled, false)
  assert.equal(sent[0].type, 'session.input_audio.mute')
  receive({type: 'session.input_audio.muted', client_event_id: sent[0].event_id})
  t.mock.timers.tick(5_001)
  assert.equal(of('notice').length, 0)
  voice.mute(false)
  assert.equal(mic.enabled, true)
  assert.equal(sent[1].type, 'session.input_audio.unmute')
  receive({type: 'session.input_audio.muted', client_event_id: sent[0].event_id})
  t.mock.timers.tick(5_001)
  assert.equal(of('notice').length, 1)
})

test('blocked playback recovers on user action, meters use actual inbound and input audio levels', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const levels=[]
  const {voice, audio, peer, receive, track, of} = setup(t,{onLevels:(...pair)=>levels.push(pair)})
  peer.getStats = async () => [
    {type: 'media-source', kind: 'audio', audioLevel: 0.1},
    {type: 'inbound-rtp', kind: 'audio', audioLevel: 0.3}
  ]
  audio.play = async () => { throw new DOMException('Autoplay', 'NotAllowedError') }
  await voice.start()
  track()
  receive({type: 'session.started'})
  await Promise.resolve()
  assert.equal(of('blocked').at(-1).value, true)
  assert.deepEqual(levels.at(-1),[0,.1])
  assert.deepEqual(of('speaking'), [{type: 'speaking', role: 'user', active: true}])
  audio.play = () => { audio.paused = false }
  await voice.resume()
  t.mock.timers.tick(125)
  await Promise.resolve()
  assert.equal(of('blocked').at(-1).value, false)
  assert.deepEqual(levels.at(-1),[.3,.1])
  assert.deepEqual(of('speaking').at(-1), {type: 'speaking', role: 'assistant', active: true})
  voice.mute(true)
  assert.deepEqual(of('speaking').at(-1), {type: 'speaking', role: 'user', active: false})
  t.mock.timers.tick(125)
  await Promise.resolve()
  assert.deepEqual(levels.at(-1),[.3,0])
  audio.volume=0
  t.mock.timers.tick(125)
  await Promise.resolve()
  assert.deepEqual(levels.at(-1),[0,0])
  voice.end()
  const end=levels.length
  t.mock.timers.tick(500)
  await Promise.resolve()
  assert.equal(levels.length,end)
})

test('end releases both devices now, retains transport until the final receipt and ignores late events', async t => {
  const {voice, track, peer, audio, mic, speaker, sent, receive, channel, events, of} = setup(t)
  await voice.start()
  track()
  receive({type: 'session.started'})
  voice.end()
  voice.end()
  assert.ok(mic.stopped && speaker.stopped && audio.paused)
  assert.equal(audio.srcObject, null)
  assert.deepEqual(sent, [{type: 'session.close'}])
  assert.equal(channel.readyState, 'open')
  assert.equal(of('state').at(-1).value, 'closing')
  assert.equal(of('end').length, 0)
  receive({type: 'session.closed', reason: 'close_requested', usage: {seconds: 11}})
  const count = events.length
  receive({type: 'session.output_transcript.delta', delta: 'stale'})
  channel.dispatchEvent(new Event('close'))
  voice.dispose()
  track()
  assert.equal(events.length, count)
  assert.equal(peer.connectionState, 'closed')
  assert.equal(channel.readyState, 'closed')
  assert.equal(audio.srcObject, null)
  assert.equal(of('end').length, 1)
  assert.equal(of('end')[0].confirmed, true)
  assert.deepEqual(of('end')[0].usage, {seconds: 11})
})

test('an ICE disruption after hangup does not cut off a pending receipt on an open channel',async t=>{
  const {voice,peer,mic,receive,of,sent,channel}=setup(t)
  await voice.start()
  receive({type:'session.started'})
  voice.end()
  peer.connectionState='disconnected'
  peer.dispatchEvent(new Event('connectionstatechange'))
  assert(mic.stopped)
  assert.equal(channel.readyState,'open')
  assert.equal(of('end').length,0)
  receive({type:'session.closed',usage:{seconds:5}})
  assert.equal(of('end').length,1)
  assert.equal(of('end')[0].confirmed,true)
  assert.equal(channel.readyState,'closed')
  assert.deepEqual(sent,[{type:'session.close'}])
})

test('no receipt after timeout leaves final usage unconfirmed even when a late receipt arrives', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {voice, channel, receive, of} = setup(t)
  await voice.start()
  receive({type: 'session.started'})
  receive({type: 'session.usage.updated', usage: {seconds: 3}})
  voice.end()
  t.mock.timers.tick(15_001)
  receive({type: 'session.closed', usage: {seconds: 5}})
  assert.equal(channel.readyState, 'closed')
  assert.equal(of('end').length, 1)
  assert.equal(of('end')[0].confirmed, false)
  assert.equal(of('end')[0].usage, undefined)
})

test('denied microphone shows recovery options and never leaks internal messages', async t => {
  const {voice, mediaDevices, peer, of} = setup(t)
  mediaDevices.getUserMedia = async () => { throw new DOMException('private', 'NotAllowedError') }
  await voice.start()
  assert.equal(peer.localDescription, undefined)
  assert.equal(of('end')[0].confirmed, false)
  assert.match(of('end')[0].message, /麦克风/)
  assert.doesNotMatch(of('end')[0].message, /private/)
})

test('releasing while waiting for microphone drops a delayed capture', async t => {
  const {voice, mediaDevices, mic, peer, of} = setup(t)
  const pending = Promise.withResolvers()
  mediaDevices.getUserMedia = () => pending.promise
  const init = voice.start()
  voice.dispose()
  pending.resolve(stream(mic))
  await init
  assert.equal(mic.stopped, true)
  assert.equal(peer.localDescription, undefined)
  assert.equal(of('end').length, 1)
})

test('leaving during negotiation aborts the exchange and discards a late SDP answer', async t => {
  const ready = Promise.withResolvers(), answer = Promise.withResolvers()
  const {voice, peer, mic, of} = setup(t, {exchange: (_, signal) => {
    ready.resolve(signal)
    return answer.promise
  }})
  const init = voice.start()
  const signal = await ready.promise
  voice.end()
  assert.ok(signal.aborted && mic.stopped)
  answer.resolve({sdp: 'late'})
  await init
  assert.equal(peer.remoteDescription, undefined)
  assert.equal(of('end').length, 1)
})

test('failed exchange exposes only public messages, releases input and stops the peer', async t => {
  const {voice, peer, mic, of} = setup(t, {exchange: async () => {
    throw Object.assign(new Error('private'), {safeMessage: '请检查项目权限。'})
  }})
  await voice.start()
  assert.equal(mic.stopped, true)
  assert.equal(peer.connectionState, 'closed')
  assert.equal(of('end')[0].message, '请检查项目权限。')
})

test('disconnect before finalization releases tracks and reports only one failure', async t => {
  const {voice, peer, mic, channel, of, receive} = setup(t)
  await voice.start()
  receive({type: 'session.started'})
  peer.connectionState = 'disconnected'
  peer.dispatchEvent(new Event('connectionstatechange'))
  channel.dispatchEvent(new Event('error'))
  assert.equal(mic.stopped, true)
  assert.equal(of('end').length, 1)
  assert.equal(of('end')[0].confirmed, false)
})

test('incomplete ICE cannot create a billable remote session', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const exchange = t.mock.fn()
  const {voice, peer, mic, of} = setup(t, {exchange})
  peer.iceGatheringState = 'gathering'
  const init = voice.start()
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(10_001)
  await init
  assert.equal(exchange.mock.callCount(), 0)
  assert.equal(mic.stopped, true)
  assert.equal(of('end')[0].confirmed, false)
})

test('missing session.started times out even when SDP completes', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {voice, mic, of} = setup(t)
  await voice.start()
  t.mock.timers.tick(35_001)
  assert.equal(mic.stopped, true)
  assert.equal(of('end')[0].confirmed, false)
  assert.equal(of('media').length,1)
  assert.match(of('end')[0].message,/语音会话已创建/)
  assert.equal(of('state').some(s=>s.value==='active'),false)
})

test('a lost microphone cannot create a remote session',async t=>{
  const exchange=t.mock.fn()
  const {voice,mic,of}=setup(t,{exchange})
  mic.readyState='ended'
  await voice.start()
  assert.equal(exchange.mock.callCount(),0)
  assert(mic.stopped)
  assert.match(of('end')[0].message,/麦克风/)
})

test('a failed media path after the only answer does not trigger a second exchange or enable speech',async t=>{
  const exchange=t.mock.fn(async()=>({sdp:'answer'}))
  const {voice,mic,peer,channel,of,receive}=setup(t,{exchange})
  await voice.start()
  peer.connectionState='failed'
  peer.dispatchEvent(new Event('connectionstatechange'))
  channel.dispatchEvent(new Event('close'))
  receive({type:'session.started'})
  assert.equal(of('end').length,1)
  assert.equal(exchange.mock.callCount(),1)
  assert.match(of('end')[0].message,/语音会话已创建/)
  assert(mic.stopped && !mic.enabled)
})

test('page dismissal immediately releases tracks and ignores a delayed rejection from autoplay', async t => {
  const {voice, mic, peer, track, audio, of, receive} = setup(t)
  const pending = Promise.withResolvers()
  audio.play = () => pending.promise
  await voice.start()
  track()
  receive({type: 'session.started'})
  voice.dispose()
  pending.reject(new Error('private'))
  await Promise.resolve()
  assert.equal(mic.stopped, true)
  assert.equal(peer.connectionState, 'closed')
  assert.equal(of('end')[0].confirmed, false)
  assert.equal(of('blocked').length, 0)
})

test('backend usage arriving during finalization is counted once and is separate from voice seconds', async t => {
  const {voice,receive,of} = setup(t)
  await voice.start()
  receive({type:'session.started'})
  voice.end()
  const result = {type:'response.event',event:{type:'response.completed',response:{id:'test',usage:{total_tokens:47}}}}
  receive(result)
  receive(result)
  receive({type:'session.closed',usage:{seconds:12}})
  assert.deepEqual(of('usage'),[{type:'usage',tokens:47}])
  assert.equal(of('end')[0].usage.seconds,12)
})
