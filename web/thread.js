import {deliveredNote} from './listening.js'
import {evidenceMessages,switchLanguage,printedWords,flagReading,normalize} from './evidence.js'

const encoder=new TextEncoder()
const gapCost=encoder.encode(',"gapBefore":true').length
const hasWords=/[\p{L}\p{N}]/u

export function lessonLine(value,limit=160) {
  return typeof value==='string' && value.length<=limit && value.isWellFormed() &&
    !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value) && (value==='' || hasWords.test(value))
}

// Only a preference for keeping original turns together under compression.
// Never put a synthetic exchange across a gap, a change of role or a missing turn.
export function* exchanges(messages) {
  function adjacent(i) {
    const before=messages[i-1],after=messages[i]
    return before && after && !after.gapBefore && !before.contextOnly && !after.contextOnly &&
      before.role!==after.role && before.rolePlay===after.rolePlay
  }
  const chosen=[],conditions=[]
  for (let i=messages.length-1;i>0;i--) {
    const m=messages[i],before=messages[i-1]
    if (m.afterSpace && before.leftSpace && m.role==='user' && before.role==='user' &&
        !m.contextOnly && !before.contextOnly && !m.gapBefore && before.rolePlay===m.rolePlay) {
      // Keep a thought and its continuation together without inventing a teacher turn.
      const extra=adjacent(i+1)?[i+1]:[]
      const lead=adjacent(i-1)?[i-2]:[]
      const group=[...lead,i-1,i,...extra]
      const target=before.keepExchange || m.keepExchange || messages[i+1]?.keepExchange ? chosen : conditions
      if (group.length>2) target.push(group)
      target.push([i-1,i])
      continue
    }
    if (m.keepExchange && m.role==='user' && !m.contextOnly) {
      // The learner may switch media before Elena answers.
      chosen.push(i)
      continue
    }
    if (!adjacent(i)) continue
    const presented=m.role==='user' && (m.afterHint || m.hintAvailable || m.cue?.audio==='blocked' || m.cue?.overlap)
    if (m.role==='assistant' && m.keepExchange) chosen.push(i)
    else if (presented || before.overlapAfter) conditions.push(i)
  }
  for (const i of [...chosen,...conditions]) {
    if (Array.isArray(i)) {yield i;continue}
    if (!adjacent(i)) {yield [i];continue}
    // A reply to the teacher's intervention can contradict the original guess.
    const pair=[i-1,i]
    const lead=messages[i].role==='assistant' && adjacent(i-1)
    if (adjacent(i+1)) {
      if (lead) yield [i-2,...pair,i+1]
      yield [...pair,i+1]
    }
    if (lead) yield [i-2,...pair]
    yield pair
  }
}

