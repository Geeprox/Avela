import {randomUUID} from 'node:crypto'
import {closeSync, constants, fchmodSync, openSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {createHistory} from './history.mjs'
import {createStudies} from './studies.mjs'

function reject(status = 400, message = '请核对教师记忆的内容和格式。') {
  throw Object.assign(new Error(message), {status})
}

function isRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    [null,Object.prototype].includes(Object.getPrototypeOf(value))
}

function checkFields(value, allowed) {
  if (!isRecord(value) || Object.keys(value).some(key => !allowed.includes(key))) reject()
}

function field(value, limit, required = true) {
  if (typeof value !== 'string' || value.length > limit || !value.isWellFormed() ||
      value.includes('\0') || (required && !value.trim())) reject()
  return value.trim()
}

const properties = ['language','kind','text','evidence','support','source','scope','next']

function record(item) {
  checkFields(item, properties)
  const {kind, support = 'unknown', source = 'manual', scope = 'language'} = item
  if (!['statement','observation','hypothesis','strategy','goal'].includes(kind) ||
      !['unknown','independent','prompted','imitated'].includes(support) ||
      !['text','voice','manual'].includes(source) || !['language','all'].includes(scope)) reject()
  if (kind !== 'observation' && support !== 'unknown') reject()
  if (scope === 'all' && !['statement','strategy','goal'].includes(kind)) reject()
  return {
    language: field(item.language,100), kind, text: field(item.text,600),
    evidence: field(item.evidence === undefined ? '' : item.evidence,240,source !== 'manual'),
    support, source, scope, next: field(item.next === undefined ? '' : item.next,400,false)
  }
}

const operations = {
  prioritize:['op','text','languages','today'],
  adopt:['op','language','version','text'], localize:['op','id'],
  excludeLanguage:['op','id','language'], includeLanguage:['op','id','language'],
  add: ['op','item'], correct: ['op','id','text'],
  replace: ['op','id','item'], delete: ['op','id']
}

// The learner confirms a total for the selected languages. A call or an
// observation from another classroom can never debit that total.
function todayIn(zone) {
  try {return new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(new Date())}
  catch {reject()}
}

function timeWindow(raw) {
  checkFields(raw,['zone','day','minutes','spent'])
  const {minutes,spent}=raw
  const valid=value=>Number.isSafeInteger(value) && value>=0 && value<=1440
  if (!valid(minutes) || spent!==undefined && !valid(spent)) reject()
  const zone=field(raw.zone,100),day=field(raw.day,10)
  if (day!==todayIn(zone)) reject(409,'已经换了一天，请重新确认时间。')
  return {zone,day,minutes,...spent!==undefined && {spent}}
}

function validate(change) {
  if (typeof change?.op !== 'string' || !Object.hasOwn(operations, change.op)) reject()
  checkFields(change, operations[change.op])
  const {op} = change
  if(op==='prioritize') {
    if(!Array.isArray(change.languages) || change.languages.length>50)reject()
    const languages=change.languages.map(s=>field(s,100))
    const text=field(change.text,300,false)
    const today=change.today===undefined?undefined:timeWindow(change.today)
    if(new Set(languages).size!==languages.length || !!languages.length!==!!(text || today))reject()
    return {op,id:'priority',languages,text,today}
  }
  const id = op === 'add' || op==='adopt' ? randomUUID() : field(change.id,36)
  if (op==='adopt') {
    const {language,version,text}=change
    if (!Number.isSafeInteger(version) || version<0) reject()
    return {op,id,version,item:record({language,kind:'strategy',text,scope:'all'})}
  }
  if (op === 'delete' || op==='localize') return {op,id}
  if (op==='excludeLanguage' || op==='includeLanguage')
    return {op,id,language:field(change.language,100)}
  if (op === 'correct') return {op,id,text:field(change.text,600)}
  return {op,id,item:record(change.item)}
}

function unavailable() {
  reject(503, '暂时无法访问教师记忆，请稍后重试。')
}

export function emptyPlan(language) {
  return {language:field(language,100),version:0,brief:'',automatic:false,plan:null,updatedAt:null}
}

