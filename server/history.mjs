import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {observedConditions,observedCue,observedOverlapAfter,revisitBasis,voiceCue} from '../web/evidence.js'

const words=new Intl.Segmenter('zh',{granularity:'word'})
const supportTypes=['independent','unknown','prompted','imitated']
const short=(value,max)=>typeof value==='string' && value.trim() && value.length<=max &&
  !value.includes('\0') && value.isWellFormed()
const fromJournal=p=>p.origin==='memory' || /^[a-f0-9]{64}$/i.test(p.id)

function factOf(item,{forHistory=true}={}) {
  const p=item?.provenance
  if (!p || !short(p.id,128) || !short(p.at,64) || !Number.isFinite(Date.parse(p.at))) return
  if (forHistory && fromJournal(p)) return
  const {basis,skill,finding,evidence=''}=item
  const manual=p.source==='manual' && basis==='self'
  if (manual ? forHistory && p.origin!=='correction' : !['voice','text'].includes(p.source)) return
  if (!['observed','self'].includes(basis) || !short(skill,80) || !short(finding,600)) return
  if ((basis==='observed' || evidence!=='') && !short(evidence,260)) return
  const {source,id,at}=p
  const fact={basis,skill,finding,evidence,provenance:{id,source,at,...observedConditions(item)}}
  const cue=observedCue(item)
  if (cue) fact.provenance.cue=cue
  if (observedOverlapAfter(item)) fact.provenance.overlapAfter=true
  if (p.origin==='memory' || manual && p.origin==='correction') fact.provenance.origin=p.origin
  if (basis==='observed') fact.support=supportTypes.includes(item.support)?item.support:'unknown'
  for (const name of ['context','help','reliability']) {
    if (short(item[name],360)) fact[name]=item[name]
  }
  return fact
}

function conservative(first,other) {
  if (!first || first.basis==='observed' && (other.basis==='self' ||
      supportTypes.indexOf(other.support)>supportTypes.indexOf(first.support))) return other
  return first
}

function keywords(query) {
  const text=query.toLowerCase().slice(0,1500)
  const terms=new Set()
  for (const {isWordLike,segment} of words.segment(text)) {
    if (isWordLike && segment.length>1) terms.add(segment)
    if (terms.size===24) break
  }
  // Some compound names such as 花艺 are segmented as two single characters.
  for (const [,pair] of text.matchAll(/(?=(\p{Script=Han}{2}))/gu)) {
    if (terms.size>=24) break
    terms.add(pair)
  }
  return [...terms]
}

function observed(item) {
  return item?.basis==='observed' && !item.provenance.origin &&
    ['text','voice'].includes(item.provenance.source)
}

export function cueLabels(query) {
  const captions=/字幕|文字|\b(?:captions?|subtitles?)\b/i.test(query)
  const sound=/声音|播放|\b(?:audio|playback)\b/i.test(query)
  const timing=/重叠|插话|打断|抢话|留白|等我|说完|overlap|interrupt|wait|finish/i.test(query)
  const help=/提示|跟读|示范|复述|hint|repea|imitat/i.test(query)
  if (!captions && !sound && !timing && !help) return ()=>''
  return item=>{
    const cue=item.provenance?.source==='voice' && voiceCue(item.provenance.cue)
    const after=timing && observedOverlapAfter(item) && '发言重叠 插话 打断 抢话 overlap interrupt'
    const conditions=observedConditions(item)
    const notes=[help && conditions.afterHint && '提示 hint',help && conditions.hintAvailable && '提示入口 hint available',
      help && conditions.possibleRepeat && '示范 复述 跟读 repeat imitated',
      timing && conditions.afterSpace && '留白 等我 说完 wait finish',after]
    if (!cue) return notes.filter(Boolean).join(' ')
    return [
      captions && cue.text==='available' && '有字幕 文字曾显示 caption captions on subtitle subtitles available',
      captions && cue.text==='hidden' && '字幕关闭 没开字幕 无字幕 caption captions off subtitle subtitles hidden',
      sound && cue.audio==='blocked' && '声音播放受阻 audio playback blocked',
      sound && cue.audio==='signal' && '播放信号 audio signal',
      timing && cue.overlap && '发言重叠 overlap',...notes
    ].filter(Boolean).join(' ')
  }
}

