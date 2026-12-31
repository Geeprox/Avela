import {playback} from './listening.js'

// Eligibility only narrows what can be stored. Teaching still sees every selected turn.
const languages = {
  en:['英语','英文','english'], ja:['日语','日文','日本語','japanese'],
  fr:['法语','法文','french','français'], es:['西班牙语','西语','spanish','español'],
  zh:['中文','汉语','普通话','chinese','mandarin'], ko:['韩语','韩文','한국어','korean'],
  de:['德语','德文','german','deutsch'], it:['意大利语','意语','italian','italiano'],
  pt:['葡萄牙语','葡语','portuguese'], ru:['俄语','russian'], ar:['阿拉伯语','arabic']
}
const aliases = new Map(Object.entries(languages).flatMap(([code,names])=>names.map(n=>[n,code])))
const latin=/\p{Script=Latin}/u
// Han characters alone also occur in a Chinese explanation during a Japanese lesson.
const scripts={en:latin,fr:latin,es:latin,de:latin,it:latin,pt:latin,
  ja:/[\p{Script=Hiragana}\p{Script=Katakana}]/u,zh:/\p{Script=Han}/u,
  ko:/\p{Script=Hangul}/u,ru:/\p{Script=Cyrillic}/u,ar:/\p{Script=Arabic}/u}
const names=[...aliases.keys()].join('|')
const change=new RegExp(
  '(?:切换|换|改)(?:回|成|到|用|为)?\\s*(?:练习?|学|说)?\\s*('+names+')|'+
  "\\b(?:switch(?: back)? to|change to|(?:let[’']s|can we) (?:speak|practice))\\s+("+names+")\\b",'i')