// Keep original entries and chronology. Byte accounting includes the JSON array.
export function sampleMessages(messages,{maxItems=128,maxBytes=Infinity,maxChars=Infinity,markGaps=false}={}) {
  if (!messages.length || maxItems<1) return []
  let totalBytes=1, totalChars=0
  const sizes=messages.map(m=>{
    const bytes=Number.isFinite(maxBytes) ? encoder.encode(JSON.stringify(m)).length+1 : 0
    const chars=m.text?.length ?? 0
    totalBytes+=bytes
    totalChars+=chars
    return {bytes,chars}
  })
  if (messages.length<=maxItems && totalBytes<=maxBytes && totalChars<=maxChars) return messages
  const selected=new Set()
  let bytes=maxBytes-1, chars=maxChars
  function include(...indices) {
    const missing=indices.filter(i=>messages[i] && !selected.has(i))
    if (selected.size+missing.length>maxItems) return
    let size=0,length=0
    for(const i of missing) {
      size+=sizes[i].bytes+(markGaps && i && !messages[i].gapBefore ? gapCost : 0)
      length+=sizes[i].chars
    }
    if (size>bytes || length>chars) return
    bytes-=size
    chars-=length
    for(const i of missing) selected.add(i)
    return missing.length>0
  }
  function exchange(index) {
    if (messages[index]?.role==='user' && messages[index-1]?.role==='assistant') index--
    include(index)
    if (messages[index]?.role==='assistant' && messages[index+1]?.role==='user') include(index+1)
  }

  const last=messages.length-1
  const firstUser=messages.findIndex(m=>m.role==='user')
  include(last)
  include(firstUser)
  exchange(last)
  exchange(firstUser)
  exchange(0)
  if (firstUser>=0) exchange(firstUser+1)
  for (let i=last;i>=0;i--) {
    const {role,text,content}=messages[i]
    const value=text ?? content
    if (role==='user' && typeof value==='string' && switchLanguage(value)) include(i)
  }

  // In long calls, an opening goal can span many interrupted subtitles.
  // Use half the space for the recent exchange, then split the rest
  // between the continuous opening and samples from the middle.
  function untilHalfSpent() {
    const reserve={items:(maxItems-selected.size)/2,bytes:bytes/2,chars:chars/2}
    return ()=>maxItems-selected.size>reserve.items && bytes>=reserve.bytes && chars>=reserve.chars
  }
  let start=0, end=messages.length
  const tail=untilHalfSpent()
  while (end && tail()) exchange(--end)
  // Prefer intact exchanges to arbitrary middle samples. Share the remaining
  // space with the opening, which can span several interrupted captions.
  const roomForExchange=untilHalfSpent()
  for(const group of exchanges(messages)) {
    if (!roomForExchange()) break
    include(...group)
  }
  const opening=untilHalfSpent()
  while (start<end && opening()) exchange(start++)
  // Widest gaps first, keeping a demonstration next to the learner's reply.
  const gaps=[[start,end]]
  for (const [left,right] of gaps) {
    if (selected.size>=maxItems || bytes<=0 || chars<=0) break
    if (left>=right) continue
    const middle=Math.floor((left+right)/2)
    exchange(middle)
    gaps.push([left,middle],[middle+1,right])
  }
  const result=[]
  for (const index of [...selected].sort((a,b)=>a-b)) {
    const message=messages[index]
    const gap=markGaps && index>0 && !selected.has(index-1) && !message.gapBefore
    if (gap) {
      const {cue,afterSpace,...rest}=message
      result.push({...rest,gapBefore:true})
    } else result.push(message)
  }
  return result
}

export function sampleWithGaps(messages,options) {
  return sampleMessages(messages,{...options,markGaps:true})
}

const textPriority=['available','unknown','hidden']
const audioPriority=['blocked','signal','unknown']

class PromptPresentation {
  text
  audio='unknown'

  observe({text,audio}) {
    this.text=textPriority.find(value=>value===text || value===this.text)
    this.audio=audioPriority.find(value=>value===audio || value===this.audio)
  }
}

// Voice fragments are timeline intervals, not evidence of completed turns.
export class Thread {
  entries = []
  receipts = []
  fragments = []
  boundary = 0

