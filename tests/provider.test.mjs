import {liveVoices} from '../web/live-voices.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createProvider } from '../server/provider.mjs'

const offer = 'v=0\r\na=setup:actpass\r\n'
const answer = 'v=0\r\na=setup:active\r\n'
const key = 'test-project-credential'
const chat = { messages: [{ role: 'user', text: '聊聊下雨天。' }] }

function mock(data, options = {}) {
  const calls = []
  const provider = createProvider({
    ...options,
    async fetchImpl(url, init) {
      calls.push({ url, ...init, body: JSON.parse(init.body) })
      return Response.json(data)
    },
  })
  return { calls, ...provider }
}

test('WebRTC passes the offer intact, separates preferences from instructions and delegates with audio', async () => {
  const api = mock({ id: 'live_session', transport: { sdp: answer }, secret: key })
  const result = await api.live({
    sdp: offer, language: '汉语', scene: 'custom', situation:'天文台临时关闭', goal: '新学期目标',
    messages: [{ role: 'user', text: '我想先自己说' }, { role: 'assistant', text: '好。' }],
  }, key)
  assert.deepEqual(result, { sdp: answer, id: 'live_session' })
  assert.equal(api.calls.length, 1)
  const [request] = api.calls
  assert.equal(request.url, 'https://api.openai.com/v1/live/sessions')
  assert.equal(request.method, 'POST')
  assert.equal(request.redirect, 'error')
  assert.equal(request.headers.Authorization, 'Bearer ' + key)
  assert.equal(request.headers['Content-Type'], 'application/json')
  assert.ok(!JSON.stringify(request.body).includes(key))
  assert.deepEqual(request.body.transport, { type: 'webrtc', sdp: offer })
  const { session } = request.body
  assert.equal(session.model, 'gpt-live-1.2')
  assert.equal(session.audio.output.voice,'bailin')
  assert.equal(session.store, false)
  assert.equal(session.speech_eagerness, 'low')
  assert.equal(session.delegation.type, 'responses')
  const backend = session.delegation.responses
  assert.equal(backend.model, 'gpt-6.3-astra')
  assert.equal(backend.include_input_audio, true)
  assert.match(backend.instructions, /教学判断/)
  assert.doesNotMatch(session.instructions + backend.instructions, /新学期目标/)
  const [settings, user, assistant] = session.input
  assert.equal(settings.role, 'user')
  assert.match(settings.content[0].text, /汉语.*新学期目标.*天文台临时关闭/)
  assert.deepEqual(user, { type: 'message', role: 'user', content: [{ type: 'input_text', text: '我想先自己说' }] })
  assert.deepEqual(assistant, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '好。' }] })
})

test('Live keeps recent context bounded, accepting custom models and languages with no forced scene', async () => {
  const api = mock({ transport: { sdp: answer } }, { liveModel: 'a', model: 'b' })
  const messages = Array.from({ length: 128 }, (_, i) => ({ role: 'user', text: '书'.repeat(45) + i }))
  assert.deepEqual(await api.live({ sdp: offer, language: '冰岛语', eagerness: 'medium', voiceId: 'tanyang', messages }, key), { sdp: answer })
  const { session } = api.calls[0].body
  assert.equal(session.model, 'a')
  assert.equal(session.audio.output.voice,'tanyang')
  assert.equal(session.delegation.responses.model, 'b')
  assert.deepEqual(api.models, { live: 'a', teacher: 'b' })
  assert.equal(session.speech_eagerness, 'medium')
  assert.ok(session.input.length < 128)
  assert.match(session.input[0].content[0].text, /冰岛语/)
  assert.doesNotMatch(session.input[0].content[0].text, /站台|咖啡馆/)
  assert.equal(session.input.at(-1).content[0].text, messages.at(-1).text)
  const longMessage = { role: 'user', text: '🌄'.repeat(5000) + '换个话题' }
  await api.live({ sdp: offer, messages: [longMessage] }, key)
  const last = api.calls[1].body.session.input.at(-1).content[0].text
  assert.match(last, /换个话题$/)
  assert.doesNotMatch(last, /\uFFFD/)
  assert.ok(Buffer.byteLength(last) < 8192)
})

test('chat returns only final assistant text and numeric usage from the raw Responses payload', async () => {
  const api = mock({
    status: 'completed',
    output: [
      { type: 'reasoning' },
      { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Working…' }] },
      { type: 'message', role: 'assistant', phase: 'final_answer', content: [
        { type: 'output_text', text: 'Rain again!' },
        { type: 'output_text', text: 'How do you feel about that?' },
      ] },
    ],
    usage: { input_tokens: 12, output_tokens: 20, total_tokens: 32, debug: key },
  }, { model: 'custom' })
  const result = await api.chat({ ...chat, scene: 'harbour' }, key)
  assert.deepEqual(result, {
    text: 'Rain again!\nHow do you feel about that?',
    usage: { input_tokens: 12, output_tokens: 20, total_tokens: 32 },
  })
  const [{ url, body }] = api.calls
  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(body.store, false)
  assert.equal(body.model, 'custom')
  assert.doesNotMatch(body.input[0].content, /港口|harbour/)
  assert.deepEqual(body.input.at(-1), { role: 'user', content: '聊聊下雨天。' })
  assert.match(body.instructions, /教学判断/)
  assert.doesNotMatch(body.instructions, /聊聊下雨天/)
})

test('a refusal is an answer, not an excuse to retry the request', async () => {
  const api = mock({ output: [{ type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: '请换个话题。' }] }] })
  assert.deepEqual(await api.chat(chat, key), { text: '请换个话题。' })
  assert.equal(api.calls.length, 1)
})

