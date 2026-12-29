import {randomUUID,createHash} from 'node:crypto'

function stale() {
  throw Object.assign(new Error('练习或授权已变化，请重新打开。'),{status:409})
}

function invalid() {
  throw Object.assign(new Error('本次练习的资料不全。'),{status:400})
}

export function scopeLesson(record,body) {
  if (!record) return
  const {study,...ordinary}=record
  if (body.comparison!==true || body.intent!=='learn' || !Number.isSafeInteger(body.memoryRevision)) return ordinary
  if (!study && body.studyId===undefined) return ordinary
  if (!study || study.status!=='active' || study.id!==body.studyId) stale()
  return record
}

function openingKey(task) {
  for(const [name,max] of Object.entries({opening:400,hint:160,partner:60,skill:100,place:80})) {
    const s=task?.[name]
    if (typeof s!=='string' || !s.trim() || s.length>max) invalid()
  }
  const text=task.opening.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{White_Space}]/gu,'')
  if (!text) invalid()
  return createHash('sha256').update(text).digest('hex')
}

function observe(result,shown,support) {
  if (support==='noOpportunity') return {status:'unobserved',help:shown?'prompted':'none'}
  if (['transcript','interrupted'].includes(support)) return {status:'invalid',help:support}
  let {status}=result
  if (!['independent','prompted','imitated','notYet','unobserved','invalid'].includes(status)) invalid()
  const help=support==='imitated'||status==='imitated' ? 'imitated' :
    shown || support==='prompted'||status==='prompted' ? 'prompted' : 'none'
  if (help==='imitated' && ['independent','prompted'].includes(status)) status='imitated'
  if (help==='prompted' && status==='independent') status='prompted'
  return {status,help}
}

export function createChecks() {
  const pending=new Map()
  const seen=new Map()
  const ttl=30*60*1000
  function keep(map,key,value) {
    const timer=setTimeout(()=>map.delete(key),ttl).unref()
    if (map.size>=512) forget(map,map.keys().next().value)
    map.set(key,{...value,timer})
    return key
  }
  function forget(map,key) {
    clearTimeout(map.get(key)?.timer)
    map.delete(key)
  }
  function scope(user,record,body) {
    const {id,session}=user
    const {study}=scopeLesson(record,body)||{}
    if (!id || !session || !study || body.language!==record.language || body.version!==record.version) stale()
    return {id,session,language:record.language,version:record.version,revision:body.memoryRevision,studyId:study.id}
  }
  function lookup(user,record,body,key) {
    const current=scope(user,record,body)
    const item=pending.get(key)
    if (!item || Object.keys(current).some(k=>current[k]!==item[k])) stale()
    return item
  }
  function exercise(user,record,body) {
    const item=lookup(user,record,body,body.challenge)
    if (!item.task || body.sourceId!==item.sourceId) stale()
    return item
  }
  function open(user,record,body) {
    const owner=scope(user,record,body)
    const {sourceId,phase,challenge,support,elapsedMs}=body
    const trial=record.study.trials.find(t=>t.sourceId===sourceId)
    if (!trial) stale()
    if (phase==='scene') {
      const {skill,context,finding}=trial.source
      return {target:{skill,context,finding},finish({task,usage}) {
        const key=openingKey(task)
        const seenKey=JSON.stringify([owner.id,owner.language,key])
        if (seen.has(seenKey) || record.study.checks.some(x=>x.openingKey===key))
          throw Object.assign(new Error('这句已经见过了。换个话题再试。'),{status:422})
        keep(seen,seenKey,{})
        const {hint,...shown}=task
        const challenge=keep(pending,randomUUID(),{...owner,sourceId,task,openingKey:key,shownHint:false})
        return {task:shown,challenge,usage}
      }}
    }
    if (phase!=='assess' || !Number.isSafeInteger(elapsedMs) || elapsedMs<0 ||
        !['none','prompted','imitated','transcript','interrupted','noOpportunity'].includes(support)) invalid()
    const item=exercise(user,record,body)
    const {task,shownHint}=item
    return {verified:{task,shownHint},finish(result) {
      if (pending.get(challenge)!==item || item.shownHint!==shownHint) stale()
      const {status,help}=observe(result,shownHint,support)
      const {partner,place,skill}=task
      const {medium,exchange}=result
      if(medium!==undefined && (!['text','voice','mixed'].includes(medium) ||
        !['unclear','direct','missed','repaired'].includes(exchange)))invalid()
      const check={id:randomUUID(),sourceId,partner,place,skill,elapsedMs,at:new Date().toISOString(),
        status,help,openingKey:item.openingKey,...medium && {medium,exchange}}
      forget(pending,challenge)
      const receipt=keep(pending,randomUUID(),{...owner,check})
      return {receipt,status,feedback:result.feedback,usage:result.usage}
    }}
  }
  function hint(user,record,body) {
    const item=exercise(user,record,body)
    item.shownHint=true
    return {hint:item.task.hint}
  }
  async function save(user,record,body,store) {
    const {receipt,material,note=''}=body
    const {check}=lookup(user,record,body,receipt)
    if (!check) stale()
    if (!['new','familiar','unsure','interference'].includes(material) ||
        typeof note!=='string' || note.length>200) invalid()
    let {status}=check
    if (material==='interference') status='invalid'
    else if (material!=='new' && ['independent','notYet'].includes(status)) status='unobserved'
    const saved=await store({...check,status,material,note:note.trim()})
    forget(pending,receipt)
    return saved
  }
  function revoke({session,id,language}={}) {
    for (const [key,item] of pending) {
      if (session && item.session!==session || id && id!==item.id || language && language!==item.language) continue
      forget(pending,key)
    }
  }
  return {open,hint,save,revoke,close:()=>{
    revoke()
    for (const key of seen.keys()) forget(seen,key)
  }}
}
