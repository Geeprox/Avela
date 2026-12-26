import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {test} from 'node:test'
import {createHistory} from '../server/history.mjs'
import {createMemory} from '../server/memory.mjs'

const language='英语'
const same={material:'changed',outcome:'met',sameLesson:true}
const link=(before,after)=>({beforeId:before.provenance.id,afterId:after.provenance.id,...same})
function observation(finding,support='independent',day=1) {
  return {basis:'observed',skill:'追问细节',finding,support,evidence:'在交流中追问',
    provenance:{id:randomUUID(),source:'text',at:new Date(Date.UTC(2026,1,day)).toISOString()}}
}

function classroom(t) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const scope=()=>({language,version:db.plan(language).version,revision:0})
  const write=(profile,connections=[])=>db.writePlan({...scope(),brief:'聊近况',automatic:true,plan:{profile},connections})
  return {db,scope,write}
}

test('T6/T10 先模仿再换话题追问，按发言顺序读回，同课标记随关联进入档案',t=>{
  const {db,write}=classroom(t)
  const before=observation('照着示范问起探戈','imitated'),after=observation('追问独木舟如何搬进屋')
  const pair={before,after,...same}
  const saved=write([after,before],[link(before,after)])
  assert.deepEqual(saved.connections,[pair])
  assert(!saved.plan.connections && !db.plan('日语').connections)
  for (let day=2;day<=5;day++) {
    const a=observation('问路','prompted',day),b=observation('问时间','independent',day)
    write([a,b],[link(a,b)])
  }
  const recent=db.plan(language).connections
  assert.equal(recent.length,4)
  assert(!recent.some(x=>x.before.provenance.id===before.provenance.id))
  for (const query of ['探戈','独木舟']) assert.deepEqual(db.history(language,{query}).related,pair)
})

test('T6 同课关联只接受两条不同、同批、同时间且来源唯一的新表现',t=>{
  const {db,write}=classroom(t)
  const old=observation('旧课'),foreign=observation('其他语言')
  write([old])
  db.writePlan({language:'日语',version:0,revision:0,brief:'',automatic:true,plan:{profile:[foreign]}})
  for (const invalid of [
    (a,b)=>[[a,b],[{...link(a,b),sameLesson:undefined}]],
    (a,b)=>[[a,b],[{...link(a,b),sameLesson:'true'}]],
    (a,b)=>[[a,b],[link(a,a)]],
    (a,b)=>[[a,b],[link(old,b)]],
    (a,b)=>[[a,b],[link(a,old)]],
    (a,b)=>[[a,b],[link(foreign,b)]],
    (a,b)=>[[a,b],[{...link(old,b),sameLesson:1}]],
    (a,b)=>[[a,b],[{...link(a,b),outcome:'mastered'}]],
    (a,b)=>[[a,b],[{...link(a,b),material:'new'}]],
    (a,b)=>[[a,a,b],[link(a,b)]],
    (a,b)=>[[a,b,b],[link(a,b)]],
    (a,b)=>[[a,b],[link(a,b),link(a,b)]],
    (a,b)=>[[a,b],[link(a,b),{...link(a,b),outcome:'unclear'}]],
    (a,b)=>[[{...a,basis:'self'},b],[link(a,b)]],
    (a,b)=>[[a,{...b,basis:'self'}],[link(a,b)]],
    (a,b)=>[[{...a,provenance:{...a.provenance,origin:'memory'}},b],[link(a,b)]],
    (a,b)=>[[a,{...b,provenance:{...b.provenance,at:'2026-02-02T00:00:00.000Z'}}],[link(a,b)]]
  ]) {
    const [profile,connections]=invalid(observation('追问动机','prompted'),observation('追问理由'))
    assert(!write(profile,connections).connections,String(invalid))
  }
})

test('T8 撤回或更正同课任一表现，撤掉档案关联，另一条仍可查',t=>{
  for (const correct of [true,false]) {
    const {db,scope,write}=classroom(t)
    const a=observation('询问比赛','prompted'),b=observation('询问聚会')
    write([a,b],[link(a,b)])
    write([])
    assert(db.history(language,{query:'比赛'}).related?.sameLesson)
    const [drop,keep]=correct?[a,b]:[b,a]
    db.reviseEvidence({...scope(),id:drop.provenance.id,...correct && {correction:'当时是在跟读。'}})
    assert(!db.plan(language).connections)
    const page=db.history(language,{query:'询问'})
    assert(!page.related && !page.candidate)
    assert.deepEqual(page.items.filter(x=>x.basis==='observed'),[keep])
    assert.throws(()=>write([a,b],[link(a,b)]),{status:409})
  }
})

test('T10 旧库升级后同一时刻的旧关联不会变成同课，旧版写入仍可读取',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`
    CREATE TABLE plans (language TEXT PRIMARY KEY,version INTEGER,brief TEXT,automatic INTEGER,plan TEXT);
    CREATE TABLE evidence_connections (
      language TEXT NOT NULL, before_id TEXT NOT NULL, after_id TEXT NOT NULL,
      material TEXT NOT NULL, outcome TEXT NOT NULL, UNIQUE(language,after_id)
    ) STRICT;
  `)
  const legacy=(a,b)=>db.prepare('INSERT INTO evidence_connections (language,before_id,after_id,material,outcome) VALUES (?,?,?,?,?)')
    .run(language,a.provenance.id,b.provenance.id,'unsure','unclear')
  const old=observation('问起木工','prompted'),next=observation('问起园艺'),last=observation('问起绘画')
  const before=observation('问价格','imitated',2),after=observation('问尺寸','independent',2)
  legacy(old,next)
  const open=()=>createHistory(db,()=>assert.fail('unexpected input'))
  const history=open()
  history.remember(language,{profile:[old,next,last]})
  legacy(next,last)
  history.remember(language,{profile:[before,after]},new Map(),[link(before,after)])
  const reopened=open(),connections=reopened.connections(language)
  const details={material:'unsure',outcome:'unclear'}
  assert.deepEqual(connections,[{before,after,...same},{before:next,after:last,...details},{before:old,after:next,...details}])
  assert.deepEqual(reopened.page({language,connections},{query:'木工'}).related,{before:old,after:next,...details})
})
