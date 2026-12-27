import {gatherIce} from './voice.js'
import {isVoice} from './live-voices.js'

// Each play owns its context, peer, timers and request. An interrupted sample
// must never mark another row as playing or enter the replay cache.
export function createAudition(api,change) {
  const cache=new Map()
  let current

  function stop(message='') {
    if (!current) return
    const previous=current
    current=null
    previous.abort()
    change(null,'idle',message)
  }

  function remember(key,buffer) {
    if (cache.size>=8) cache.delete(cache.keys().next().value)
    cache.set(key,buffer)
  }
  async function toggle(id,model,online) {
    const same=current?.id===id
    stop()
    if (same || !isVoice(id)) return
    const request=new AbortController()
    const {signal}=request
    current={id,abort:()=>request.abort()}
    const fail=err=>{
      if (!signal.aborted) stop(err?.safeMessage || '试听失败，请重试。')
    }
    change(id,'loading')
    let context,peer,channel,feed,silent,remote,meter,poll,limit
    signal.addEventListener('abort',()=>{
      clearTimeout(limit)
      clearInterval(poll)
      if (meter?.port) meter.port.close()
      if (channel?.readyState==='open') {
        try {channel.send(JSON.stringify({type:'session.close'}))} catch {}
      }
      if (remote) {
        remote.pause()
        remote.srcObject=null
      }
      silent?.stop()
      feed?.stream.getTracks().forEach(track=>track.stop())
      peer?.getReceivers().forEach(receiver=>receiver.track?.stop())
      peer?.close()
      context?.close().catch(()=>{})
    },{once:true})
    try {
      limit=setTimeout(fail,30000)
      context=new AudioContext()
      await context.resume()
      if (signal.aborted) return
      const key=model+'/'+id
      let sample=cache.get(key)
      // These two clips were rendered with the same Live model and fixed
      // bilingual line. A model override must audition its own output.
      if (!sample && model==='gpt-live-1.2' && (id==='bailin' || id==='tanyang')) {
        try {
          const response=await fetch(new URL('./voices/'+id+'.mp3',import.meta.url),{signal})
          if (response.ok) {
            sample=await context.decodeAudioData(await response.arrayBuffer())
            if (!signal.aborted) remember(key,sample)
          }
        } catch { /* A missing or unsupported clip can still be sampled live. */ }
        if (signal.aborted) return
      }
      if (sample) {
        const source=context.createBufferSource()
        source.buffer=sample
        source.connect(context.destination)
        source.onended=()=>{if(!signal.aborted) stop()}
        source.start()
        change(id,'playing')
        return
      }

      if (!online) return stop('请先连接 OpenAI。')
      // Negotiate the same transport as a lesson, with digital silence on
      // the outgoing track. No microphone or lesson session is involved.
      peer=new RTCPeerConnection()
      feed=context.createMediaStreamDestination()
      silent=context.createConstantSource()
      silent.offset.value=0
      silent.connect(feed)
      silent.start()
      peer.addTrack(feed.stream.getAudioTracks()[0],feed.stream)
      channel=peer.createDataChannel('oai-events')
      channel.onmessage=({data})=>{
        if (signal.aborted) return
        let event
        try {event=JSON.parse(data)} catch {return}
        const voice=event.session?.audio?.output?.voice
        if (event.type==='session.started' && voice && voice!==id) fail({safeMessage:'该音色暂不可用。'})
        if (event.type==='error' || event.type==='session.closed') fail()
      }
      channel.onerror=channel.onclose=fail
      peer.onconnectionstatechange=()=>{if(peer.connectionState==='failed') fail()}

      // Only decoded sound counts. A transcript or session.started can arrive on its own.
      const chunks=[]
      let heard=0,quiet=0
      function inspect(samples,cacheable) {
        if (signal.aborted) return
        const voiced=samples.some(x=>Math.abs(x)>.006)
        if (!heard && !voiced) return
        if (!heard) {
          change(id,'playing')
          clearTimeout(limit)
          limit=setTimeout(()=>{if (!signal.aborted) stop()},10000)
        }
        if (voiced) heard+=samples.length
        quiet=voiced?0:quiet+samples.length
        if (cacheable) chunks.push(samples)
        if (quiet<context.sampleRate*1.25) return
        if (heard<context.sampleRate*.24) return fail()
        if (cacheable) {
          const length=chunks.length*samples.length-quiet+Math.floor(context.sampleRate*.12)
          const buffer=context.createBuffer(1,length,context.sampleRate)
          for (let i=0;i*samples.length<length;i++) buffer.copyToChannel(chunks[i],0,i*samples.length)
          remember(key,buffer)
        }
        stop()
      }

      // Start the meter before the remote track arrives so replay includes
      // the first syllable. On insecure LAN pages only live playback is available.
      const worklet=context.audioWorklet?.addModule(new URL('./voice-meter.js',import.meta.url)).then(()=>true,()=>false)
      let capable=false
      peer.ontrack=({track})=>{
        if (signal.aborted || track.kind!=='audio' || remote) return
        try {
          const stream=new MediaStream([track])
          remote=new Audio()
          remote.muted=true
          remote.srcObject=stream
          remote.play().catch(()=>{})
          const input=context.createMediaStreamSource(stream)
          input.connect(context.destination)
          if (capable) {
            meter=new AudioWorkletNode(context,'voice-meter',{numberOfOutputs:0})
            meter.port.onmessage=e=>inspect(e.data,true)
          } else {
            meter=context.createAnalyser()
            meter.fftSize=2048
            const samples=new Float32Array(meter.fftSize)
            poll=setInterval(()=>{
              meter.getFloatTimeDomainData(samples)
              inspect(samples,false)
            },1000*samples.length/context.sampleRate)
          }
          input.connect(meter)
        } catch (err) {fail(err)}
      }
      const offer=await peer.createOffer()
      signal.throwIfAborted()
      await peer.setLocalDescription(offer)
      signal.throwIfAborted()
      await gatherIce(peer,signal)
      signal.throwIfAborted()
      const {sdp}=await api('audition',{voiceId:id,sdp:peer.localDescription.sdp},signal)
      capable=await worklet
      signal.throwIfAborted()
      await peer.setRemoteDescription({type:'answer',sdp})
    } catch(err) {fail(err)}
  }
  return {toggle,stop}
}
