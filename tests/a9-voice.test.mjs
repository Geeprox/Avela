import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {createVoice} from '../web/voice.js'

async function room(t, lookup, offerRecording,guideLesson) {
  const sent=[], events=[]
  const mic=Object.assign(new EventTarget(),{stop:t.mock.fn()})
  const stream={getTracks:()=>[mic],getAudioTracks:()=>[mic]}
  const channel=Object.assign(new EventTarget(),{
    readyState:'open', send:raw=>sent.push(JSON.parse(raw)), close(){}
  })
  const peer=Object.assign(new EventTarget(),{
    iceGatheringState:'complete', addTrack(){}, createDataChannel:()=>channel,
    createOffer:()=>({sdp:'offer'}), setLocalDescription(s){this.localDescription=s},
    setRemoteDescription(){}, close(){}
  })
  const mediaDevices={getUserMedia:async()=>stream}
  for (const [name,value] of Object.entries({RTCPeerConnection:function(){return peer},navigator:{mediaDevices}})) {
    const original=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{configurable:true,value})
    t.after(()=>original ? Object.defineProperty(globalThis,name,original) : delete globalThis[name])
  }
  const voice=createVoice({audio:{},exchange:async()=>({sdp:'answer'}),onEvent:event=>events.push(event),lookup,offerRecording,guideLesson})
  t.after(()=>voice.dispose())
  await voice.start()
  function emit(event) {
    channel.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(event)}))
  }
  emit({type:'session.started'})
  function batch(id, delegation_id='a') {
    const response={id,output:[],usage:{total_tokens:17}}
    emit({type:'session.delegation.created',delegation:{id:delegation_id,response_id:id,target:'responses'}})
    const event=(type,data)=>emit({type:'response.event',delegation_id,event:{type,...data}})
    event('response.created',{response})
    return {
      call:(call_id,query,overrides={})=>event('response.output_item.done',{
        item:{type:'function_call',call_id,name:'recall_learning',arguments:JSON.stringify({query}),...overrides}
      }),
      done:(type='response.completed',result=response)=>event(type,{response:result})
    }
  }
  return {voice,mic,sent,events,batch,emit}
}

test('A32 迟到、重复或取消的委托不能在改口后改课或再次递提示',async t=>{
  const apply=t.mock.fn(()=>({offered:true,updated:true,kept:false}))
  const {sent,batch,emit}=await room(t,undefined,undefined,apply)
  const change={keep:false,direction:'让她说完',hint:'What made…'}
  const tool={name:'guide_lesson',status:'completed',arguments:JSON.stringify(change)}
  const old=batch('old')
  old.call('1','',tool)
  emit({type:'session.input_transcript.delta',delta:'Wait, I meant…'})
  old.done()
  await flush()
  assert.equal(apply.mock.callCount(),0)
  assert.equal(JSON.parse(sent[0].item.output).status,'superseded')
  const first=batch('early','x'),last=batch('later','y')
  first.call('2','',tool)
  last.call('3','',tool)
  last.done()
  first.done()
  await flush()
  last.done()
  for (const [i,override] of [{status:'incomplete'},{arguments:'{}]'},{}].entries()) {
    const skipped=batch('skip'+i)
    skipped.call('other'+i,'',{...tool,...override})
    skipped.done(i===2?'response.cancelled':'response.completed')
  }
  await flush()
  assert.equal(apply.mock.callCount(),1)
  assert.deepEqual(apply.mock.calls[0].arguments,[change])
  assert(!JSON.stringify(sent).includes(change.hint))
  assert.equal(sent.filter(x=>x.item && JSON.parse(x.item.output).offered).length,1)
})

test('Live 只在委托完成后返回匹配的查询结果，重复事件不重查、不重启委托',async t=>{
  const lookup=t.mock.fn(async()=>({clues:['有提示时能接话']}))
  const {sent,events,batch}=await room(t,lookup)
  const first=batch('r1')
  first.call('c1','  接话  ')
  first.call('c1','重复')
  first.done('response.completed',{id:'unrelated'})
  await flush()
  assert.equal(lookup.mock.callCount(),0)
  first.done()
  first.done()
  await flush()
  assert.deepEqual(lookup.mock.calls.map(c=>c.arguments[0]),['接话'])
  assert.deepEqual(sent.map(e=>e.type),['response.item.create','response.create'])
  assert.deepEqual(sent[0].item,{type:'function_call_output',call_id:'c1',output:'{"clues":["有提示时能接话"]}'})
  assert(sent.every(e=>e.event_id))
  assert.equal(new Set(sent.map(e=>e.event_id)).size,2)
  assert.deepEqual(events.filter(e=>e.type==='usage'),[{type:'usage',tokens:17}])
  const next=batch('r2')
  next.done()
  await flush()
  assert.equal(sent.length,2)
})