  start = 0
  spokenLanguage = ''
  #offer
  #working
  #unconfirmed = new WeakSet()
  #spokenHint
  #space=false
  #leftSpace=new WeakSet()
  #pendingHelp
  #helped=new WeakMap()
  #windows=new WeakMap()
  #recordings=new WeakMap()
  #kept=new WeakSet()
  #shownHints = new WeakMap()
  #printed = new Map()
  #exposed = new WeakMap()
  expose(material) {
    if(!material) return
    for(const term of printedWords(material)) {
      if(!this.#printed.has(term)) this.#printed.set(term,this.#printed.size+1)
    }
  }
  #plays = 0
  rolePlay
  #limits = restrictions([])
  #turns = new WeakMap()
  #owners = new WeakMap()
  #presentation = new WeakMap()
  #cues = new WeakMap()
  #overlapAfter = new WeakSet()

  limits() {
    // A cancelled send can return the text to the draft. Keep its veto.
    const latest=restrictions(this.entries.slice(this.start))
    for (const key of Object.keys(latest)) this.#limits[key] ||= latest[key]
    return {...this.#limits}
  }

  beginAudio(language) {
    if (this.#space) this.dismissOffer()
    this.spokenLanguage = language
    this.fragments = []
    this.boundary = this.entries.length
  }

  finishAudio(confirmed) {
    if(!this.fragments)return
    if(!confirmed)for(const entry of this.entries.slice(this.boundary)) {
      if(entry.voice)this.#unconfirmed.add(entry)
    }
    this.fragments=null
  }

  spokenReply() {
    if (!this.fragments?.length || this.entries.at(-1)?.role!=='user') return
    let lead=''
    const parts=[]
    for (let i=this.entries.length-1;i>=this.boundary;i--) {
      const item=this.entries[i]
      if (!item.voice || item.rolePlay!==this.rolePlay || item.language!==this.spokenLanguage) break
      if (item.role==='assistant') {
        lead=item.text.trim()
        break
      }
      if (item.text.trim()) parts.push(item.text.trim())
    }
    if (parts.length) return {lead,reply:parts.reverse().join('\n')}
  }

  interruptedReply() {
    const reply=this.entries.at(-2),latest=this.entries.at(-1)
    if (this.fragments?.length && this.entries.length>=this.boundary+2 &&
        latest.voice && latest.role==='assistant' && latest.rolePlay===this.rolePlay &&
        reply.rolePlay===this.rolePlay && this.#overlapAfter.has(reply)) return reply.text.trim()
  }

  // Only the conditions attached to this exact spoken reply. No text or audio.
  listeningContext(entry) {
    if(!entry?.voice || entry.role!=='user')return {}
    const cue=this.#cues.get(entry)
    return {...cue && {cue:{...cue}},...this.#overlapAfter.has(entry) && {overlapAfter:true}}
  }
  present(observation) {
    const item=this.fragments?.at(-1)
    const latest=this.entries.at(-1)
    if (item?.role!=='assistant' || !latest?.voice || latest.role!=='assistant' ||
        !hasWords.test(latest.text)) return
    const seen=this.#presentation.get(item) || new PromptPresentation()
    seen.observe(observation)
    this.#presentation.set(item,seen)
  }

  #cueBefore(index,prompt) {
    const reply=this.fragments[index]
    if (!reply.timed || reply.late || prompt?.role!=='assistant' || !prompt.voice ||
        !hasWords.test(prompt.text) || prompt.rolePlay!==reply.rolePlay || prompt.language!==this.spokenLanguage) return
    const cue=new PromptPresentation()
    let observed=false,overlap=false
    for (let i=index-1;i>=0;i--) {
      const piece=this.fragments[i]
      if (piece.role!=='assistant' || piece.rolePlay!==reply.rolePlay) break
      if (!piece.timed || piece.late) return
      if (piece.end>reply.start && piece.start<reply.end) overlap=true
      const seen=this.#presentation.get(piece)
      if (seen) {
        observed=true
        cue.observe(seen)
      }
      if (!seen?.text && hasWords.test(piece.delta)) cue.observe({text:'unknown'})
    }
    if (observed) return {...cue,...overlap && {overlap:true}}
  }

  get offersListening() {
    return this.#offer==='listenFirst'
  }

  get hintOffer() {
    if (this.#offer?.hint) return this.#offer
  }

  // One replaceable, in-memory teaching intention. Never a transcript entry.
  // Point at a real fragment so a late caption can move it without copying it.
  direction(language) {
    if (this.#working?.language===language) return this.#working.direction
  }

  clearGuidance() {
    this.#working=undefined
    this.#spokenHint=undefined
    this.#space=false
    this.#pendingHelp=undefined
  }

  get spokenHint() { return this.#spokenHint }
  get hasSpace() { return this.#space }

  offerVisible(offer) {
    if (!offer || offer.open || this.#pendingHelp?.hint) return
    const language=offer===this.spokenHint ? offer.language :
      offer===this.hintOffer ? this.entries.at(-1)?.language : undefined
    // Record only the availability of the control, never the unopened words.
    if (language) this.#pendingHelp={language}
  }

  guideLive(change,allowHint) {
    const {direction,keep,hint}=change??{}
    const limits=this.limits()
    if (!this.spokenLanguage || !this.fragments || limits.privateSession || limits.noAssessment ||
        !lessonLine(direction) || !lessonLine(hint,64) || typeof keep!=='boolean' ||
        Object.keys(change).length!==3) return
    const piece=this.fragments.findLast(piece=>piece.role==='user' && hasWords.test(piece.delta))
    const entry=piece ? this.#owners.get(piece) : this.entries.slice(this.start).findLast(item=>item.role==='user' && hasWords.test(item.text))
    if (keep && (!entry || piece?.late || entry.language!==this.spokenLanguage || entry.rolePlay!==this.rolePlay)) return
    this.#working={language:this.spokenLanguage,direction:direction.trim(),...keep && (piece?{piece}:{entry})}
    this.#spokenHint=allowHint && hint ? {hint:hint.trim(),language:this.spokenLanguage} : undefined
    return {updated:true,kept:keep,offered:!!this.#spokenHint}
  }

  openSpokenHint(offer) {
    if (!offer || offer!==this.#spokenHint || offer.open) return
    offer.open=true
    this.#pendingHelp=offer
    const term=normalize(offer.hint)
    if(!this.#printed.has(term))this.#printed.set(term,this.#printed.size+1)
    return offer.hint
  }

  revealHint() {
    if (this.#offer?.hint) this.#shownHints.set(this.entries.at(-1),this.#offer.hint)
  }

  dismissOffer() {
    if (!this.#pendingHelp?.hint) this.#pendingHelp=undefined
    this.#offer=undefined
    this.#spokenHint=undefined
    this.#space=false
  }

  setRolePlay(active) {
    this.dismissOffer()
    this.clearGuidance()
    this.rolePlay=active ? ++this.#plays : undefined
  }

  get startingRolePlay() {
    return !!this.rolePlay && (this.entries.length===this.start || this.entries.at(-1)?.rolePlay!==this.rolePlay)
  }

  heard(value) {
    const note=deliveredNote(value)
    const entry=this.entries.at(-1)
    if(note && entry?.role==='user')this.#recordings.set(entry,note)
  }

  drafted(ms) {
    const entry=this.entries.at(-1)
    if (entry?.role==='user' && !entry.voice && Number.isSafeInteger(ms) && ms>0)
      this.#windows.set(entry,ms)
  }

  write(role,text,language,offer) {
    this.#space=false
    this.#offer=role==='assistant' ? offer : undefined
    this.#spokenHint=undefined
    this.entries.push({role,text,language,...this.rolePlay && {rolePlay:this.rolePlay}})
    if (role==='user' && this.#pendingHelp) {
      if (language===this.#pendingHelp.language) this.#helped.set(this.entries.at(-1),this.#pendingHelp)
      this.#pendingHelp=undefined
    }
    if(role==='user') this.#exposed.set(this.entries.at(-1),this.#printed.size)
  }

  restoreDraft() {
    const entry=this.entries.at(-1)
    if (entry?.role!=='user' || entry.voice) return
    if (this.entries.length>this.start && this.#helped.has(entry)) this.#pendingHelp=this.#helped.get(entry)
    this.entries.pop()
    this.start=Math.min(this.start,this.entries.length)
  }

  reply({text,offer,keepExchange,guidance,space},language) {
    const previous=this.entries.length>this.start && this.entries.at(-1)
    const answering=previous?.role==='user' && previous.language===language && previous.rolePlay===this.rolePlay
    const opening=!previous || this.startingRolePlay
    // No invented teacher turn. The learner may continue, change topic or leave.
    if (space && text===undefined) {
      if (!answering || !lessonLine(space.hint,64)) return
      this.#leftSpace.add(previous)
      this.#space=true
      this.#spokenHint=space.hint ? {hint:space.hint.trim(),language} : undefined
    } else {
      if (typeof text!=='string' || !text.trim()) return
      this.write('assistant',text,language,offer)
    }
    if (guidance && lessonLine(guidance.direction) && typeof guidance.keep==='boolean' &&
        (answering || opening && !guidance.keep))
      this.#working={language,direction:guidance.direction.trim(),entry:guidance.keep?previous:undefined}
    if (keepExchange===true && answering) this.#kept.add(this.entries.at(-1))
  }

  // Earlier utterances remain visible but cannot re-enter subsequent requests.
  separate({keepLimits=false}={}) {
    this.#limits=keepLimits ? this.limits() : restrictions([])
    this.start = this.entries.length
    this.fragments = null
    this.setRolePlay(false)
    this.#shownHints = new WeakMap()
    this.#leftSpace = new WeakSet()
    this.#windows = new WeakMap()
    this.#helped = new WeakMap()
    this.#recordings = new WeakMap()
    this.#kept = new WeakSet()
    this.#printed.clear()
    this.#exposed=new WeakMap()
    this.#turns = new WeakMap()
    this.#cues = new WeakMap()
  }

  fragment({role, delta, start_ms, end_ms},recording) {
    if (this.fragments===null) return
    let update
    this.#offer=undefined
    const previous = this.fragments.at(-1)?.end ?? 0
    const start = Number.isFinite(start_ms) ? start_ms : previous
    const end = Number.isFinite(end_ms) ? end_ms : start
    const late = start < (this.fragments.at(-1)?.start ?? 0)
    const timed=Number.isFinite(start_ms) && start_ms>=0 && Number.isFinite(end_ms) && end_ms>start_ms
    this.fragments.push({role,delta,start,end,timed,late,separate:!!recording,rolePlay:this.rolePlay,exposed:this.#printed.size})
    if (role==='user' && !late && hasWords.test(delta)) {
      this.#spokenHint=undefined
      if (this.#pendingHelp) {
        // A hint can be opened mid-utterance. It cannot apply to earlier words.
        const part=this.fragments.at(-1)
        if (this.spokenLanguage===this.#pendingHelp.language) {
          if (this.#pendingHelp.hint) part.separate=true
          this.#helped.set(part,this.#pendingHelp)
        }
        this.#pendingHelp=undefined
      }
    }
    if (late) {
      this.fragments.sort((a,b) => a.start - b.start)
      this.entries.length = this.boundary
    }
    const redrawn = late && new Map()
    for (let i=late?0:this.fragments.length-1;i<this.fragments.length;i++) {
      const item=this.fragments[i]
      const last = this.entries.at(-1)
      // A pause of 1.5 s starts a new subtitle paragraph for readability only.
      if (!item.separate && this.entries.length > this.boundary && last.role === item.role && last.rolePlay===item.rolePlay && item.start - last.end < 1500) {
        const cue=!late && item.role==='user' && item.timed && this.#cues.get(last)
        if (cue && !hasWords.test(last.text) && hasWords.test(item.delta)) update={replyCue:{...cue}}
        last.text += item.delta
        last.end = item.end
      } else {
        this.entries.push({role:item.role, text:item.delta, start:item.start, end:item.end, voice:true, language:this.spokenLanguage,
          ...item.rolePlay && {rolePlay:item.rolePlay}})
        if (item.role==='assistant' && item.timed && !item.late && last?.role==='user' &&
            last.rolePlay===item.rolePlay && hasWords.test(item.delta) && hasWords.test(last.text)) {
          // Only intersect actual fragments. A gap inside a subtitle is not speech.
          for (let j=i-1;j>=0 && this.#owners.get(this.fragments[j])===last;j--) {
            const piece=this.fragments[j]
            if (piece.timed && !piece.late && piece.end>item.start && piece.start<item.end && hasWords.test(piece.delta)) {
              this.#overlapAfter.add(last)
              if (!late) update={overlapAfter:true}
              break
            }
          }
        }
        if (item.role==='user' && i>0 && this.fragments[i-1].role==='assistant') {
          const cue=this.#cueBefore(i,last)
          if (cue) {
            this.#cues.set(this.entries.at(-1),cue)
            if (!late && hasWords.test(item.delta)) update={replyCue:{...cue}}
          }
        }
      }
      if (item.role==='user') {
        const entry=this.entries.at(-1)
        // A transcript span is neither speech rate nor time spent practising.
        if (item.timed && !item.late && !late && (entry!==last || this.#windows.has(entry)))
          this.#windows.set(entry,Math.round(entry.end-entry.start))
        else this.#windows.delete(entry)
        // Don't attach a newly available control to words already on screen.
        const help=this.#helped.get(item)
        if (help && entry!==last) {
          this.#helped.set(entry,help)
          if (!late && !help.hint) update={...update,hintAvailable:true}
        }
        this.#exposed.set(entry,Math.min(item.exposed,this.#exposed.get(entry)??Infinity))
        this.#carryTurn(item,entry,redrawn)
      }
    }
    if(!late && role==='user' && recording)this.heard(recording)
    // A late fragment can redraw earlier turns, but must not replay their cues.
    return update
  }

  #carryTurn(item,entry,redrawn) {
    const owner=this.#owners.get(item)
    this.#owners.set(item,entry)
    if (!owner || !this.#turns.has(owner)) return
    const other=redrawn.get(owner)
    if (other && other!==entry) {
      this.#turns.set(other,null)
      this.#turns.set(entry,null)
      return
    }
    redrawn.set(owner,entry)
    const id=this.#turns.get(owner)
    const current=this.#turns.get(entry)
    this.#turns.set(entry,current===undefined || current===id ? id : null)
  }

  #withHints(entries,language) {
    let openedHint
    return entries.map((entry,i)=>{
      const previous=entries[i-1]
      const follows=previous && previous.language===entry.language && previous.rolePlay===entry.rolePlay
      const continued=follows && previous.voice && entry.voice && openedHint
      openedHint=entry.role==='user' && (!language || language===entry.language) &&
        (this.#helped.get(entry)?.hint || follows && this.#shownHints.get(previous) || continued)
      if (openedHint) return {...entry,afterHint:true,openedHint}
      const shownHint=this.#shownHints.get(entry)
      if (shownHint && (!language || language===entry.language)) return {...entry,shownHint}
      return entry
    })
  }

  context({reflection = false, language, identify = false, intent, memoryRevision, studyId} = {}) {
    let start=this.start
    if (reflection) {
      start=this.entries.length
      while (start>this.start && this.entries[start-1].language===language) start--
    }
    // Check language switches and repeats before omitting or splitting anything.
    const eligible=this.entries.slice(start).filter(entry=>entry.text.trim())
    const limits=this.limits()
    const eligibleLesson=(intent==='learn' || reflection && identify) && intent!=='free' &&
      memoryRevision!==null && !limits.privateSession && !limits.noAssessment
    const shown=eligibleLesson ? this.#withHints(eligible,language).map((part,i)=>{
      const recording=this.#recordings.get(eligible[i])
      return recording ? {...part,recording} : part
    }) : eligible
    const marked=reflection || intent==='learn' ? evidenceMessages({language,messages:shown}) : shown
    if(eligibleLesson && this.#printed.size) {
      const local=marked.map((part,i)=>({...part,exposed:this.#exposed.get(eligible[i])}))
      flagReading(local,this.#printed)
      for (const [i,row] of local.entries()) if(row.possibleRepeat) marked[i]={...marked[i],possibleRepeat:true}
    }
    const messages=[]
    const anchor=this.#working?.entry || this.#owners.get(this.#working?.piece)
    let gap=false
    for (const [index,{role,voice,allowed,possibleRepeat,afterHint,shownHint}] of marked.entries()) {
      const entry=eligible[index]
      // Derive vetoes and exposure first, then omit the incomplete call.
      if(reflection && this.#unconfirmed.has(entry)) {gap=true;continue}
      const text=shownHint ? entry.text+'\n已展开的提示「'+shownHint+'」' : entry.text
      const contextOnly=allowed?.length===0 || text.length>12000 || this.#turns.get(entry)===null
      for (let i=0;i<text.length;) {
        let end=Math.min(i+12000,text.length)
        if (/[\uD800-\uDBFF]/.test(text[end-1]) && end<text.length) end--
        const message={role,text:text.slice(i,end)}
        if(gap && message.text.trim()) {message.gapBefore=true;gap=false}
        if (reflection || intent || voice) message.voice=!!voice
        if (entry.rolePlay) message.rolePlay=entry.rolePlay
        if (reflection) {
          if (contextOnly) message.contextOnly=true
          if (role==='user' && identify && eligibleLesson && !message.contextOnly) {
            if (!this.#turns.has(entry)) this.#turns.set(entry,crypto.randomUUID())
            message.turnId=this.#turns.get(entry)
            const span=this.#windows.get(entry)
            if (studyId && !limits.stopComparison && span>0 && entry.language===language) message.windowMs=span
          }
        }
        const cue=this.#cues.get(entry)
        if (role==='user' && eligibleLesson && language===entry.language && !contextOnly) {
          const prev=eligible[index-1]
          if (this.#leftSpace.has(entry)) message.leftSpace=true
          if (this.#leftSpace.has(prev) && prev.language===entry.language && prev.rolePlay===entry.rolePlay &&
              messages.at(-1)?.leftSpace) message.afterSpace=true
          if (!afterHint && this.#helped.has(entry)) message.hintAvailable=true
        }
        if (!reflection && eligibleLesson && entry.language===language && !contextOnly) {
          const answered=eligible[index-1]===anchor && anchor && entry.role==='assistant' && entry.rolePlay===anchor.rolePlay
          const waiting=entry===anchor && eligible[index+1]?.role!=='assistant'
          if (this.#kept.has(entry) || answered || waiting) message.keepExchange=true
        }
        if (eligibleLesson && intent==='learn' && language===entry.language && !contextOnly &&
            this.#overlapAfter.has(entry)) message.overlapAfter=true
        if (cue && intent==='learn' && eligibleLesson && index>0 && language===entry.language &&
            !contextOnly && hasWords.test(text)) message.cue={...cue}
        if (eligibleLesson && intent==='learn' && entry.language===language && !contextOnly && shown[index].recording)
          message.recording=shown[index].recording
        if (possibleRepeat) message.possibleRepeat=true
        if (afterHint && !contextOnly) {
          message.afterHint=true
          if (lessonLine(shown[index].openedHint,120)) message.openedHint=shown[index].openedHint
        }
        if (message.text.trim()) messages.push(message)
        i=end
      }
    }
    return sampleWithGaps(messages,{maxChars:48000})
  }
}

const excludeRecord=new RegExp(
  '(?:别|不要|不用|不想|请勿|不)(?:再|给我|帮我)?'+
  '(?:把|将)?(?:刚才|今天)?(?:的)?(?:这|那)?(?:个|段|句话|次|件|些)?(?:话|事|内容|对话|聊天|信息)?'+
  '(?:记住|记录|记下|记入|记进|记在|保存|留档|存档|归档|'+
  '(?:写|存|放|加|计)(?:进|到|入|在)(?:我(?:的)?)?(?:学习|个人|长期|教师)?(?:档案|记录|记忆|笔记|画像)|'+
  '(?:参考|使用|用)(?:以前|历史|之前的记录))'
)
// Privacy can only narrow during a conversation. Natural-language requests
// supplement the explicit controls, never grant permission or pick a lesson.
export function restrictions(messages) {
  const lines=Array.isArray(messages) ? messages.filter(m=>m?.role==='user' && typeof m.text==='string')
    .map(m=>m.text.normalize('NFKC')) : []
  // A single spoken request can span subtitle lines, including a teacher interjection.
  const text=(lines.join(' ')+'\n'+lines.join('')).replace(/[ \t]+/g,' ')
  const compact=lines.join('').replace(/[\s,、。.!?]/g,'')
  const privateSession=excludeRecord.test(compact)
    || /(?:别记|不要记|(?:这次|本次|今天)不记)(?!得)|(?:記録|保存|記憶)しないで|(?:記録|履歴|メモ)に(?:は)?残さないで|覚えないで/.test(compact)
    || /\b(?:do not|don['’]t|never) (?:save|record|log|store|write (?:this|it|that) down|use (?:my |the )?(?:history|previous (?:lessons|sessions|records|conversations)))\b/i.test(text)
    || /\boff[ -]the[ -]record\b|\b(?:keep|leave) (?:this|it|that) out of (?:my |the )?(?:learning )?(?:profile|record|notes)\b/i.test(text)
    || /(?<!\b(?:i|we|they) )\b(?:do not|don['’]t|never) remember\b/i.test(text)
  const noAssessment=/(?:别|不要|不用|请勿|不)(?:再|给我|对我)?(?:评估|测评|做评估|打分|评价我|分析我|改课)|(?:評価|採点)しないで/.test(compact)
    || /\b(?:do not|don['’]t) (?:assess|evaluate|grade|score|rate) (?:me|my )\b/i.test(text)
  const stopComparison=/(?:结束|停止|不做|不想|取消|退出|别再)(?:这次|这个|做|参加)?(?:实验|试验|比较|对照)|(?:実験|比較)をやめ/.test(compact)
    || /\bstop (?:the )?(?:comparison|experiment|comparing)\b/i.test(text)
  return {privateSession,noAssessment,stopComparison}
}
