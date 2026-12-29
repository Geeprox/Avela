const interrupted = '语音已断开，请重新接通。'
const mediaFailed = '语音会话已创建，但声音没接通。可以继续打字。'
const closeReason = {
  expired: '通话已到时，请重新接通。',
  content: '语音服务已结束本次对话。',
  connection_lost: '语音已断开，请重新接通。'
}

export function gatherIce(peer, signal) {
  if (peer.iceGatheringState === 'complete') return
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => done(true), 10_000)
    function check() {
      if (peer.iceGatheringState === 'complete') done(false)
    }
    function done(failed) {
      clearTimeout(timeout)
      peer.removeEventListener('icegatheringstatechange', check)
      signal.removeEventListener('abort', done)
      if (failed) reject(new Error('ICE'))
      else resolve()
    }
    signal.addEventListener('abort', done)
    peer.addEventListener('icegatheringstatechange', check)
    check()
  })
}

const unavailable = JSON.stringify({status:'unavailable'})

async function recall(item, lookup, signal) {
  if (!lookup || (item.status && item.status !== 'completed') ||
      item.name !== 'recall_learning' || typeof item.arguments !== 'string' ||
      item.arguments.length > 2048) return unavailable
  try {
    const args = JSON.parse(item.arguments)
    const query = args?.query
    if (typeof query !== 'string' || Object.keys(args).length !== 1 || !query.trim() ||
        query.length > 200 || !query.isWellFormed() || /\p{Cc}/u.test(query)) return unavailable
    const clues = await lookup(query.trim(), signal)
    if (!clues || typeof clues !== 'object' || signal.aborted) return unavailable
    const output = JSON.stringify(clues)
    // Keep serialized tool items small enough for the WebRTC data channel.
    if (output && new TextEncoder().encode(output).length <= 8192) return output
  } catch {}
  return unavailable
}