function textCondition(item) {
  const text=observedCue(item)?.text
  if (text && text!=='unknown') return text
}

function select(rows,query,limit,findPair,plan) {
  const terms=keywords(query)
  const labels=cueLabels(query)
  const current=new Set(plan?.profile?.map(item=>item.provenance?.id))
  const groups=(plan?.insights||[]).map(({supports,counterexamples})=>({
    contrast:counterexamples.length>0,
    ids:[...counterexamples,...supports].filter(id=>!current.has(id))
  })).sort((a,b)=>b.contrast-a.contrast || a.ids.length-b.ids.length)
  const pending=new Set(groups.flatMap(group=>group.ids)), linked=new Map()
  const latest=[], matches=[], contrasts=new Map()
  const skills=new Map()
  let correction,pair,lastUse
  const byScore=(a,b)=>b.score-a.score
  const byDate=(a,b)=>b.at-a.at || b.position-a.position
  for (const row of rows) {
    row.score=0
    if (latest.length<limit) latest.push(row)
    const item=JSON.parse(row.fact)
    if (!lastUse && observed(item)) lastUse=row
    if (pending.delete(row.id) && observed(item)) linked.set(row.id,row)
    if (!correction && item.provenance.origin==='correction') correction=row
    if (!pending.size && !terms.length && correction && lastUse && latest.length>=limit && (!findPair || pair)) break
    const content=[item.skill,item.finding,item.context,item.help,item.evidence,labels(item)].join(' ').toLowerCase()
    for (const word of terms) if (content.includes(word)) row.score++
    if (findPair && observed(item) && item.support!=='unknown') {
      const key=item.skill.trim().normalize()
      const after=skills.get(key)
      const text=textCondition(item)
      if (!after) {
        if (skills.size<128 || row.score && skills.size<256)
          skills.set(key,{id:row.id,support:item.support,text,score:row.score,at:row.at})
      } else if (after.at>row.at && !after.paired &&
          (after.support!==item.support || after.text && text && after.text!==text)) {
        after.paired=true
        const score=after.score+row.score
        if (!pair || score>pair.score || score===pair.score && after.at>pair.at)
          pair={before:row.id,after:after.id,score,at:after.at}
      }
    }
    if (!row.score) continue
    if (matches.length<limit || row.score>matches.at(-1).score) {
      matches.push(row)
      matches.sort(byScore)
      if (matches.length>limit) matches.pop()
    }
    const key=item.support ?? item.basis
    if (!contrasts.has(key) || row.score>contrasts.get(key).score) contrasts.set(key,row)
  }
  const reserved=[correction,...[...contrasts.values()].sort(byScore),lastUse,latest[0]]
  let selected=new Set(reserved.filter(Boolean))
  for (const {ids} of groups) {
    const complete=new Set([...selected,...ids.map(id=>linked.get(id))])
    if (!complete.has(undefined) && complete.size<=limit) selected=complete
  }
  for (const row of [...matches,...latest]) selected.add(row)
  return {items:[...selected].slice(0,limit).sort(byDate).map(row=>JSON.parse(row.fact)),pair,hits:matches.map(row=>row.id)}
}

