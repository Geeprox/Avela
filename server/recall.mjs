import {mkdirSync, statSync} from 'node:fs'
import {dirname} from 'node:path'
import {createMemory, emptyPlan} from './memory.mjs'
import {guidance} from './planning.mjs'
import {cueLabels} from './history.mjs'

// A classroom can run without a writable library. Only an explicit save creates it.
export function library(file) {
  let store
  function open(create) {
    if (store) return store
    if (file !== ':memory:') {
      if (!create && !statSync(file,{throwIfNoEntry:false})) return null
      if (create) mkdirSync(dirname(file),{recursive:true,mode:0o700})
    }
    store = createMemory(file)
    return store
  }
  function read() {
    return open(false)?.snapshot() ?? {revision:0,items:[]}
  }
  function current(revision) {
    const state = read()
    if (state.revision !== revision) {
      throw Object.assign(new Error('教师记忆已更新。请核对最新内容后重试。'), {status:409})
    }
    return state
  }
  return {
    read, current,
    timePreference:language=>open(false)?.timePreference(language),
    lesson(language,input) {return lessonRecord(this,language,input)},
    commit:body => open(true).commit(body),
    plan:language => open(false)?.plan(language) ?? emptyPlan(language),
    history:(language,options) => open(false)?.history(language,options) ?? {version:0,items:[]},
    reviseEvidence:body => open(true).reviseEvidence(body),
    changeStudy:body => open(true).changeStudy(body),
    writePlan:body => open(true).writePlan(body),
    forgetPlan:body => open(true).forgetPlan(body),
    close:() => store?.close()
  }
}

const segmenter = new Intl.Segmenter('zh', {granularity:'word'})
function words(text) {
  return new Set([...segmenter.segment(text.toLocaleLowerCase())].filter(s=>s.isWordLike).map(s=>s.segment))
}

function applicable(items,language,intent) {
  if (typeof language !== 'string') return []
  return items.flatMap(({excludedLanguages,...item})=>{
    if (item.language===language.trim()) return [item]
    if (item.scope!=='all') return []
    if (item.kind!=='strategy') return [item]
    if (intent==='free' || excludedLanguages?.includes(language.trim())) return []
    const {language:from,kind,scope,text,updatedAt}=item
    return [{language:from,kind,scope,text,updatedAt}]
  })
}

export function recall(items, {language = '英语',goal,messages,intent}) {
  const pool = applicable(items,language,intent)
  if (pool.length <= 1) return pool
  const message = Array.isArray(messages) && messages.findLast(m=>m?.role === 'user')?.text
  const query = words([goal,message].filter(v=>typeof v === 'string').join(' ').slice(-1500))
  const ranked = pool.map(item=>{
    let matches = 0
    if (query.size) {
      for (const token of words(item.text+' '+item.next)) if (query.has(token)) matches++
    }
    return {item,matches}
  })
  // Preserve a recent correction even if the query echoes the discarded explanation.
  const correction = pool.find(item=>item.kind === 'correction')
  ranked.sort((a,b)=>b.matches-a.matches)
  const shared=ranked.find(({item})=>item.kind==='strategy' && item.language!==language.trim())?.item
  return [...new Set([correction,shared,pool[0],...ranked.map(x=>x.item)].filter(Boolean))]
}

export function lessonRecord(memories,language,{messages,goal,query,intent}) {
  const record=memories.plan(language)
  if (intent==='free') return {language:record.language,version:record.version}
  const last=Array.isArray(messages) && messages.findLast(m=>m?.role==='user')?.text
  const terms=[query,last,goal,record.plan?.destination,record.plan?.focus,record.brief].filter(x=>typeof x==='string').join(' ').slice(0,1500)
  const selection=memories.history(record.language,{query:terms,limit:24})
  if (selection.version!==record.version) throw Object.assign(new Error('计划已变化，请重新打开。'),{status:409})
  const suggested=selection.related || selection.candidate
  const current=new Set(record.plan?.profile?.map(item=>item.provenance?.id))
  const result={...record,...selection.sequence && {sequence:selection.sequence},history:selection.items.filter(item=>!current.has(item.provenance.id))}
  const preference=intent==='learn' && memories.timePreference?.(record.language)
  if(preference)result.timePreference=preference
  const alreadyLinked=suggested?.candidate && record.connections?.some(x=>
    x.after.provenance.id===suggested.after.provenance.id && !x.candidate)
  if (suggested && !alreadyLinked) {
    const rest=(record.connections||[]).filter(x=>x.after.provenance.id!==suggested.after.provenance.id)
    result.connections=[suggested,...rest.slice(0,3)]
  }
  return result
}

// Only the authenticated caller chooses the archive. Query text can rank
// permitted records, never select a person, language or additional fields.
export function learningClues(query, record, items) {
  const {language}=record
  const memories=applicable(items,language,'learn')
    .map(({kind,text,support,source,language,updatedAt,next})=>
      ({kind,text,support,source,language,updatedAt,next}))
  const advice=guidance(record)
  const findings=[...(advice?.profile||[]),...(advice?.history||[])]
  const terms=words(query.toLowerCase())
  const labels=cueLabels(query)
  const ranked=[]
  for (const clue of [...(advice?.connections||[]),...memories,...findings]) {
    const parts=clue.before?[clue.before,clue.after]:[clue]
    const content=parts.flatMap(x=>[x.text,x.next,x.skill,x.finding,x.evidence,x.probe,x.help,x.context,labels(x)]).filter(Boolean).join(' ').toLowerCase()
    let matches=0
    for (const token of words(content)) if (terms.has(token)) matches++
    if (matches) ranked.push({clue,matches})
  }
  ranked.sort((a,b)=>b.matches-a.matches)
  const correction=ranked.find(x=>x.clue.kind==='correction'||x.clue.provenance?.origin==='correction')?.clue
  const clues=[]
  const result={language,clues}
  const continuity=advice?.continuity
  if (continuity && ranked.some(({clue})=>clue.before && !clue.candidate && continuity.visits.some(x=>
    x.at===clue.after.provenance.at && x.skill===clue.after.skill))) result.continuity=continuity
  for (const clue of new Set([correction,...ranked.map(x=>x.clue)].filter(Boolean))) {
    if (Buffer.byteLength(JSON.stringify({...result,clues:[...clues,clue]}))<=6000) clues.push(clue)
  }
  return result
}
