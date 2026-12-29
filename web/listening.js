// Shared wire format. A voice in a classroom recording is independent of the tutor.
export const speakers=['alloy','ash','ballad','coral','echo','fable','nova','onyx','sage','shimmer','marin','cedar']
const validText=(s,n)=>typeof s==='string' && s.trim() && s.length<=n && s.isWellFormed() &&
  !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(s) && /[\p{L}\p{N}]/u.test(s)
function sound({voice,speed}) {
  return speakers.includes(voice) && Number.isFinite(speed) && speed>=0.7 && speed<=1.35
}
export function voiceNote(value) {
  if(!value || !sound(value) || !validText(value.line,240) || !validText(value.speaker,32)) return
  const emphasis=value.emphasis
  if(emphasis!==undefined && emphasis!=='' &&
    (!validText(emphasis,48) || !value.line.includes(emphasis.trim())))return
  return {line:value.line.trim(),speaker:value.speaker.trim(),voice:value.voice,speed:value.speed,
    ...emphasis && {emphasis:emphasis.trim()}}
}

// Only a bounded delivery receipt can survive a lesson. No script or identity.
export function playback(value) {
  if(!value || !sound(value) || !['ended','partial','unplayed','failed'].includes(value.state) ||
     !Number.isSafeInteger(value.plays) || value.plays<0 || value.plays>99 ||
     (value.state==='ended')!==(value.plays>0)) return
  return {voice:value.voice,speed:value.speed,state:value.state,plays:value.plays}
}

export function deliveredNote(value) {
  const note=voiceNote(value),receipt=playback(value)
  if(note && receipt) return {...note,...receipt}
}

// One speculative take and one offered take. Preparation never starts playback.
export function createListening({make,render,report,guard,player=audioPlayer}) {
  let current,reserve,cached,previous,revision=0
  const matches=(a,b)=>a?.voice===b.voice && a.line===b.line && a.emphasis===b.emphasis
  const same=(a,b)=>a && JSON.stringify(a.note)===JSON.stringify(b)
  function receipt(t) {
    const state=t.plays?'ended':t.started?'partial':t.failed?'failed':'unplayed'
    return {...t.note,state,plays:t.plays}
  }
  function update(t,notify=false) {
    if(!t || t!==current)return
    render({speaker:t.note.speaker,playing:t.playing,pending:!t.audio && !t.failed,failed:t.failed,played:t.plays>0})
    // File arrival and player repaints must not prompt another Live turn.
    if(notify) {
      const note=receipt(t)
      if(t.reported!==note.state) {
        t.reported=note.state
        report?.(note)
      }
    }
  }
  function release(t) {
    if(!t)return
    t.controller.abort()
    if(t.playing)guard?.(false)
    t.audio?.dispose()
  }
  function failed(t) {
    if(t.controller.signal.aborted)return
    if(matches(cached,t.note))cached=undefined
    t.failed=true
    if(t.playing)guard?.(false)
    t.playing=false
    update(t,true)
  }
  function prepare(note) {
    const t={note,controller:new AbortController(),plays:0,playing:false}
    const {signal}=t.controller
    const source=matches(cached,note)?Promise.resolve(cached):make(note,signal)
    void source.then(async({data})=>{
      if(signal.aborted)return
      const track=await player(data,t.note.speed,{
        playing(){if(current===t && t.playing)t.started=true},
        ended(){
          if(current!==t || !t.playing || !t.started)return
          guard?.(false)
          t.playing=false
          t.plays=Math.min(99,t.plays+1)
          update(t,true)
        },
        paused(){if(current===t && t.playing)pause()},
        error:()=>failed(t)
      })
      if(signal.aborted){track.dispose();return}
      t.audio=track
      track.setSpeed?.(t.note.speed)
      cached={line:note.line,voice:note.voice,emphasis:note.emphasis,data}
      update(t)
    }).catch(()=>failed(t))
    return t
  }
  function retune(t,note) {
    if(!t || t.failed || !matches(t.note,note))return false
    t.note=note
    t.audio?.setSpeed?.(note.speed)
    return true
  }
  function offer(value,fromLive=false) {
    const note=voiceNote(value)
    if(!note || current?.playing)return false
    // A second delegation must not cancel a take the learner has not answered yet.
    if(fromLive && current)return same(current,note) && !current.failed && !current.started
    if(same(current,note) && !current.failed)return true
    release(current)
    current=retune(reserve,note)?reserve:prepare(note)
    if(current!==reserve)release(reserve)
    reserve=undefined
    revision++
    update(current)
    return true
  }
  function direct(sound,at) {
    if(at!==revision || !sound || sound==='keep')return
    if(sound==='reveal') {
      if(reserve && !reserve.failed && !current)offer(reserve.note)
      return
    }
    const note=voiceNote(sound)
    if(sound!=='discard' && (!note || same(current,note) || same(reserve,note)))return
    if(!note || !retune(reserve,note)) {
      release(reserve)
      reserve=note?prepare(note):undefined
    }
    revision++
  }
  function pause() {
    if(!current?.playing)return
    current.playing=false
    current.audio.pause()
    guard?.(false)
    update(current)
  }
  async function toggle() {
    const t=current
    if(t?.playing)return pause()
    if(t?.failed)return offer(t.note)
    if(!t?.audio)return
    t.playing=true
    guard?.(true)
    update(t)
    try {await t.audio.play()} catch {
      if(current===t && t.playing)failed(t)
    }
  }
  function handoff(enabled) {
    if(!enabled)return clear()
    // Same encounter, same permissions. Don't throw away an in-flight draft.
    pause()
    revision++
  }
  function take() {
    const earlier=previous
    previous=undefined
    if(!current)return earlier
    const t=current
    current=undefined
    revision++
    release(t)
    render(null)
    return receipt(t)
  }
  function repoint() {
    previous=take()
    release(reserve)
    reserve=undefined
    revision++
  }
  function clear() {
    take()
    cached=undefined
    release(reserve)
    reserve=undefined
    revision++
  }
  return {offer,direct,take,pause,toggle,clear,repoint,handoff,version:()=>revision,
    facts:()=>({reserveSound:reserve?.failed?undefined:reserve?.note,offeredSound:current && receipt(current)})}
}

export function audible(buffer) {
  if(!(buffer.duration>=0.1 && buffer.duration<=30))return false
  const samples=buffer.getChannelData(0)
  return samples.some(n=>Math.abs(n)>0.003)
}

async function audioPlayer(data,speed,events) {
  const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  const decoder=new OfflineAudioContext(1,1,24000)
  if(!audible(await decoder.decodeAudioData(bytes.slice().buffer)))throw new Error('No audio')
  const url=URL.createObjectURL(new Blob([bytes],{type:'audio/mpeg'}))
  const el=new Audio()
  el.preload='auto'
  el.preservesPitch=true
  el.onplaying=events.playing
  el.onended=events.ended
  el.onpause=()=>{if(!el.ended)events.paused()}
  el.onerror=events.error
  el.defaultPlaybackRate=speed
  el.src=url
  el.playbackRate=speed
  return {play:()=>el.play(),pause:()=>el.pause(),
    setSpeed:value=>{el.defaultPlaybackRate=value;el.playbackRate=value},dispose(){
    el.onplaying=el.onended=el.onpause=el.onerror=null
    el.pause()
    el.removeAttribute('src')
    el.load()
    URL.revokeObjectURL(url)
  }}
}