function encodePlan(plan) {
  if (plan === null) return null
  if (!isRecord(plan)) reject()
  try {
    return JSON.stringify(plan,function (key,value) {
      if (this[key] !== value) reject()
      if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
          Number.isFinite(value) || Array.isArray(value) || isRecord(value)) return value
      reject()
    })
  } catch {
    reject(400,'请核对学习计划的格式。')
  }
}

function courseOnly(encoded) {
  if (encoded===null) return null
  const {comparison,study,studyChange,connections,...plan}=JSON.parse(encoded)
  return plan
}

export function createMemory(file) {
  let db,history,studies
  try {
    if (file !== ':memory:') {
      const fd = openSync(file,constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW,0o600)
      try { fchmodSync(fd,0o600) } finally { closeSync(fd) }
    }
    db = new DatabaseSync(file)
    db.exec(`
      PRAGMA busy_timeout=100;
      PRAGMA journal_mode=DELETE;
      PRAGMA secure_delete=ON;
      PRAGMA temp_store=MEMORY;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS state (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        revision INTEGER NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO state VALUES (1,0);
      CREATE TABLE IF NOT EXISTS time_preference (
        singleton INTEGER PRIMARY KEY CHECK (singleton=1), languages TEXT NOT NULL,
        text TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS time_today (
        singleton INTEGER PRIMARY KEY CHECK (singleton=1), zone TEXT NOT NULL,
        day TEXT NOT NULL, minutes INTEGER NOT NULL, spent INTEGER, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS expire_time_window AFTER DELETE ON time_preference
        BEGIN DELETE FROM time_today; END;
      CREATE TABLE IF NOT EXISTS memory (
        position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
        language TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
        evidence TEXT NOT NULL, support TEXT NOT NULL, source TEXT NOT NULL,
        scope TEXT NOT NULL, next TEXT NOT NULL,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS plans (
        language TEXT PRIMARY KEY, version INTEGER NOT NULL,
        brief TEXT NOT NULL, automatic INTEGER NOT NULL,
        plan TEXT, updatedAt TEXT
      ) STRICT;
    `)
    history=createHistory(db,reject)
    studies=createStudies(db,history,reject)
    const firstOpen=!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='before_sharing'").get()
    db.exec(`
      CREATE TABLE IF NOT EXISTS strategy_exclusions (
        memory_id TEXT NOT NULL, language TEXT NOT NULL, PRIMARY KEY(memory_id,language)
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS end_exclusions AFTER DELETE ON memory
        BEGIN
          DELETE FROM strategy_exclusions WHERE memory_id=OLD.id;
        END;
      CREATE TABLE IF NOT EXISTS before_sharing (
        memory_id TEXT NOT NULL, language TEXT NOT NULL,
        same_plan INTEGER NOT NULL, same_study INTEGER NOT NULL, PRIMARY KEY(memory_id,language)
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS remember_before_sharing AFTER INSERT ON memory
        WHEN NEW.kind='strategy' AND NEW.scope='all'
        BEGIN
          INSERT INTO before_sharing
            SELECT NEW.id,p.language,1,s.language IS NOT NULL FROM plans p
            LEFT JOIN studies s ON s.language=p.language WHERE p.language<>NEW.language;
        END;
      CREATE TRIGGER IF NOT EXISTS changed_since_sharing AFTER UPDATE OF plan ON plans
        WHEN NEW.plan IS NOT OLD.plan
        BEGIN
          UPDATE before_sharing SET same_plan=0 WHERE language=NEW.language;
        END;
      CREATE TRIGGER IF NOT EXISTS ended_since_sharing AFTER DELETE ON studies
        BEGIN
          UPDATE before_sharing SET same_study=0 WHERE language=OLD.language;
        END;
      CREATE TRIGGER IF NOT EXISTS ended_sharing AFTER DELETE ON memory
        BEGIN
          DELETE FROM before_sharing WHERE memory_id=OLD.id;
        END;
    `)
    if (firstOpen) db.exec(`
      INSERT INTO before_sharing
        SELECT m.id,p.language,coalesce(p.updatedAt<=m.createdAt,0),
          coalesce(json_extract(s.details,'$.createdAt')<=m.createdAt,0)
        FROM memory m JOIN plans p ON m.language<>p.language
        LEFT JOIN studies s ON s.language=p.language
        WHERE m.kind='strategy' AND m.scope='all'
    `)
    db.exec('COMMIT')
  } catch {
    db?.close()
    unavailable()
  }

  const memoryRevision = db.prepare('SELECT revision FROM state WHERE singleton=1')
  const time=db.prepare('SELECT languages,text,updatedAt FROM time_preference')
  const windowOfDay=db.prepare('SELECT zone,day,minutes,spent FROM time_today WHERE updatedAt=?')
  function priority() {
    const row=time.get()
    if (!row) return
    const saved=windowOfDay.get(row.updatedAt)
    if (saved && saved.day===todayIn(saved.zone)) {
      const {day,minutes,spent}=saved
      row.today={day,minutes,...spent!==null && {spent,remaining:Math.max(0,minutes-spent)}}
    }
    if (row.text || row.today) return {...row,languages:JSON.parse(row.languages)}
  }
  const advance = db.prepare('UPDATE state SET revision=revision+1 WHERE singleton=1 AND revision=?')
  const columns = ['id',...properties,'createdAt','updatedAt']
  const list = db.prepare('SELECT '+columns.join(',')+' FROM memory ORDER BY position DESC')
  const lookup = db.prepare('SELECT language,kind,scope,createdAt FROM memory WHERE id=?')
  const exclusions=db.prepare('SELECT language FROM strategy_exclusions WHERE memory_id=? ORDER BY language')
  const exclude=db.prepare('INSERT INTO strategy_exclusions (memory_id,language) VALUES (?,?)')
  const include=db.prepare('DELETE FROM strategy_exclusions WHERE memory_id=? AND language=?')
  const sharedCourses=db.prepare(`SELECT p.language,p.version,b.same_plan,b.same_study FROM plans p
    LEFT JOIN studies s ON s.language=p.language
    LEFT JOIN before_sharing b ON b.language=p.language AND b.memory_id=?
    WHERE p.language<>? AND NOT EXISTS (
      SELECT 1 FROM strategy_exclusions WHERE memory_id=? AND language=p.language
    ) AND ((p.plan IS NOT NULL AND b.same_plan IS NOT 1)
      OR (s.language IS NOT NULL AND b.same_study IS NOT 1))`)
  const localize=db.prepare("UPDATE memory SET scope='language', updatedAt=? WHERE id=?")
  const remove = db.prepare('DELETE FROM memory WHERE id=?')
  const insert = db.prepare('INSERT INTO memory ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')')
  const lookupPlan = db.prepare('SELECT * FROM plans WHERE language=?')
  const savePlan = db.prepare(`
    INSERT INTO plans (language, version, brief, automatic, plan, updatedAt) VALUES (?,?,?,?,?,?)
    ON CONFLICT(language) DO UPDATE SET version=excluded.version, brief=excluded.brief,
      automatic=excluded.automatic, plan=excluded.plan, updatedAt=excluded.updatedAt
  `)
  const invalidatePlan = db.prepare(`
    UPDATE plans SET version=version+1, plan=NULL, updatedAt=NULL WHERE language=COALESCE(?,language)
  `)
  const superseded = db.prepare('SELECT language,plan FROM plans WHERE plan IS NOT NULL AND language=COALESCE(?,language)')

  function read() {
    const items=list.all().map(row=>{
      const blocked=row.scope==='all' && row.kind==='strategy' && exclusions.all(row.id).map(r=>r.language)
      return {...row,...blocked.length && {excludedLanguages:blocked}}
    })
    const preference=priority()
    return {revision:memoryRevision.get().revision,items,...preference && {priority:preference}}
  }

  const hasHistory=db.prepare('SELECT 1 FROM evidence WHERE language=? AND fact IS NOT NULL LIMIT 1')
  function readPlan(language) {
    const initial = emptyPlan(language)
    const row = lookupPlan.get(initial.language)
    if (!row) return initial
    const plan=courseOnly(row.plan)
    const study=studies.read(initial.language,row.version)
    const connections=history.connections(initial.language)
    const linkedEvidence=history.links(initial.language,plan)
    return {...row,automatic:Boolean(row.automatic),plan,...hasHistory.get(initial.language) && {hasHistory:true},
      ...linkedEvidence.length && {linkedEvidence},
      ...connections.length && {connections},...study && {study}}
  }

  function changePlan(request,fields,change) {
    checkFields(request,['language','version','revision',...fields])
    const {language,version,revision}=request
    if (![version,revision].every(n=>Number.isSafeInteger(n) && n>=0)) reject()
    return transaction('BEGIN IMMEDIATE',()=>{
      const current = readPlan(language)
      if (current.version !== version || memoryRevision.get().revision !== revision) {
        reject(409,'学习计划或教师记忆已更新，请核对最新内容。')
      }
      const {brief,automatic,plan,study}=change(current)
      studies.save(current.language,version+1,study)
      // Keep the version even after erasure so an old response cannot recreate the plan.
      const updatedAt=plan===current.plan ? current.updatedAt : plan===null ? null : new Date().toISOString()
      history.updatePlan(savePlan,current.language,version+1,brief,Number(automatic),encodePlan(plan),updatedAt)
      return readPlan(current.language)
    })
  }

  function updatePlan(request,forget) {
    return changePlan(request,forget ? [] : ['brief','automatic','plan','studyId','studyChange','connections'],current=>{
      const {language}=current
      history.remember(language,current.plan)
      if (forget) {
        history.clear(language,true)
        return emptyPlan(language)
      }
      const {automatic,plan}=request
      if (typeof automatic!=='boolean') reject()
      const brief=field(request.brief,2000,false)
      if (current.brief!==brief) history.clear(language,false)
      const incoming=courseOnly(encodePlan(plan))
      const fresh=new Map()
      const saved=history.remember(language,incoming,fresh,request.connections)
      const study=current.brief===brief || !current.version
        ? studies.learn(current.study,request.studyId,request.studyChange,fresh) : undefined
      return {brief,automatic,plan:saved,study}
    })
  }

  function reviseEvidence(request) {
    return changePlan(request,['id','correction'],current=>{
      const id=field(request.id,128)
      const correction=request.correction===undefined ? undefined : field(request.correction,600)
      const plan=history.revise(current.language,current.plan,id,correction)
      return {...current,plan,study:studies.revise(current.study,id)}
    })
  }

  function changeStudy(request) {
    return changePlan(request,['id','action','check'],current=>({
      ...current,study:studies.change(current.study,request)
    }))
  }

  function invalidate(language) {
    for (const old of superseded.all(language)) history.remember(old.language,JSON.parse(old.plan))
    history.updatePlan(invalidatePlan,language)
  }

  function stopSharing(id,language,target) {
    for (const row of sharedCourses.all(id,language,id)) {
      if (target && row.language!==target) continue
      if (row.same_study) db.prepare('UPDATE studies SET version=? WHERE language=?').run(row.version+1,row.language)
      if (row.same_plan) history.updatePlan(db.prepare('UPDATE plans SET version=version+1 WHERE language=?'),row.language)
      else invalidate(row.language)
    }
    db.prepare('DELETE FROM before_sharing WHERE memory_id=? AND language=coalesce(?,language)').run(id,target??null)
    if (!target) db.prepare('DELETE FROM strategy_exclusions WHERE memory_id=?').run(id)
  }

  function permission(id,old,target,allow) {
    if (old.kind!=='strategy' || old.scope!=='all' || old.language===target)
      reject(409,'只能调整从其他语言借来的教法。')
    const blocked=exclusions.all(id).some(r=>r.language===target)
    if (allow!==blocked) reject(409,'使用范围已变化，请刷新。')
    if (!allow) {
      stopSharing(id,old.language,target)
      exclude.run(id,target)
    } else {
      include.run(id,target)
      // Work created while this language was excluded cannot depend on the suggestion.
      db.prepare(`INSERT OR REPLACE INTO before_sharing
        SELECT ?,p.language,1,s.language IS NOT NULL FROM plans p
        LEFT JOIN studies s ON s.language=p.language WHERE p.language=?`).run(id,target)
    }
  }

  function transaction(begin, execute) {
    try {
      db.exec(begin)
      const result = execute()
      db.exec('COMMIT')
      return result
    } catch (error) {
      try { db.exec('ROLLBACK') } catch {}
      if (error.status === 400 || error.status === 409) throw error
      unavailable()
    }
  }

  function apply({op,id,item,text,version,language}) {
    const now = new Date().toISOString()
    let createdAt = now
    let old
    let retained=[]
    if (op==='adopt') {
      const source=readPlan(item.language)
      if (source.version!==version || !source.plan?.method?.trim()) reject(409,'原来的教法已变化，请重新查看。')
      const existing=list.all().find(row=>row.language===item.language && row.kind==='strategy' &&
        row.scope==='language' && row.text.normalize()===item.text.normalize())
      if (existing) {
        id=existing.id
        createdAt=existing.createdAt
        item={...existing,scope:'all'}
        remove.run(id)
      }
    } else if (op !== 'add') {
      old = lookup.get(id)
      if (!old) reject(409,'该记忆已不存在，请刷新。')
      if (op==='excludeLanguage' || op==='includeLanguage')
        return permission(id,old,language,op==='includeLanguage')
      if (op==='localize') {
        if (old.kind!=='strategy' || old.scope!=='all') reject(409,'这条教法的使用范围已变化。')
        stopSharing(id,old.language)
        localize.run(now,id)
        return
      }
      if (old.kind==='strategy' && old.scope==='all') {
        if (op==='replace') reject(409,'请先停止跨语言参考，再替换这条教法。')
        if (op==='correct') retained=exclusions.all(id)
        stopSharing(id,old.language)
      }
      remove.run(id)
      if (op === 'delete') return old
      createdAt = old.createdAt
      if (op === 'correct') {
        item = {language:old.language,scope:old.scope,kind:old.kind==='strategy'?'strategy':'correction',source:'manual',
          text, support:'unknown', evidence:'', next:''}
      } else if (old.kind === 'correction' || item.language !== old.language ||
                 (old.scope === 'language' && item.scope === 'all')) {
        reject(409,'不能替换已更正的内容、改变语言或扩大使用范围。')
      }
    }
    const row = {id,...item,createdAt,updatedAt:now}
    insert.run(...columns.map(key=>row[key]))
    for (const target of retained) exclude.run(id,target.language)
    return old
  }

  function commit(request) {
    checkFields(request,['revision','changes'])
    const {revision,changes} = request
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(changes) || changes.length === 0) reject()
    const batch = Array.from(changes,validate)
    if (new Set(batch.map(change=>change.id)).size !== batch.length) reject()
    return transaction('BEGIN IMMEDIATE',()=>{
      if (!advance.run(revision).changes) reject(409,'教师记忆已更新，请核对最新内容。')
      const affected = new Set()
      for (const change of batch) {
        if(change.op==='prioritize') {
          if(batch.length!==1)reject()
          db.prepare('DELETE FROM time_preference').run()
          if (change.text || change.today) {
            const updatedAt=new Date().toISOString()
            db.prepare('INSERT INTO time_preference VALUES (1,?,?,?)')
              .run(JSON.stringify(change.languages),change.text,updatedAt)
            if (change.today) {
              const {zone,day,minutes,spent}=change.today
              db.prepare('INSERT INTO time_today VALUES (1,?,?,?,?,?)').run(zone,day,minutes,spent??null,updatedAt)
            }
          }
          continue
        }
        const old = apply(change)
        if (old) affected.add(old.scope==='all' && old.kind!=='strategy' ? null : old.language)
      }
      if (affected.has(null)) invalidate(null)
      else for (const language of affected) invalidate(language)
      const result = read()
      const seen = new Set()
      for (const {language,text} of result.items) {
        const key = language.normalize()+'\0'+text.normalize()
        if (seen.has(key)) reject(409,'这条内容已经记住了。')
        seen.add(key)
      }
      return result
    })
  }

  return {
    snapshot:()=>transaction('BEGIN',read), commit,
    timePreference(language) {
      const rule=priority()
      if(rule?.languages.includes(language))return {text:rule.text,updatedAt:rule.updatedAt,...rule.today && {today:rule.today}}
    },
    plan:language=>transaction('BEGIN',()=>readPlan(language)),
    history(language,options={}) {
      checkFields(options,['before','limit','query'])
      return transaction('BEGIN',()=>history.page(readPlan(language),options))
    },
    reviseEvidence,changeStudy,
    writePlan:request=>updatePlan(request,false),
    forgetPlan:request=>updatePlan(request,true),
    close() { if (db) { db.close(); db = null } }
  }
}
