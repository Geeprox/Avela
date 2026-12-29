import {randomUUID} from 'node:crypto'
import {validWindow} from '../web/evidence.js'

const uuid=value=>typeof value==='string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const text=(value,max,optional=false)=>typeof value==='string' && value.length<=max &&
  (optional || !!value.trim()) && value.isWellFormed() && !value.includes('\0')
const methodsKey=value=>value.trim().normalize('NFKC').toLowerCase()
const transitions={proposed:{accept:'active'},active:{pause:'paused'},paused:{resume:'active'}}

function proposal(input,operation,fromVersion) {
  if (!input) return
  const {question,methods,check,burden}=input
  if (!text(question,200) || !text(check,240) || !text(burden,180) ||
      !Array.isArray(methods) || methods.length<2 || methods.length>8 ||
      !methods.every(method=>text(method,100)) || new Set(methods.map(methodsKey)).size!==methods.length) return
  return {id:randomUUID(),status:'proposed',createdAt:new Date().toISOString(),
    ...operation && {operation,fromVersion},
    question:question.trim(),methods:methods.map(x=>x.trim()),check:check.trim(),burden:burden.trim(),trials:[],checks:[]}
}

function classroom(fact,basis) {
  return fact?.basis===basis && uuid(fact.provenance.id) && !fact.provenance.origin &&
    (fact.provenance.source==='voice' || fact.provenance.source==='text')
}

function collect(study,rows,fresh) {
  if (!Array.isArray(rows)) return study
  const candidates=new Map()
  for (const row of rows) {
    const {method,sourceId,effort='',reflectionId}=row??{}
    if (!study.methods.includes(method) || !text(effort,160,true) || !classroom(fresh.get(sourceId),'observed')) continue
    if (candidates.has(sourceId)) {
      const other=candidates.get(sourceId)
      if (other?.method!==method) candidates.set(sourceId,null)
      continue
    }
    const trial={method,sourceId,effort:effort.trim()}
    if (validWindow(row.windowMs)) trial.windowMs=row.windowMs
    if (classroom(fresh.get(reflectionId),'self')) trial.reflectionId=reflectionId
    candidates.set(sourceId,trial)
  }
  return {...study,trials:[...study.trials,...[...candidates.values()].filter(Boolean)]}
}

function revise(study,id) {
  if (!study) return
  const trials=study.trials.filter(x=>x.sourceId!==id).map(row=>{
    if (row.reflectionId!==id) return row
    const {reflectionId,...rest}=row
    return {...rest,effort:''}
  })
  return {...study,trials,checks:study.checks.filter(x=>x.sourceId!==id)}
}

function review(study,input,reject) {
  const {id,sourceId,at,elapsedMs,place,partner,skill,help,note=''}=input??{}
  let {status,material,openingKey}=input??{}
  const {medium,exchange}=input??{}
  if((medium!==undefined || exchange!==undefined) && (!['text','voice','mixed'].includes(medium) ||
    !['direct','repaired','missed','unclear'].includes(exchange)))reject(400,'请重新打开这次交流。')
  if(status!=='invalid' && (exchange==='unclear' || exchange==='missed' && status!=='notYet'))status='unobserved'
  if (!uuid(id) || !uuid(sourceId) || !text(at,64) || !Number.isSafeInteger(elapsedMs) || elapsedMs<0 ||
      !text(place,80) || !text(partner,60) || !text(skill,100) || !text(note,200,true) ||
      !['independent','prompted','imitated','notYet','unobserved','invalid'].includes(status) ||
      !['none','prompted','imitated','transcript','interrupted'].includes(help) ||
      !['new','familiar','unsure','interference'].includes(material) ||
      typeof openingKey!=='string' || !/^[a-f0-9]{64}$/i.test(openingKey))
    reject(400,'请核对这次练习的情况。')
  const source=study.trials.find(x=>x.sourceId===sourceId)?.source
  if (!source || study.checks.some(check=>check.id===id)) reject(409,'这次练习已变化，请重新打开。')
  const gapMs=Date.parse(at)-Date.parse(source.provenance.at)
  if (!Number.isSafeInteger(gapMs) || gapMs<0) reject(400,'暂时无法确认这次练习的时间。')
  openingKey=openingKey.toLowerCase()
  if (material==='new' && study.checks.some(x=>x.openingKey===openingKey)) material='familiar'
  if (help==='interrupted' || help==='transcript' || material==='interference') status='invalid'
  else if (material!=='new' && ['independent','notYet'].includes(status)) status='unobserved'
  else if (help==='imitated' && ['independent','prompted'].includes(status)) status='imitated'
  else if (help==='prompted' && status==='independent') status='prompted'
  return {id,sourceId,at:new Date(at).toISOString(),gapMs,elapsedMs,place:place.trim(),partner:partner.trim(),
    skill:skill.trim(),status,help,material,openingKey,...medium && {medium,exchange},...note.trim() && {note:note.trim()}}
}

export function createStudies(db,history,reject) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studies (
      language TEXT PRIMARY KEY, version INTEGER NOT NULL, details TEXT NOT NULL
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS invalidate_stale_study AFTER UPDATE OF version ON plans
      BEGIN
        DELETE FROM studies WHERE language=NEW.language AND version<>NEW.version;
      END;
  `)
  const get=db.prepare('SELECT details FROM studies WHERE language=? AND version=?')
  const put=db.prepare('INSERT OR REPLACE INTO studies (language,version,details) VALUES (?,?,?)')
  const remove=db.prepare('DELETE FROM studies WHERE language=?')

  function read(language,version) {
    const row=get.get(language,version)
    if (!row) return
    const study=JSON.parse(row.details)
    for (const trial of study.trials) {
      trial.source=history.fact(language,trial.sourceId)
      if (!classroom(trial.source,'observed')) return
      if (trial.reflectionId) {
        trial.reflection=history.fact(language,trial.reflectionId)
        if (!classroom(trial.reflection,'self')) return
      }
    }
    return study
  }

  function save(language,version,study) {
    if (!study) return remove.run(language)
    const trials=study.trials.map(({method,sourceId,effort,reflectionId,windowMs})=>({method,sourceId,effort,reflectionId,
      ...validWindow(windowMs) && {windowMs}}))
    put.run(language,version,JSON.stringify({...study,trials}))
  }

  function learn(study,id,change,fresh) {
    if (!study) return id==null ? proposal(change?.proposal,change?.operation,change?.fromVersion) : undefined
    if (study.status!=='active' || id!==study.id) return study
    return collect(study,change?.trials,fresh)
  }

  function change(study,{id,action,check}) {
    if (!study || study.id!==id) reject(409,'练法比较已变化，请重新打开。')
    if (action==='discard') return
    if (action==='save' && study.status==='active')
      return {...study,checks:[...study.checks,review(study,check,reject)]}
    const next=transitions[study.status]
    if (typeof action!=='string' || !Object.hasOwn(next,action)) reject(409,'当前不能进行这项操作。')
    const updated={...study,status:next[action],id:randomUUID()}
    if (action==='accept') updated.startedAt=new Date().toISOString()
    return updated
  }

  return {read,save,learn,change,revise}
}
