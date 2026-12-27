import {isVoice} from './live-voices.js'

// Keep the compressed clips. Decoding all 48 as PCM costs far more memory.
export function createAudition(change) {
  const clips=new Map()
  let queue=[],pending=0,current

  function clip(id,priority) {
    if (!clips.has(id)) {
      const url=new URL('./voices/'+id+'.mp3?v=28',import.meta.url)
      const bytes=fetch(url,{priority,signal:AbortSignal.timeout(12000)}).then(response=>{
        if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/mpeg')) throw Error()
        return response.arrayBuffer()
      }).catch(error=>{
        clips.delete(id)
        throw error
      })
      clips.set(id,bytes)
    }
    return clips.get(id)
  }

  function fill() {
    while (pending<4 && queue.length) {
      const id=queue.shift()
      if (!isVoice(id) || clips.has(id)) continue
      pending++
      clip(id,'low').catch(()=>{}).finally(()=>{pending--;fill()})
    }
  }

  function stop(message='') {
    if (!current) return
    const previous=current
    current=null
    previous.source?.stop()
    previous.context?.close().catch(()=>{})
    change(null,'idle',message)
  }

  async function toggle(id) {
    const same=current?.id===id
    stop()
    if (same || !isVoice(id)) return
    const play=current={id}
    change(id,'loading')
    try {
      // Resume inside the click, including on mobile. Old requests may finish
      // after the listener has switched rows, searched or left settings.
      const context=play.context=new AudioContext()
      const [bytes]=await Promise.all([clip(id,'high'),context.resume()])
      if (current!==play) return
      const buffer=await context.decodeAudioData(bytes.slice(0))
      if (current!==play) return
      const source=context.createBufferSource()
      source.buffer=buffer
      source.connect(context.destination)
      source.onended=()=>{if (current===play) stop()}
      // Skip the captured pre-roll, leaving the soft onset of the first word.
      const onset=buffer.getChannelData(0).findIndex(x=>Math.abs(x)>.003)
      source.start(0,Math.max(0,onset/buffer.sampleRate-.035))
      play.source=source
      change(id,'playing')
    } catch {
      if (current!==play) return
      clips.delete(id)
      stop('样音没能播放，请重试。')
    }
  }

  return {
    toggle,
    prepare(ids) {queue=[...ids];fill()},
    close() {queue=[];stop()}
  }
}