export function switchLanguage(text) {
  const phrase=text.normalize('NFKC').toLowerCase()
  const match=change.exec(phrase)
  if (!match || /(?:不想|不要|不用|别|不|don['’]t|do not)\s*$/.test(phrase.slice(0,match.index))) return
  return aliases.get(match[1] || match[2])
}

const claim=new RegExp(
  '(?:我的?|本人)\\s*(?:'+names+')\\s*(?:水平|基础|程度|是|能|会)|'+
  '(?:我|本人)(?:已经|可以|大概|基本上?)?(?:会|能|擅长|懂)(?:用|说|讲)?\\s*(?:'+names+')|'+
  '\\bmy (?:'+names+') (?:is|level|skills)|'+
  "\\bi (?:can(?:not|[’']t)?|speak|know|am able to|am fluent in)\\b[^.?!\\n]{0,100}\\b(?:"+names+")\\b",'i')
export const normalize=text=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const words=new Intl.Segmenter('und',{granularity:'word'})
export function containsPhrase(text,phrase) {
  if(!phrase || !text.includes(phrase))return false
  const segments=words.segment(text)
  for(const {index} of segments) {
    const end=index+phrase.length
    if(text.startsWith(phrase,index) && (end===text.length || segments.containing(end)?.index===end))return true
  }
  return false
}

const minInferredSentenceWords=3
const sentenceBreak=/([。!?؟:\r\n]+|(?<!\.)\.(?!\.)|(?<=\p{Script=Han}),(?=\s*\p{Script=Latin})|(?<=\p{Script=Latin}),(?=\s*\p{Script=Han}))/u

export function exampleUtterances(text) {
  const line=text.normalize('NFKC')
  const samples=[line]
  for (const [,quoted] of line.matchAll(/[“「『"«]([^”」』"»]+)[”」』"»]/gu)) samples.push(quoted)
  const withoutApostrophes=line.replace(/(?<=\p{L})['’](?=\p{L})/gu,'')
  for (const [,quoted] of withoutApostrophes.matchAll(/['‘]([^’']+)[’']/gu)) samples.push(quoted)
  const clauses=line.split(sentenceBreak)
  for (let i=0;i<clauses.length;i+=2) {
    const sentence=clauses[i]
    if (!sentence || sentence===line || /\.{2,}\s*$/u.test(sentence)) continue
    if (clauses[i-1]?.includes(':')) {
      samples.push(sentence)
      continue
    }
    let count=0
    for (const word of words.segment(sentence)) {
      if (word.isWordLike && ++count===minInferredSentenceWords) {
        samples.push(sentence)
        break
      }
    }
  }
  return samples
}

export function* utterances(messages) {
  for (let i=0;i<messages.length;) {
    const {role,voice,language}=messages[i]
    let end=i+1
    while (voice && end<messages.length) {
      const next=messages[end]
      if (!next.voice || next.role!==role || next.gapBefore || next.language!==language) break
      end++
    }
    const parts=messages.slice(i,end)
    const texts=parts.map(p=>p.text)
    if (role==='assistant' && parts[0].shownHint) texts.push(parts[0].shownHint)
    if (parts.length>1) texts.push(texts.join(' '))
    yield {role,parts,texts}
    i=end
  }
}

// Exact reuse is uncertain evidence, including one spoken phrase split across
// captions. The timeline of visible words stays local to the open lesson.
export function printedWords(material) {
  return [material.title,material.kicker,...material.rows.flatMap(r=>[r.section||'',r.label,r.detail,r.aside])]
    .map(normalize).filter(Boolean)
}
export function flagReading(messages,printed) {
  for(const {role,parts,texts} of utterances(messages)) {
    if(role!=='user') continue
    const matches=(part,text)=>printed.get(normalize(text))<=part.exposed
    const together=parts.length>1 && matches(parts[0],texts.at(-1))
    for(const part of parts) if(together || matches(part,part.text)) part.possibleRepeat=true
  }
}

export function markRepeats(messages) {
  const examples=new Set(),result=[]
  for (const {role,parts,texts} of utterances(messages)) {
    if (role==='assistant') {
      for (const text of texts) for (const sample of exampleUtterances(text)) {
        const key=normalize(sample)
        if (key) examples.add(key)
      }
    }
    let together=false
    for (const part of parts) {
      // A cue opened between two captions cannot explain the earlier words.
      if (role==='user') {
        if (part.recording?.line && ['ended','partial'].includes(part.recording.state))
          examples.add(normalize(part.recording.line))
        if (part.afterHint && typeof part.openedHint==='string') examples.add(normalize(part.openedHint))
        if (part===parts[0] && parts.length>1) together=examples.has(normalize(texts.at(-1)))
      }
      const matched=together || role==='user' && examples.has(normalize(part.text))
      result.push(matched ? {...part,possibleRepeat:true} : part)
    }
  }
  return result
}

export function revisitBasis(plan) {
  const id=plan?.revisit?.sourceId
  if (typeof id!=='string' || !id.trim()) return
  const matches=plan.profile?.filter(item=>item.provenance?.id===id)
  if (matches?.length===1 && ['self','observed'].includes(matches[0].basis)) return matches[0]
}

export function voiceCue(value) {
  if (!['available','hidden','unknown'].includes(value?.text) ||
      !['signal','blocked','unknown'].includes(value?.audio) ||
      value.overlap!==undefined && value.overlap!==true) return
  return {text:value.text,audio:value.audio,...value.overlap && {overlap:true}}
}

// Match the maximum lesson clock span. An interrupted or missing sample is unknown.
export const validWindow=ms=>Number.isSafeInteger(ms) && ms>0 && ms<86400000

// Count opportunities, never score or rank a method. A repeat check is another
// observation on the same practice, not a second independent training sample.
export function checkOutcome(row) {
  if (row.material!=='new' || ['invalid','unobserved'].includes(row.status) ||
      !['none','prompted','imitated'].includes(row.help)) return
  if (row.status==='notYet') return 'notYet'
  if (row.status==='independent' && row.help==='none') return 'independent'
  if (['prompted','imitated'].includes(row.status)) return 'assisted'
}

export function checkCounts(checks) {
  const counts={independent:0,assisted:0,notYet:0,excluded:0}
  for (const check of checks) counts[checkOutcome(check) || 'excluded']++
  return counts
}

// The unit here is one original practice, even when it has several later
// checks. Preserve every check in the journal. A clock gap proves no retention.
export function practiceReturns(method,trials) {
  const first={assisted:0,independent:0,notYet:0}
  let unchecked=0,changed=0,earliest
  const own=trials.filter(row=>row.method===method)
  for(const trial of own) {
    const at=Date.parse(trial.at)
    const rows=trial.checks.filter(row=>checkOutcome(row) && ['voice','text','mixed'].includes(row.medium) &&
      (['direct','repaired'].includes(row.exchange) || row.exchange==='missed' && row.status==='notYet') &&
      row.gapMs>0 && Date.parse(row.at)-at===row.gapMs).sort((a,b)=>a.gapMs-b.gapMs)
    if(!rows.length){unchecked++;continue}
    const outcome=checkOutcome(rows[0])
    if(rows.some(r=>r.gapMs===rows[0].gapMs && checkOutcome(r)!==outcome)) unchecked++
    else first[outcome]++
    if(rows.some(r=>r.gapMs>rows[0].gapMs && checkOutcome(r)!==outcome)) changed++
    const independent=rows.find(r=>checkOutcome(r)==='independent')
    if(independent && (!earliest || Date.parse(independent.at)<Date.parse(earliest))) earliest=independent.at
  }
  const result={method,first,unchecked,changed}
  if(earliest) {
    const totals={at:earliest,otherPractices:0,unknown:0}
    for(const trial of trials) {
      if(!(Date.parse(trial.at)<Date.parse(earliest))) continue
      if(trial.method!==method){totals.otherPractices++;continue}
      if(!validWindow(trial.windowMs) || !['voice','text'].includes(trial.medium)){totals.unknown++;continue}
      const field=trial.medium+'Ms'
      totals[field]=(totals[field]??0)+trial.windowMs
    }
    result.beforeIndependent=totals
  }
  return result
}

// These are conditions of a specific answer, not diagnoses. Missing is unknown.
export function responseConditions(message) {
  const recording=playback(message?.recording)
  const transcriptOnly=recording && (message.voice===true || message.source==='voice')
  return {...recording && {recording},...transcriptOnly && {transcriptOnly:true},...message?.afterHint===true && {afterHint:true},
    ...message?.hintAvailable===true && !message.afterHint && {hintAvailable:true},
    ...message?.afterSpace===true && !message.gapBefore && {afterSpace:true},
    ...message?.possibleRepeat===true && {possibleRepeat:true},
    ...message?.gapBefore===true && {gapBefore:true}}
}

export function observedConditions(item) {
  const p=item.provenance
  return item.basis==='observed' && !p?.origin && ['text','voice'].includes(p?.source)
    ? responseConditions(p) : {}
}

export function observedCue(item) {
  const p=item.provenance
  if (item.basis==='observed' && p?.source==='voice' && !p.origin) return voiceCue(p.cue)
}

export function observedOverlapAfter(item) {
  const p=item.provenance
  return item.basis==='observed' && p?.source==='voice' && !p.origin && p.overlapAfter===true
}

export function evidenceMessages({language='英语',messages}) {
  const label=language.trim().toLowerCase()
  const target=aliases.get(label) ?? label
  const script=Object.hasOwn(scripts,target) ? scripts[target] : /\p{L}/u
  let current=target, lastSpeech=''
  return markRepeats(messages).map(message=>{
    const {text}=message
    if (message.gapBefore || !message.voice) lastSpeech=''
    if (message.role!=='user') return message
    // A transcription boundary or an interjection can split one spoken request.
    const changeTo=switchLanguage(text) || (lastSpeech && switchLanguage(lastSpeech+' '+text))
    lastSpeech=message.voice && !changeTo ? text : ''
    if (changeTo) current=changeTo
    const allowed=[]
    if (!message.contextOnly && current===target && !changeTo) {
      const matches=script.test(text)
      // Chinese can be used to explain a goal or correct the teacher in any class.
      if (!message.rolePlay && (matches || (/\p{Script=Han}/u.test(text) && !scripts.ja.test(text)))) allowed.push('self')
      if (matches && !claim.test(text)) allowed.push('observed')
    }
    return {...message,allowed}
  })
}
