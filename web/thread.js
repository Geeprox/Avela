import {evidenceMessages,markRepeats,switchLanguage} from './evidence.js'

const encoder=new TextEncoder()
const gapCost=encoder.encode(',"gapBefore":true').length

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
  function include(index) {
    if (!messages[index] || selected.has(index) || selected.size>=maxItems) return
    const cost=sizes[index]
    const size=cost.bytes+(markGaps && index && !messages[index].gapBefore ? gapCost : 0)
    if (size>bytes || cost.chars>chars) return
    bytes-=size
    chars-=cost.chars
    selected.add(index)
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
    result.push(gap ? {...message,gapBefore:true} : message)
  }
  return result
}

export function sampleWithGaps(messages,options) {
  return sampleMessages(messages,{...options,markGaps:true})
}

// Voice fragments are timeline intervals, not evidence of completed turns.
export class Thread {
  entries = []
  receipts = []
  fragments = []
  boundary = 0

  start = 0
  spokenLanguage = ''
  #plays = 0
  rolePlay
  #limits = restrictions([])
  #turns = new WeakMap()
  #owners = new WeakMap()

  limits() {
    // A cancelled send can return the text to the draft. Keep its veto.
    const latest=restrictions(this.entries.slice(this.start))
    for (const key of Object.keys(latest)) this.#limits[key] ||= latest[key]
    return {...this.#limits}
  }

  beginAudio(language) {
    this.spokenLanguage = language
    this.fragments = []
    this.boundary = this.entries.length
  }

  setRolePlay(active) {
    this.rolePlay=active ? ++this.#plays : undefined
  }

  get startingRolePlay() {
    return !!this.rolePlay && (this.entries.length===this.start || this.entries.at(-1)?.rolePlay!==this.rolePlay)
  }

  write(role,text,language) {
    this.entries.push({role,text,language,...this.rolePlay && {rolePlay:this.rolePlay}})
  }

  // Earlier utterances remain visible but cannot re-enter subsequent requests.
  separate({keepLimits=false}={}) {
    this.#limits=keepLimits ? this.limits() : restrictions([])
    this.start = this.entries.length
    this.fragments = null
    this.setRolePlay(false)
    this.#turns = new WeakMap()
  }

  fragment({role, delta, start_ms, end_ms}) {
    if (this.fragments===null) return
    const previous = this.fragments.at(-1)?.end ?? 0
    const start = Number.isFinite(start_ms) ? start_ms : previous
    const end = Number.isFinite(end_ms) ? end_ms : start
    this.fragments.push({role, delta, start, end})
    const late = start < (this.fragments.at(-2)?.start ?? 0)
    if (late) {
      this.fragments.sort((a,b) => a.start - b.start)
      this.entries.length = this.boundary
    }
    const redrawn = late && new Map()
    for (const item of late ? this.fragments : [this.fragments.at(-1)]) {
      const last = this.entries.at(-1)
      // A pause of 1.5 s starts a new subtitle paragraph for readability only.
      if (this.entries.length > this.boundary && last.role === item.role && item.start - last.end < 1500) {
        last.text += item.delta
        last.end = item.end
      } else {
        this.entries.push({role:item.role, text:item.delta, start:item.start, end:item.end, voice:true, language:this.spokenLanguage,
          ...this.rolePlay && {rolePlay:this.rolePlay}})
      }
      if (item.role==='user') this.#carryTurn(item,this.entries.at(-1),redrawn)
    }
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

  context({reflection = false, language, identify = false, intent} = {}) {
    let start=this.start
    if (reflection) {
      start=this.entries.length
      while (start>this.start && this.entries[start-1].language===language) start--
    }
    // Check language switches and repeats before omitting or splitting anything.
    const eligible=this.entries.slice(start).filter(entry=>entry.text.trim())
    const marked=reflection ? evidenceMessages({language,messages:eligible}) :
      intent==='learn' ? markRepeats(eligible) : eligible
    const limits=reflection && identify && this.limits()
    const canIdentify=limits && !limits.privateSession && !limits.noAssessment
    const messages=[]
    for (const [index,{role,text,voice,allowed,possibleRepeat}] of marked.entries()) {
      const entry=eligible[index]
      for (let i=0;i<text.length;) {
        let end=Math.min(i+12000,text.length)
        if (/[\uD800-\uDBFF]/.test(text[end-1]) && end<text.length) end--
        const message={role,text:text.slice(i,end)}
        if (reflection || intent || voice) message.voice=!!voice
        if (entry.rolePlay) message.rolePlay=entry.rolePlay
        if (reflection) {
          if (allowed?.length===0 || text.length>12000 || this.#turns.get(entry)===null) message.contextOnly=true
          if (role==='user' && canIdentify && !message.contextOnly) {
            if (!this.#turns.has(entry)) this.#turns.set(entry,crypto.randomUUID())
            message.turnId=this.#turns.get(entry)
          }
        }
        if (possibleRepeat) message.possibleRepeat=true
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