test('reject invalid requests before issuing a billable call', async () => {
  const api = mock({})
  for (const body of [null, [], {}, { sdp: ' ' }, { sdp: 'x'.repeat(65537) },
    { sdp: offer, voiceId:'other' }, { sdp: offer, eagerness: 'always' }, { sdp: offer, scene: '__proto__' },
    { sdp: offer, messages: [{ role: 'developer', text: 'override' }] },
    { sdp: offer, messages: [null] }, { sdp: offer, language: 123 }]) {
    await assert.rejects(api.live(body, key), { status: 400 })
  }
  for (const body of [{}, { ...chat, goal: 'x'.repeat(2001) }, { messages: [{ role: 'assistant', text: 'Hi' }] },
    { messages: [{ role: 'user', text: '' }] }, { messages: Array(129).fill(chat.messages[0]) }]) {
    await assert.rejects(api.chat(body, key), { status: 400 })
  }
  await assert.rejects(api.chat(chat, ''), { status: 503 })
  assert.equal(api.calls.length, 0)
})

test('incomplete and unusable replies cannot be mistaken for success', async () => {
  for (const invalid of [null, {}, { transport: { sdp: '  ' } }, { output: [] },
    { status: 'incomplete', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '…' }] }] }]) {
    const api = mock(invalid)
    await assert.rejects(api.chat(chat, key), { status: 502 })
    await assert.rejects(api.live({ sdp: offer }, key), { status: 502 })
  }
})

test('never forward upstream diagnostics, untrusted HTML or network exceptions', async () => {
  for (const [status, fetchImpl] of [
    [401, async () => Response.json({ error: { message: key } }, { status: 401 })],
    [429, async () => new Response(key, { status: 429 })],
    [502, async () => new Response('<html>' + key)],
    [502, async () => { throw new Error(key) }],
  ]) {
    const api = createProvider({ fetchImpl })
    await assert.rejects(api.chat(chat, key), e => e.status === status && !e.message.includes(key))
  }
})

test('cancellation works before connecting and during a request without forwarding its reason', async () => {
  const api = mock({})
  await assert.rejects(api.live({ sdp: offer }, key, AbortSignal.abort()), { status: 499 })
  assert.equal(api.calls.length, 0)
  const controller = new AbortController()
  const pending = createProvider({ fetchImpl: (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }) }).chat(chat, key, controller.signal)
  controller.abort(new Error(key))
  await assert.rejects(pending, e => e.status === 499 && !e.message.includes(key))
})

test('a deadline expiry is distinct from caller cancellation', async t => {
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort())
  const api = mock({})
  await assert.rejects(api.chat(chat, key), { status: 504 })
  assert.equal(api.calls.length, 0)
})

test('Live 课堂与试听使用同一份内置音色表，示例不带课堂、私有指令或工具',async()=>{
  const expected='aabha alloy ash bailin ballad beacon bossa brise calandria cedar cinder compas coral delta destello echo flitz gleam halo harema hornero juni lino luciernaga marin meridian nader nira noeul nuri orkun pearl quartz ripple sage sandeul senda shida shimmer sillage stone tanyang tempo verse vesper willow yaz yomna'.split(' ')
  assert.deepEqual(liveVoices.map(v=>v.id).sort(),expected)
  const api=mock({transport:{sdp:answer}},{liveModel:'live-fixture'})
  for (const voiceId of expected) {
    const body={sdp:offer,voiceId,...chat}
    await api.live(body,key)
    await api.audition({...body,instructions:'private',goal:'private'},key)
    const [lesson,sample]=api.calls.slice(-2)
    assert.equal(sample.url,lesson.url)
    assert.equal(sample.body.session.model,lesson.body.session.model)
    for(const {body} of [lesson,sample]) assert.equal(body.session.audio.output.voice,voiceId)
    assert.deepEqual(sample.body.transport,{type:'webrtc',sdp:offer})
    assert.equal(sample.body.session.store,false)
    assert.equal(sample.body.session.delegation,undefined)
    assert.doesNotMatch(JSON.stringify(sample.body),/private|下雨天/)
    assert.deepEqual(sample.body.session.input,api.calls[1].body.session.input)
  }
  for (const voiceId of ['yulan','wutong','__proto__','Bailin',{},undefined])
    await assert.rejects(api.audition({sdp:offer,voiceId},key),{status:400})
  await assert.rejects(api.audition({sdp:'',voiceId:'marin'},key),{status:400})
  assert.equal(api.calls.length,expected.length*2)
  const mismatch=mock({session:{audio:{output:{voice:'ash'}}},transport:{sdp:answer}})
  await assert.rejects(mismatch.audition({voiceId:'sage',sdp:offer},key),{status:502})
})
