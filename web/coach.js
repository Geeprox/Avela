import {observedSpeech,teachingIdeas} from './desk.js'
import {voiceCue} from './evidence.js'
import {playback} from './listening.js'
import {lessonLine} from './thread.js'

// A short-lived second opinion for the teacher. Never expose a student's
// archive, a hidden draft or a cue as a new utterance.
export function sampleTurns(messages,rolePlay) {
  const rows=[]
  let previous
  // A cue covers the whole spoken prompt, even across subtitle paragraphs.
  const omitted=messages.at(-11)
  let cutPrompt=omitted?.role==='assistant' && omitted.voice
  for(const row of messages.slice(-10)) {
    if(row.rolePlay!==rolePlay || row.contextOnly) {
      previous=undefined
      cutPrompt=true
      continue
    }
    const turn=observedSpeech(row)
    if(rolePlay)turn.rolePlay=rolePlay
    if(!previous && rows.length)turn.gapBefore=true
    if(turn.role==='user') {
      if(turn.gapBefore || !previous?.leftSpace || previous.voice || previous.gapBefore)delete turn.afterSpace
      if(turn.afterHint && row.openedHint && lessonLine(row.openedHint,120))turn.openedHint=row.openedHint.trim()
      const recording=playback(row.recording)
      if(recording)turn.recording=recording
      if(turn.voice && !turn.gapBefore && previous?.role==='assistant' && previous.voice && !cutPrompt) {
        const cue=voiceCue(row.cue)
        if(cue)turn.cue=cue
      }
    }
    cutPrompt=turn.role==='assistant' && turn.voice && (cutPrompt || turn.gapBefore)
    rows.push(turn)
    previous=turn
  }
  return rows
}

export function createCoach({api,current,allowed,recentSpeakers,focus,update,receipt,speaking,now=()=>performance.now()}) {
  let timer,request,latest,optional,previous,earliest=0,count=0
  function stop() {
    clearTimeout(timer)
    request?.abort()
    request=latest=optional=previous=undefined
  }
  function reset() {
    stop()
    count=earliest=0
  }
  function suggest(scene,notes,{version,valid=()=>true}={}) {
    if(!allowed() || !valid() || recentSpeakers().length)return
    const {rolePlay,language}=current()
    if(scene && rolePlay)return
    const ideas=teachingIdeas(notes)?.slice()||[]
    if(scene && !ideas.length)ideas.push('可放弃的备课想法，尚未发生。'+scene.title+' · '+scene.situation)
    if(!ideas.length || !teachingIdeas(ideas))return
    stop()
    optional={ideas,valid,rolePlay,language,version,focus:focus()}
    update({ideas})
  }
  function ideas() {
    if(!allowed())return
    const {rolePlay,language,messages}=current(),speakers=recentSpeakers()
    const last=messages.at(-1)
    const replying=last?.role==='user' && last.rolePlay===rolePlay && !last.gapBefore && !last.leftSpace && !last.contextOnly
    if(optional) {
      if(optional.valid() && optional.rolePlay===rolePlay && optional.language===language && optional.focus===focus() &&
          (!speakers.length || speakers.length===1 && replying))return optional.ideas
      optional=undefined
    }
    if(!latest)return
    if(rolePlay!==latest.rolePlay || language!==latest.language || focus()!==latest.focus)return
    if(latest.source) {
      if(speakers.at(-1)!==latest.source && !(replying && speakers.at(-2)===latest.source))return
    } else if(messages.length!==latest.length+(replying?1:0))return
    const rows=sampleTurns(messages.slice(0,latest.length),rolePlay)
    if(JSON.stringify(rows)===latest.rows)return latest.options
  }
  function facts() {
    const options=ideas()
    return {ideas:options,...options && options===optional?.ideas && {preparationVersion:optional.version}}
  }
  function snapshot() {
    const {language,rolePlay,goal,scene,situation,messages}=current()
    const rows=sampleTurns(messages,rolePlay)
    const last=rows.findLast(m=>m.role==='user')
    const source=last && recentSpeakers().at(-1)
    if(last ? !source || last.gapBefore : !rows.length || rows.some(m=>m.gapBefore))return
    const input={intent:'learn',memoryRevision:null,language,rolePlay,goal,scene,situation,focus:focus(),messages:rows}
    return {input,source,length:messages.length,key:JSON.stringify(input)}
  }
  async function prepare() {
    if(!allowed() || count>=24)return
    if(speaking?.())return consider()
    const sample=snapshot()
    if(!sample || (!sample.source && optional && ideas()) ||
      (previous?.key===sample.key && previous.source===sample.source))return
    request?.abort()
    const job=request=new AbortController()
    const {input,source,length}=previous=sample
    count++
    earliest=now()+6500
    try {
      const {ideas:rows,usage}=await api('coach',input,job.signal)
      if(job!==request || !allowed())return
      if(usage)receipt({title:'随堂备课',usage})
      const currentSample=snapshot()
      if(currentSample?.key!==sample.key || currentSample.source!==source)return
      const options=teachingIdeas(rows)
      if(!options)return
      optional=undefined
      const had=latest
      latest=options.length?{language:input.language,rolePlay:input.rolePlay,focus:input.focus,
        source,length,rows:JSON.stringify(input.messages),options}:undefined
      if(latest || had)update({ideas:ideas()||[]})
    } catch(err) {
      if(job===request && [401,403,429].includes(err.status))count=24
    } finally {if(job===request)request=undefined}
  }
  function consider(immediate=false) {
    if(!allowed())return stop()
    if(count>=24)return
    clearTimeout(timer)
    // Coalesce streamed fragments. This budget never decides when to teach.
    timer=setTimeout(prepare,Math.max(immediate?0:650,earliest-now()))
  }
  return {consider,ideas,facts,suggest,stop,reset}
}