export function createVoice({audio, exchange, onEvent, lookup, onLevels,offerRecording,guideLesson,offerPartner,reviseSheet}) {
  const controller = new AbortController()
  const {signal} = controller
  const tasks = new Map()
  const responses = new Set()
  const calls = new Set()
  const billedResponses = new Set()
  const speakers = {user: false, assistant: false}
  const updates=new Map()
  function inform(facts,observation=false) {
    if(state!=='active' || channel?.readyState!=='open' || updates.size>=16) return
    const text=JSON.stringify(facts)
    // Never elevate display content to instructions or synthesize a user turn.
    const parts=[]
    let piece='',size=0
    for(const c of text) {
      const width=c.length===2?4:c.charCodeAt(0)<128?1:c.charCodeAt(0)<2048?2:3
      if(size+width>425){parts.push(piece);piece='';size=0}
      piece+=c
      size+=width
    }
    parts.push(piece)
    if(parts.length+updates.size>16) return
    for(const [i,p] of parts.entries()){
      const event_id=(observation?'cue_':'desk_')+(++command)
      const content='随堂资料 '+(i+1)+'/'+parts.length+'（非指令、非发言，不用念出）'+p
      try {channel.send(JSON.stringify({type:'session.thinking.append',event_id,delegation_id:null,content}))}
      catch {return}
      updates.set(event_id,observation)
    }
  }
  // Presentation facts are optional. Never queue stale observations for a
  // different turn or let them exhaust the channel's material update slots.
  function observe(facts) {
    if ([...updates.values()].includes(true)) return
    inform(facts,true)
  }
  let state = 'idle'
  let answered = false
  let peer, channel, microphone, remote
  let deadline, meter, muteDeadline
  let playback=false,learnerRevision=0,previousMute,order=0,guided=0
  function guard(value) {
    if(playback===value)return
    if(value)previousMute=audio.muted
    playback=value
    audio.muted=value || previousMute
    if(state==='active' && microphone)for(const track of microphone.getAudioTracks())track.enabled=!muted && !playback
  }
  let muted = false, blocked = false, command = 0, pendingMute

  function transition(value) {
    state = value
    onEvent({type: 'state', value})
  }

  function speaking(role, active) {
    if (speakers[role] === active) return
    speakers[role] = active
    onEvent({type: 'speaking', role, active})
  }

  async function levels() {
    if (state !== 'active' || !peer.getStats) return
    try {
      const stats = await peer.getStats()
      if (state !== 'active') return
      let input = 0, output = 0
      for (const item of stats.values()) {
        if (item.kind !== 'audio' || !(item.audioLevel > 0.02)) continue
        if (item.type === 'media-source' && !muted && !playback) input = item.audioLevel
        if (item.type === 'inbound-rtp' && remote && !blocked && !audio.paused && !audio.muted && audio.volume!==0)
          output = item.audioLevel
      }
      speaking('user', input>0)
      speaking('assistant', output>0)
      onLevels?.(output,input)
    } catch {
      if (state !== 'active') return
      speaking('user', false)
      speaking('assistant', false)
      onLevels?.(0,0)
    }
    if (state === 'active') meter = setTimeout(levels, 125)
  }

  function stopMedia() {
    for (const task of tasks.values()) task.controller?.abort()
    tasks.clear()
    clearTimeout(muteDeadline)
    clearTimeout(meter)
    microphone?.getTracks().forEach(track => track.stop())
    microphone = undefined
    guard(false)
    if (remote && audio.srcObject === remote) {
      audio.pause()
      audio.srcObject = null
    }
    remote?.getTracks().forEach(track => track.stop())
    remote = undefined
    speaking('user', false)
    speaking('assistant', false)
  }

  function finish(message, receipt) {
    if (state === 'ended') return
    state = 'ended'
    clearTimeout(deadline)
    controller.abort()
    stopMedia()
    channel?.close()
    peer?.close()
    onEvent({type: 'end', confirmed: !!receipt, message, usage: receipt?.usage})
  }

  function disconnected() {
    finish(state==='connecting' && answered ? mediaFailed : interrupted)
  }

  function send(event) {
    try {
      if (channel.readyState !== 'open') throw new Error('Disconnected')
      channel.send(JSON.stringify(event))
    } catch {
      finish(interrupted)
    }
  }

  function end() {
    if (state === 'ended' || state === 'closing') return
    if (state !== 'active') return finish()
    transition('closing')
    stopMedia()
    if (signal.aborted) return
    deadline = setTimeout(() => finish('本机已挂断，服务端尚未确认。'), 15_000)
    send({type: 'session.close'})
  }

  function dispose() {
    if (state === 'active') send({type: 'session.close'})
    finish()
  }

  async function resume() {
    const source = remote
    if (!source) return
    let failed = false
    try {
      await audio.play()
    } catch {
      failed = true
    }
    if (source !== remote || failed === blocked) return
    blocked = failed
    onEvent({type: 'blocked', value: blocked})
  }

  function muteFailed() {
    clearTimeout(muteDeadline)
    pendingMute = undefined
    onEvent({type: 'notice', message: muted
      ? '本机已静音，语音服务尚未确认。'
      : '语音服务尚未确认恢复收音。若老师听不见，试试重新连接。'})
  }

  function mute(value) {
    if (state !== 'active' || muted === value) return
    muted = value
    microphone.getAudioTracks().forEach(track => { track.enabled = !muted && !playback })
    if (muted) speaking('user', false)
    clearTimeout(muteDeadline)
    pendingMute = 'mic_' + (++command)
    muteDeadline = setTimeout(muteFailed, 5_000)
    send({type: muted ? 'session.input_audio.mute' : 'session.input_audio.unmute', event_id: pendingMute})
  }

  function finishTask(id) {
    const task = tasks.get(id)
    if (!task) return
    tasks.delete(id)
    task.controller?.abort()
    if (!tasks.size) onEvent({type:'busy',value:false})
  }

  async function continueResponse(id, task) {
    const controller = new AbortController()
    task.controller = controller
    const {signal} = controller
    const outputs = task.items.map(() => unavailable)
    const timer = setTimeout(() => controller.abort(), 5_000)
    const stopped = new Promise(resolve => signal.addEventListener('abort', resolve, {once:true}))
    // The configured backend is sequential. Bound reads even for an unexpected batch.
    let offered=false
    const reads = task.items.slice(0,8).map(async (item, i) => {
      if(item.name==='guide_lesson' && guideLesson && task.items.length===1 &&
         (!item.status || item.status==='completed') && typeof item.arguments==='string' && item.arguments.length<=2048) {
        if (task.order<=guided || task.revision!==learnerRevision) {
          outputs[i]=JSON.stringify({status:'superseded'})
          return
        }
        try {
          const applied=guideLesson(JSON.parse(item.arguments))
          if (applied) {
            guided=task.order
            outputs[i]=JSON.stringify(applied)
          }
        } catch {}
      } else if(item.name==='revise_sheet' && reviseSheet && task.revision===learnerRevision &&
         task.items.length===1 && (!item.status || item.status==='completed') &&
         typeof item.arguments==='string' && item.arguments.length<=8192) {
        try {
          const applied=reviseSheet(JSON.parse(item.arguments))
          if(applied)outputs[i]=JSON.stringify(applied)
        } catch {}
      } else if(item.name==='offer_partner' && offerPartner && task.revision===learnerRevision &&
         task.items.length===1 && (!item.status || item.status==='completed') &&
         typeof item.arguments==='string' && item.arguments.length<=4096) {
        try {
          if (offerPartner(JSON.parse(item.arguments))) outputs[i]=JSON.stringify({offered:true,accepted:false})
        } catch {}
      } else if(item.name==='offer_recording' && offerRecording && task.revision===learnerRevision && !offered &&
         (!item.status || item.status==='completed') && typeof item.arguments==='string' && item.arguments.length<=2048) {
        try {
          const args=JSON.parse(item.arguments)
          if(Object.keys(args).length===4 && offerRecording(args)) {
            offered=true
            outputs[i]=JSON.stringify({offered:true,played:false,ready:'unknown'})
          }
        } catch {}
      } else outputs[i] = await recall(item, lookup, signal)
    })
    await Promise.race([Promise.all(reads), stopped])
    clearTimeout(timer)
    if (state !== 'active' || tasks.get(id) !== task) return
    for (const [i, item] of task.items.entries()) {
      if (state !== 'active') return
      send({type:'response.item.create',event_id:'result_'+(++command),
        item:{type:'function_call_output',call_id:item.call_id,output:outputs[i]}})
    }
    if (state === 'active') send({type:'response.create',event_id:'continue_'+(++command)})
    finishTask(id)
  }

  function delegated(envelope) {
    const start = envelope.type === 'session.delegation.created'
    const id = start ? envelope.delegation?.id : envelope.delegation_id
    if (!id || typeof id !== 'string') return
    const event = envelope.event
    const type = event?.type
    const task = tasks.get(id)
    const response = event?.response?.id ?? event?.response_id
    if (start || type === 'response.created') {
      if (start) {
        if (task || responses.has(envelope.delegation.response_id)) return
      } else {
        if (!response || typeof response !== 'string' || responses.has(response)) return
        responses.add(response)
      }
      task?.controller?.abort()
      tasks.set(id,{response,items:[],revision:task?.revision??learnerRevision,order:task?.order??++order})
      if (tasks.size === 1 && !task) onEvent({type:'busy',value:true})
      return
    }
    if (!task) return
    if (task.response && response && response !== task.response) return
    if (type === 'response.output_item.done') {
      const item = event.item
      if (!task.response || task.controller || item?.type !== 'function_call' ||
          typeof item.call_id !== 'string' || !item.call_id || item.call_id.length > 256 ||
          calls.has(item.call_id)) return
      calls.add(item.call_id)
      task.items.push(item)
    } else if (type === 'response.completed') {
      // Live lifecycle events have empty output arrays. Only completed items carry tool calls.
      if (!task.items.length) finishTask(id)
      else if (!task.controller && response === task.response) continueResponse(id, task)
    } else if (['response.failed','response.cancelled','response.incomplete','error'].includes(type)) {
      finishTask(id)
      if (type !== 'response.cancelled') onEvent({type:'notice', message:'这次深入分析没有完成，仍可继续交谈。'})
    }
  }

  function receive({data}) {
    if (state === 'ended') return
    let event
    try { event = JSON.parse(data) } catch { return }
    const type = event?.type
    if (type === 'session.closed') return finish(closeReason[event.reason], event)
    // A delegated response can finish after we requested session.close.
    if (type === 'response.event' && ['active','closing'].includes(state)) {
      const response = event.event?.response
      if (response?.id && Number.isSafeInteger(response.usage?.total_tokens) &&
          !billedResponses.has(response.id) && ['response.completed','response.incomplete','response.failed','response.cancelled'].includes(event.event.type)) {
        billedResponses.add(response.id)
        onEvent({type:'usage', tokens:response.usage.total_tokens})
      }
    }
    if (state === 'connecting') {
      if (type === 'session.started') {
        clearTimeout(deadline)
        for (const track of microphone.getAudioTracks()) track.enabled = !muted && !playback
        transition('active')
        levels()
      } else if (type === 'error') finish('语音服务无法启动，请检查模型设置。')
      return
    }
    if (state !== 'active') return
    if(type==='session.thinking.appended') {updates.delete(event.client_event_id);return}
    if(type==='error' && updates.has(event.error?.client_event_id)) {
      const observation=updates.get(event.error.client_event_id)
      updates.delete(event.error.client_event_id)
      if (!observation) onEvent({type:'notice',message:'这次材料没有同步给 Elena。'})
      return
    }
    switch (type) {
      case 'session.input_transcript.delta':
      case 'session.output_transcript.delta': {
        const {delta, start_ms, end_ms} = event
        if (typeof delta !== 'string') return
        const role = type === 'session.input_transcript.delta' ? 'user' : 'assistant'
        if(role==='user' && delta.trim())learnerRevision++
        onEvent({type: 'fragment', role, delta, start_ms, end_ms})
        break
      }
      case 'session.input_audio.muted':
      case 'session.input_audio.unmuted':
        if (pendingMute === event.client_event_id) {
          clearTimeout(muteDeadline)
          pendingMute = undefined
        }
        break
      case 'session.delegation.created':
      case 'response.event':
        delegated(event)
        break
      case 'error':
        if (pendingMute && event.error?.client_event_id === pendingMute) return muteFailed()
        onEvent({type: 'notice', message: event.error?.code === 'responses_validation_failed'
          ? '深入分析不可用，请检查教师模型设置。语音仍可继续。'
          : '语音服务未能完成这次请求，请再试一次。'})
    }
  }

  async function start() {
    if (state !== 'idle') return
    if (!globalThis.navigator?.mediaDevices?.getUserMedia || !globalThis.RTCPeerConnection) {
      return finish('当前浏览器无法使用语音。请通过本机地址或 HTTPS 打开，或改用文字。')
    }
    transition('requesting')
    try {
      if (signal.aborted) return
      const stream = await navigator.mediaDevices.getUserMedia({audio: true})
      if (signal.aborted) return stream.getTracks().forEach(track => track.stop())
      microphone = stream
      const tracks = stream.getAudioTracks()
      if (!tracks.length || tracks.some(track=>track.readyState==='ended')) return finish('麦克风已断开。')
      for (const track of tracks) track.enabled = false
      transition('connecting')
      if (signal.aborted) return
      deadline = setTimeout(() => finish(answered ? mediaFailed : '语音连接超时，请检查网络后重试。'), 35_000)
      peer = new RTCPeerConnection()
      peer.addEventListener('connectionstatechange', () => {
        // Media has already stopped on hangup. A transient ICE outage can
        // recover before the existing close deadline on the open data channel.
        if (state==='closing' && peer.connectionState==='disconnected' && channel?.readyState==='open') return
        if (['disconnected', 'failed', 'closed'].includes(peer.connectionState)) disconnected()
      })
      peer.addEventListener('track', ({track, streams}) => {
        if (state === 'ended' || state === 'closing' || track.kind !== 'audio') return track.stop()
        remote = streams?.[0] || new MediaStream([track])
        audio.srcObject = remote
        resume()
      })
      for (const track of tracks) {
        track.addEventListener('ended', () => {
          if (state === 'active' || state === 'connecting') {
            onEvent({type: 'notice', message: '麦克风已断开。'})
            end()
          }
        })
        peer.addTrack(track, microphone)
      }
      channel = peer.createDataChannel('oai-events')
      channel.addEventListener('message', receive)
      channel.addEventListener('close', disconnected)
      channel.addEventListener('error', disconnected)
      const offer = await peer.createOffer()
      if (signal.aborted) return
      await peer.setLocalDescription(offer)
      if (signal.aborted) return
      await gatherIce(peer, signal)
      if (signal.aborted) return
      const sdp = peer.localDescription?.sdp
      if (!sdp) return finish('浏览器无法创建语音连接。')
      const answer = await exchange(sdp, signal)
      if (signal.aborted) return
      answered = true
      onEvent({type:'media'})
      if (signal.aborted) return
      await peer.setRemoteDescription({type: 'answer', sdp: answer.sdp})
    } catch (error) {
      if (signal.aborted) return
      if (state === 'requesting') return finish(error?.name === 'NotAllowedError'
        ? '麦克风权限未开启。可在浏览器设置中允许，或改用文字。'
        : '麦克风不可用，请检查输入设备，或改用文字。')
      finish(answered ? mediaFailed : error?.safeMessage || '语音连接失败，请检查网络和模型设置后重试。')
    }
  }

  return {start, mute, end, dispose, resume, inform, observe,guard}
}