test('Live 仅处理已授权的短查询。错误、越权和超长资料只返回不可用',async t=>{
  const lookup=t.mock.fn(async query=>{
    if (query==='失败') throw Error('private content')
    return {text:'敏感内容'.repeat(3000)}
  })
  const {sent,batch}=await room(t,lookup)
  const current=batch('r')
  current.call('a','x',{name:'update_profile'})
  current.call('b','x',{arguments:'{"query":"x","learnerSession":"fake"}'})
  current.call('c','x',{arguments:'malformed'})
  current.call('d',' ')
  current.call('e','a'.repeat(201))
  current.call('f','失败')
  current.call('g','过长')
  current.call('h','未完成',{status:'incomplete'})
  current.done()
  await flush()
  assert.deepEqual(lookup.mock.calls.map(c=>c.arguments[0]),['失败','过长'])
  assert.deepEqual(sent.map(e=>e.item?.call_id||e.type),['a','b','c','d','e','f','g','h','response.create'])
  for (const e of sent.slice(0,-1)) assert.deepEqual(JSON.parse(e.item.output),{status:'unavailable'})
})

test('Live 未提供查询权限时不泄露请求，也不会反复请求',async t=>{
  const {sent,batch}=await room(t)
  const a=batch('r')
  a.call('c','private')
  a.done()
  await flush()
  assert.equal(sent.length,2)
  assert.deepEqual(JSON.parse(sent[0].item.output),{status:'unavailable'})
  assert(!JSON.stringify(sent).includes('private'))
})

test('同时收到两个委托，取消其中一个时另一个仍可继续',async t=>{
  const lookup=t.mock.fn(async query=>({query}))
  const {sent,batch}=await room(t,lookup)
  const a=batch('r1','a'), b=batch('r2','b')
  a.call('c1','放弃')
  b.call('c2','继续')
  a.done('response.cancelled')
  a.done()
  b.done()
  await flush()
  assert.deepEqual(lookup.mock.calls.map(c=>c.arguments[0]),['继续'])
  assert.deepEqual(sent.map(e=>e.item?.call_id||e.type),['c2','response.create'])
})

test('挂断立即终止查询并释放话筒，返回慢的资料不能进入通话',async t=>{
  const pending=Promise.withResolvers()
  const lookup=t.mock.fn(()=>pending.promise)
  const {sent,voice,mic,batch}=await room(t,lookup)
  const a=batch('r')
  a.call('c','未完成')
  a.done()
  await flush()
  assert.equal(lookup.mock.callCount(),1)
  const signal=lookup.mock.calls[0].arguments[1]
  assert(!signal.aborted)
  voice.end()
  assert(signal.aborted)
  assert.equal(mic.stop.mock.callCount(),1)
  pending.resolve({text:'too late'})
  await flush()
  assert.deepEqual(sent,[{type:'session.close'}])
})

test('已取消的响应和晚到的旧事件都不能干扰同一委托的下一次查询',async t=>{
  const pending=Promise.withResolvers()
  const lookup=t.mock.fn(query=>query==='旧' ? pending.promise : {query})
  const {sent,batch}=await room(t,lookup)
  const old=batch('r1')
  old.call('c1','旧')
  old.done()
  await flush()
  old.done('response.cancelled')
  assert(lookup.mock.calls[0].arguments[1].aborted)
  const next=batch('r2')
  next.call('c2','新')
  const replay=batch('r1')
  replay.call('c1','旧')
  replay.done()
  next.done()
  pending.resolve({text:'stale'})
  await flush()
  assert.deepEqual(sent.map(e=>e.item?.call_id||e.type),['c2','response.create'])
  assert.deepEqual(JSON.parse(sent[0].item.output),{query:'新'})
})

test('查询超时不会阻塞交流，迟到的资料不再发送',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const pending=Promise.withResolvers()
  const lookup=t.mock.fn(()=>pending.promise)
  const {sent,batch}=await room(t,lookup)
  const a=batch('r')
  a.call('c','慢')
  a.done()
  t.mock.timers.tick(5_001)
  await flush()
  assert(lookup.mock.calls[0].arguments[1].aborted)
  assert.deepEqual(sent.map(e=>e.item?.call_id||e.type),['c','response.create'])
  assert.deepEqual(JSON.parse(sent[0].item.output),{status:'unavailable'})
  pending.resolve({text:'late'})
  await flush()
  assert.equal(sent.length,2)
})

test('A31 Live offers a recording at most once, honors mute and discards work overtaken by a reply',async t=>{
  const offer=t.mock.fn(()=>true)
  const {voice,mic,sent,batch,emit}=await room(t,undefined,offer)
  const note={speaker:'Driver',line:'Next stop, King Street.',speed:1,voice:'ash'}
  const args={name:'offer_recording',arguments:JSON.stringify(note)}
  const first=batch('one')
  first.call('1','',args)
  first.call('2','',args)
  first.done()
  await flush()
  assert.equal(offer.mock.callCount(),1)
  assert.deepEqual(offer.mock.calls[0].arguments,[note])
  assert.deepEqual(JSON.parse(sent[0].item.output),{offered:true,played:false,ready:'unknown'})
  const late=batch('two','second')
  emit({type:'session.input_transcript.delta',delta:'Wait, not that one.'})
  late.call('3','',args)
  late.done()
  await flush()
  assert.equal(offer.mock.callCount(),1)
  voice.guard(true)
  assert.equal(mic.enabled,false)
  voice.mute(true)
  voice.guard(false)
  assert.equal(mic.enabled,false)
  voice.mute(false)
  assert.equal(mic.enabled,true)
})
