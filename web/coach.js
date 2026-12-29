import {observedSpeech,teachingIdeas} from './desk.js'
import {voiceCue} from './evidence.js'

// A short-lived second opinion for the teacher. Never expose a student's
// archive, a hidden draft or a cue as a new utterance.
export function sampleTurn(row) {
  const turn=observedSpeech(row)
  if(row.voice && row.role==='user' && !row.gapBefore && !row.contextOnly) {
    const cue=voiceCue(row.cue)
    if(cue)turn.cue=cue
  }
  return turn
}

export function createCoach({api,current,allowed,recentSpeakers,focus,update,receipt,now=()=>performance.now()}) {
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
  function suggest(scene) {
    if(!allowed() || recentSpeakers().length || current().rolePlay)return
    const idea='可放弃的备课想法，尚未发生。'+scene.title+' · '+scene.situation
    if(teachingIdeas([idea])) {
      optional=[idea]
      update({ideas:optional})
    }
  }
  function ideas() {
    if(!allowed())return
    const {rolePlay,language,messages}=current(),speakers=recentSpeakers()
    if(!latest) {
      if(optional && !rolePlay && (!speakers.length || speakers.length===1 && messages.at(-1)?.role==='user'))return optional
      optional=undefined
      return
    }
    const offset=speakers.indexOf(latest.source)-speakers.length
    if(offset!==-1 && !(offset===-2 && messages.at(-1)?.role==='user'))return
    const origin=messages.filter(m=>m.role==='user').at(offset)
    if(!origin || origin.gapBefore || rolePlay!==latest.rolePlay || language!==latest.language ||
      JSON.stringify(sampleTurn(origin))!==latest.last)return
    return latest.options
  }
  function snapshot() {
    const {language,rolePlay,goal,scene,situation,messages}=current()
    const rows=messages.filter(m=>m.rolePlay===rolePlay && !m.contextOnly).slice(-10).map(sampleTurn)
    const last=rows.findLast(m=>m.role==='user'),source=recentSpeakers().at(-1)
    if(!source || !last || last.gapBefore)return
    const input={intent:'learn',memoryRevision:null,language,rolePlay,goal,scene,situation,focus:focus(),messages:rows}
    return {input,source,last:JSON.stringify(last),key:JSON.stringify(input)}
  }
  async function prepare() {
    if(!allowed() || count>=24)return
    const sample=snapshot()
    if(!sample || (previous?.source===sample.source && previous.key===sample.key))return
    request?.abort()
    const job=request=new AbortController()
    const {input,source,last}=previous=sample
    count++
    earliest=now()+6500
    try {
      const {ideas:rows,usage}=await api('coach',input,job.signal)
      if(job!==request || !allowed())return
      if(usage)receipt({title:'随堂备课',usage})
      const currentSample=snapshot()
      if(currentSample?.source!==source || currentSample.key!==sample.key)return
      const options=teachingIdeas(rows)
      if(!options)return
      optional=undefined
      const had=latest
      latest=options.length?{language:input.language,rolePlay:input.rolePlay,source,last,options}:undefined
      if(latest || had)update({ideas:ideas()||[]})
    } catch(err) {
      if(job===request && [401,403,429].includes(err.status))count=24
    } finally {if(job===request)request=undefined}
  }
  function consider(immediate=false) {
    if(!allowed())return stop()
    if(!recentSpeakers().length || count>=24)return
    clearTimeout(timer)
    // Coalesce streamed fragments. This budget never decides when to teach.
    timer=setTimeout(prepare,Math.max(immediate?0:650,earliest-now()))
  }
  return {consider,ideas,suggest,stop,reset}
}