export function createHistory(db,reject) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS evidence (
      position INTEGER PRIMARY KEY, language TEXT NOT NULL, id TEXT NOT NULL,
      at INTEGER, fact TEXT, UNIQUE(language,id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS evidence_time ON evidence(language,at DESC,position DESC)
      WHERE fact IS NOT NULL;
    CREATE TABLE IF NOT EXISTS evidence_connections (
      language TEXT NOT NULL, before_id TEXT NOT NULL, after_id TEXT NOT NULL,
      material TEXT NOT NULL, outcome TEXT NOT NULL, UNIQUE(language,after_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS evidence_before ON evidence_connections(language,before_id);
    CREATE TRIGGER IF NOT EXISTS withdraw_connections AFTER UPDATE OF fact ON evidence
      WHEN NEW.fact IS NULL
      BEGIN
        DELETE FROM evidence_connections WHERE language=NEW.language AND (before_id=NEW.id OR after_id=NEW.id);
      END;
    CREATE TABLE IF NOT EXISTS evidence_writer (active INTEGER PRIMARY KEY) STRICT;
    CREATE TRIGGER IF NOT EXISTS respect_legacy_erasure AFTER UPDATE OF version ON plans
      WHEN NOT EXISTS (SELECT 1 FROM evidence_writer)
      BEGIN
        UPDATE evidence SET fact=NULL, at=NULL WHERE language=NEW.language AND fact IS NOT NULL AND (
          (NEW.plan IS NULL AND NEW.automatic=0 AND NEW.brief='') OR
          (json_extract(fact,'$.basis')='self' AND OLD.brief<>NEW.brief) OR
          (id IN (SELECT json_extract(value,'$.provenance.id') FROM json_each(OLD.plan,'$.profile'))
            AND NOT EXISTS (SELECT 1 FROM json_each(NEW.plan,'$.profile') entry
              WHERE json_extract(entry.value,'$.provenance.id')=evidence.id))
        );
      END;
  `)
  const columns=db.prepare('PRAGMA table_info(evidence_connections)').all()
  if (!columns.some(column=>column.name==='same_lesson'))
    db.exec('ALTER TABLE evidence_connections ADD COLUMN same_lesson INTEGER NOT NULL DEFAULT 0')
  const get=db.prepare('SELECT position,at,fact FROM evidence WHERE language=? AND id=?')
  const save=db.prepare('INSERT INTO evidence (language,id,at,fact) VALUES (?,?,?,?)')
  const attach=db.prepare(`INSERT INTO evidence_connections (language,before_id,after_id,material,outcome,same_lesson)
    VALUES (?,?,?,?,?,?)`)
  const pairs=`SELECT b.fact AS first,a.fact AS last,c.material,c.outcome,c.same_lesson FROM evidence_connections c
    CROSS JOIN evidence b ON b.language=c.language AND b.id=c.before_id
    CROSS JOIN evidence a ON a.language=c.language AND a.id=c.after_id
    WHERE c.language=? AND b.fact IS NOT NULL AND a.fact IS NOT NULL`
  const relatedTo=db.prepare(`${pairs} AND (c.before_id=? OR c.after_id=?) ORDER BY c.rowid DESC LIMIT 1`)
  const recent=db.prepare(`${pairs} ORDER BY a.at DESC,c.rowid DESC LIMIT 4`)
  // Follow only the links the teacher actually made. A withdrawn observation
  // removes both incident edges, so a later read cannot jump across the gap.
  const parent=db.prepare(`${pairs} AND c.same_lesson=0 AND c.after_id=?`)
  const children=db.prepare(`${pairs} AND c.same_lesson=0 AND c.before_id=? ORDER BY c.rowid DESC LIMIT 48`)
  function sequence(language,start) {
    if(!start || start.candidate || start.sameLesson) return {}
    const edges=new Map(),queue=[start.after.provenance.id],seen=new Set()
    for (const id of queue) {
      if (seen.has(id)) continue
      if (edges.size>=48) break
      seen.add(id)
      for (const row of [parent.get(language,id),...children.all(language,id)]) {
        if (!row) continue
        const pair=connection(row),a=pair.before.provenance,b=pair.after.provenance
        if (edges.has(b.id) || !(Date.parse(a.at)<Date.parse(b.at))) continue
        edges.set(b.id,pair)
        queue.push(a.id,b.id)
        if (edges.size>=48) break
      }
    }
    return edges.size>=2 ? {sequence:[...edges.values()]} : {}
  }
  const markWithdrawn=db.prepare(`INSERT INTO evidence (language,id) VALUES (?,?)
    ON CONFLICT(language,id) DO UPDATE SET at=NULL, fact=NULL`)
  const erase=db.prepare(`UPDATE evidence SET at=NULL,fact=NULL WHERE language=? AND fact IS NOT NULL
    AND (? OR (json_extract(fact,'$.basis')='self'
      AND json_extract(fact,'$.provenance.origin') IS NOT 'correction'))`)
  const list=db.prepare(`SELECT id,position,at,fact FROM evidence WHERE language=? AND fact IS NOT NULL
    AND (at,position)<(?,?) ORDER BY at DESC,position DESC`)
  const stale=()=>reject(409,'这条依据已变化，请刷新后重试。')

  function fact(language,id) {
    const row=get.get(language,id)
    if (row?.fact) return JSON.parse(row.fact)
  }

  function connection({first,last,material,outcome,same_lesson}) {
    return {before:JSON.parse(first),after:JSON.parse(last),material,outcome,...same_lesson===1 && {sameLesson:true}}
  }

  function connections(language) {
    return recent.all(language).map(connection)
  }

  function connect(language,rows,fresh,duplicates) {
    if (!Array.isArray(rows) || rows.length>36 || !fresh?.size) return
    const pending=new Map()
    for (const row of rows) {
      const {beforeId,afterId,material,outcome,sameLesson}=row??{}
      const after=fresh.get(afterId)
      if (!short(beforeId,128) || !observed(after) || duplicates.has(afterId) ||
          !['changed','repeated','unsure'].includes(material) || !['met','notYet','unclear'].includes(outcome)) continue
      if (sameLesson===true) {
        const before=fresh.get(beforeId)
        if (beforeId===afterId || duplicates.has(beforeId) || !observed(before) ||
            before.provenance.at!==after.provenance.at) continue
      } else if (sameLesson!==undefined || fresh.has(beforeId)) continue
      const earlier=pending.get(afterId)
      if (!pending.has(afterId)) pending.set(afterId,row)
      else if (earlier && (sameLesson || earlier.beforeId!==beforeId || earlier.material!==material || earlier.outcome!==outcome))
        pending.set(afterId,null)
    }
    for (const row of pending.values()) {
      if (!row) continue
      const {beforeId,afterId,material,outcome,sameLesson}=row
      if (!sameLesson) {
        const before=fact(language,beforeId)
        if (!observed(before) || Date.parse(before.provenance.at)>Date.parse(fresh.get(afterId).provenance.at)) continue
      }
      attach.run(language,beforeId,afterId,material,outcome,sameLesson?1:0)
    }
  }

  function remember(language,plan,fresh,rows) {
    if (!Array.isArray(plan?.profile)) {
      if (plan?.adjustSourceId!==undefined) stale()
      return plan
    }
    const facts=new Map()
    for (const item of plan.profile) {
      const fact=factOf(item)
      if (!fact) continue
      const {id}=fact.provenance
      facts.set(id,conservative(facts.get(id),fact))
    }
    const seen=new Set(),duplicates=new Set()
    const profile=[]
    for (const item of plan.profile) {
      const id=item?.provenance?.id
      if (!short(id,128)) {
        profile.push(item)
        continue
      }
      if (seen.has(id)) {
        duplicates.add(id)
        continue
      }
      seen.add(id)
      const row=get.get(language,id)
      if (row && !row.fact) stale()
      const original=row ? JSON.parse(row.fact) : facts.get(id)
      if (!original) {
        profile.push(item)
        continue
      }
      if (!row) {
        save.run(language,id,Date.parse(original.provenance.at),JSON.stringify(original))
        fresh?.set(id,original)
      }
      profile.push(typeof item.probe==='string'?{...original,probe:item.probe}:original)
    }
    connect(language,rows,fresh,duplicates)
    const saved={...plan,profile}
    if (saved.revisit) {
      const fact=item=>factOf(item,{forHistory:false})
      const basis=fact(revisitBasis(plan))
      if (!basis || !isDeepStrictEqual(basis,fact(revisitBasis(saved)))) delete saved.revisit
    }
    if (saved.adjustSourceId!==undefined) {
      const id=saved.adjustSourceId
      if (saved.revisit?.sourceId!==id || !['text','voice'].includes(fresh?.get(id)?.provenance.source)) stale()
      delete saved.adjustSourceId
    }
    if (Array.isArray(plan.insights)) {
      const observed=new Set(profile.filter(x=>x.basis==='observed').map(x=>x.provenance?.id).filter(Boolean))
      for (const {provenance} of links(language,saved)) observed.add(provenance.id)
      const insights=plan.insights.filter(({supports,counterexamples})=>
        supports.length && [...supports,...counterexamples].every(id=>observed.has(id)))
      if (insights.length) saved.insights=insights
      else delete saved.insights
    }
    return saved
  }

  function revise(language,current,id,correction) {
    const profile=Array.isArray(current?.profile) ? remember(language,current).profile : []
    const source=profile.find(item=>item?.provenance?.id===id)
    if (source && fromJournal(source.provenance)) reject(409,'请在教师记忆中更正或删除这条依据。')
    if (!source && !get.get(language,id)?.fact) stale()
    markWithdrawn.run(language,id)
    const retained=[]
    for (const item of profile) {
      if (item?.provenance?.id===id) continue
      const fact=factOf(item,{forHistory:false})
      if (fact) retained.push(fact)
    }
    if (correction) retained.unshift({basis:'self',skill:'本人更正',finding:correction,evidence:'',
      provenance:{id:randomUUID(),source:'manual',at:new Date().toISOString(),origin:'correction'}})
    if (!retained.length) return null
    return remember(language,{profile:retained,course:[],milestones:[],scene:null,today:null})
  }

  function page({language,version,connections,plan},{before,limit=20,query}={}) {
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100 ||
        (query!==undefined && typeof query!=='string') || (before!==undefined && (!short(before,128) || query!==undefined))) reject()
    const cursor=before===undefined ? null : get.get(language,before)
    if (before!==undefined && !cursor?.fact) stale()
    const upper=Number.MAX_SAFE_INTEGER
    const rows=list.iterate(language,cursor?.at ?? upper,cursor?.position ?? upper)
    if (query!==undefined) {
      const {items,pair,hits}=select(rows,query,limit,!connections?.length || !!query.trim(),plan)
      if (connections?.length) for (const id of hits) {
        const link=relatedTo.get(language,id,id)
        if (link) {
          const related=connection(link)
          return {version,items,related,...sequence(language,related)}
        }
      }
      // An explicit link for a different skill should not hide today's contrast.
      const candidate=pair && (!connections?.length || pair.score>0) && {before:fact(language,pair.before),after:fact(language,pair.after),
        material:'unsure',outcome:'unclear',candidate:true}
      return {version,items,...candidate ? {candidate}:sequence(language,connections?.[0])}
    }
    const items=[]
    let last
    for (const row of rows) {
      if (items.length===limit) return {version,items,before:last}
      items.push(JSON.parse(row.fact))
      last=row.id
    }
    return {version,items}
  }

  function links(language,plan) {
    if (!Array.isArray(plan?.insights)) return []
    const seen=new Set((plan.profile||[]).map(x=>x.provenance?.id))
    const associated=[]
    for (const {supports,counterexamples} of plan.insights) {
      for (const id of [...supports,...counterexamples]) {
        if (seen.has(id)) continue
        seen.add(id)
        const row=get.get(language,id)
        if (!row?.fact) continue
        const {finding,provenance,basis}=JSON.parse(row.fact)
        if (basis==='observed') associated.push({finding,provenance:{id:provenance.id}})
      }
    }
    return associated
  }

  function updatePlan(statement,...fields) {
    db.exec('INSERT INTO evidence_writer VALUES (1)')
    statement.run(...fields)
    db.exec('DELETE FROM evidence_writer')
  }

  return {remember,revise,page,links,connections,fact,updatePlan,clear:(language,all)=>erase.run(language,Number(all))}
}
