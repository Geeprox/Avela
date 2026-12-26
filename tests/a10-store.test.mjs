import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'
import {DatabaseSync} from 'node:sqlite'
import {createHistory} from '../server/history.mjs'

const english={language:'英语',version:0,revision:0,brief:'能接着往下聊',automatic:true}
const japanese={...english,language:'日语',brief:'在东京逛街'}
function profile(...items) {
  return {profile:items,focus:'这次具体教法',revisit:{question:'暂时的猜测'},comparison:{methods:'试过的练法'}}
}
function attempt(id,day,support='prompted') {
  return {basis:'observed',skill:'提问',finding:'问了新活动的时间',evidence:'主动提出时间问题',
    context:'花艺课结束后',help:'开头提示',reliability:'本次文字',support,
    provenance:{id,source:'text',at:new Date(Date.UTC(2026,5,day)).toISOString()}}
}
const ids=page=>page.items.map(x=>x.provenance.id)
function local(t) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  return db
}

test('回滚到只有 plans 的旧版后，撤回和清除仍影响同一语言历史',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE plans (language TEXT PRIMARY KEY,version INTEGER,brief TEXT,automatic INTEGER,plan TEXT)')
  const history=createHistory(db,()=>assert.fail('invalid archive'))
  const a=attempt('a',1),b=attempt('b',2)
  const old=JSON.stringify(profile(a,b))
  for (const scope of [english,japanese]) {
    db.prepare('INSERT INTO plans VALUES (?,1,?,1,?)').run(scope.language,scope.brief,old)
    history.remember(scope.language,profile(a,b))
  }
  db.prepare('UPDATE plans SET version=version+1, plan=? WHERE language=?').run(JSON.stringify(profile(b)),'英语')
  assert.deepEqual(ids(history.page(english)),['b'])
  db.prepare("UPDATE plans SET version=version+1,plan=NULL,brief='',automatic=0 WHERE language=?").run('英语')
  assert.deepEqual(ids(history.page(english)),[])
  assert.deepEqual(ids(history.page(japanese)),['b','a'])
})

test('同一发言只剩本人自述时，不能用它支持或反驳能力判断',t=>{
  const db=local(t)
  const a=attempt('a',1), b=attempt('b',2)
  const plan=profile(a,{...a,basis:'self'},b)
  plan.insights=[{supports:['a'],counterexamples:[]},{supports:['b'],counterexamples:['a']}]
  const saved=db.writePlan({...english,plan})
  assert.equal(saved.plan.profile[0].basis,'self')
  assert(!saved.plan.insights?.length)
})

test('大量同题练习不会挤掉新近的表现和本人更正。换目标后仍有更正，清除后不再使用',t=>{
  const db=local(t)
  const activities=Array.from({length:26},(_,i)=>attempt('activity'+i,i+1))
  db.writePlan({...english,plan:profile(...activities)})
  const correction='当时只想听，没看示范。'
  db.reviseEvidence({language:'英语',version:1,revision:0,id:'activity0',correction})
  db.writePlan({...english,version:2,brief:'新目标',plan:profile({...attempt('recent',30),
    provenance:{id:'recent',source:'voice',at:new Date().toISOString()},context:'出海'})})
  const {items}=db.history('英语',{query:'花艺',limit:10})
  assert.equal(items.length,10)
  assert(items.some(x=>x.finding===correction))
  assert(items.some(x=>x.context==='出海'))
  db.forgetPlan({language:'英语',version:3,revision:0})
  assert.deepEqual(db.history('英语').items,[])
})

test('T6 同一表现只有一次，后续摘要不能提升帮助条件或刷新原日期',t=>{
  const db=local(t)
  const a=attempt('a',1)
  const b={...attempt('b',9,'independent'),help:'未提供提示',context:'换到游泳课'}
  const input=profile({...a,probe:'下一次试试自己说',transcript:'原话'},a)
  db.writePlan({...english,plan:input})
  assert.deepEqual(db.history('英语'),{version:1,items:[a]})
  db.writePlan({...english,version:1,plan:profile(b)})
  assert.deepEqual(db.history('英语'),{version:2,items:[b,a]})
  const result=db.writePlan({...english,version:2,plan:profile({...attempt('a',12,'independent'),finding:'重新讲成独立完成'})})
  assert.deepEqual(result.plan.profile,[a])
  assert.deepEqual(db.history('英语'),{version:3,items:[b,a]})
  assert.equal(input.profile.length,2)
  assert.deepEqual(db.snapshot(),{revision:0,items:[]})
})

test('T6 保留本人自述，不把猜测、未知、过期手记、无出处的记录或听起来熟练当作能力历史',t=>{
  const db=local(t)
  const a=attempt('a',1)
  const report={basis:'self',skill:'担心反问',finding:'自述没敢问',evidence:'',
    provenance:{...a.provenance,id:'report',source:'voice'}}
  const altered=(id,fields)=>({...a,provenance:{...a.provenance,id,...fields}})
  db.writePlan({...english,plan:profile(report,{...a,basis:'unknown'}, {...a,basis:'hypothesis'},
    {...a,provenance:null},altered('wrong',{at:'not a date'}),altered('manual',{source:'manual'}),
    altered('memory',{origin:'memory'}),altered('a'.repeat(64),{}),
    {...a,support:'independent'},a)})
  assert.deepEqual(ids(db.history('英语')).sort(),['a','report'])
  const preserved=db.history('英语').items.find(x=>x.basis==='observed')
  assert.notEqual(preserved.support,'independent')
  assert.deepEqual(db.history('英语').items.find(x=>x.basis==='self'),report)
  for (const id of ['memory','a'.repeat(64)]) assert.throws(()=>db.reviseEvidence({
    language:'英语',version:1,revision:0,id}),{status:409})
})

test('T8 撤回和本人更正作用于以前的记录，迟到备课和重新引用已删除依据都无法复活旧内容',t=>{
  const db=local(t)
  const a=attempt('a',1)
  const b={...attempt('b',3),finding:'第一次自己说了周末的事'}
  db.writePlan({...english,plan:profile(a)})
  db.writePlan({...english,version:1,plan:profile({...b,probe:'陈旧的建议'},{basis:'unknown',skill:'猜测'})})
  const request={language:'英语',version:2,revision:0,id:'a',correction:'我照着翻译软件抄的。'}
  for (const override of [{revision:1},{version:1},{id:'other'}]) {
    assert.throws(()=>db.reviseEvidence({...request,...override}),{status:409})
  }
  for (const correction of [null,'  ','x'.repeat(601)]) {
    assert.throws(()=>db.reviseEvidence({...request,correction}),{status:400})
  }
  assert.equal(db.history('英语').version,2)
  const updated=db.reviseEvidence(request)
  const [fix,other]=db.history('英语').items
  assert.equal(updated.version,3)
  assert.equal(updated.brief,english.brief)
  assert.equal(updated.automatic,true)
  assert.deepEqual(other,b)
  assert.equal(fix.basis,'self')
  assert.equal(fix.finding,request.correction)
  assert.equal(fix.provenance.source,'manual')
  assert.equal(fix.provenance.origin,'correction')
  assert.notEqual(fix.provenance.id,'a')
  assert(!('support' in fix))
  assert.deepEqual(updated.plan.profile,[fix,b])
  assert.doesNotMatch(JSON.stringify(updated),/原话|猜测|具体教法|建议|试过的练法|问了新活动/)
  for (const version of [2,3]) assert.throws(()=>db.writePlan({...english,version,plan:profile(attempt('late',4),a)}),{status:409})
  assert.deepEqual(db.history('英语').items,[fix,b])
  assert.deepEqual(db.plan('英语'),updated)
  const clear={language:'英语',version:3,revision:0,id:fix.provenance.id}
  assert.deepEqual(db.reviseEvidence(clear).plan.profile,[b])
  assert.equal(db.reviseEvidence({...clear,version:4,id:'b'}).plan,null)
  assert.deepEqual(db.history('英语'),{version:5,items:[]})
})

test('T8 改目标仅保留独立于旧目标的表现，清除和迟到提交均不跨人或语言',t=>{
  const db=local(t),other=local(t)
  const a=attempt('a',1),goal={...attempt('goal',2),basis:'self'}
  const plan=profile(a,goal)
  db.writePlan({...english,plan})
  db.writePlan({...japanese,plan})
  other.writePlan({...english,plan})
  db.writePlan({...english,version:1,brief:'准备面试',plan:null})
  assert.deepEqual(db.history('英语').items,[a])
  db.forgetPlan({language:'英语',version:2,revision:0})
  assert.deepEqual(db.history('英语'),{version:3,items:[]})
  for(const version of [2,3]) assert.throws(()=>db.writePlan({...english,version,plan:profile(a)}),{status:409})
  assert.deepEqual(ids(db.history('日语')),['goal','a'])
  assert.deepEqual(ids(other.history('英语')),['goal','a'])
})

test('T8 修订旧档案仅保留可归因的其余条目，手记和手填目标仍只留在当前档案',t=>{
  const db=local(t)
  const a=attempt('a',1)
  const goal={basis:'self',skill:'练习目标',finding:'练习问时间',evidence:'',
    provenance:{...a.provenance,source:'manual',id:'goal'}}
  const journal=attempt('e'.repeat(64),1)
  const incorrect={basis:'observed',provenance:{id:'partial'}}
  db.writePlan({...english,plan:profile(a,journal,goal,incorrect)})
  const record=db.reviseEvidence({language:'英语',revision:0,version:1,id:'a'})
  assert.deepEqual(record.plan.profile,[journal,goal])
  assert.deepEqual(db.history('英语'),{version:2,items:[]})
})

test('T8 删除共享记忆会同时撤下相关建议，各语言独立的课堂表现不丢失',t=>{
  const db=local(t)
  const {items:[entry]}=db.commit({revision:0,changes:[{op:'add',item:{kind:'goal',text:'出游',language:'英语',scope:'all'}}]})
  const a=attempt('class',1)
  const fromMemory=attempt('e'.repeat(64),1)
  for(const course of [english,japanese]) db.writePlan({...course,revision:1,plan:profile(a,fromMemory)})
  db.commit({revision:1,changes:[{op:'delete',id:entry.id}]})
  for(const {language} of [english,japanese]) {
    assert.equal(db.plan(language).plan,null)
    assert.deepEqual(db.history(language),{version:2,items:[a]})
  }
})

test('T10 同日和隔次表现按时间分页不重不漏，相关旧线索和不同帮助条件可在短结果中同时找到',t=>{
  const db=local(t)
  const rows=[attempt('a',1),{...attempt('b',5,'independent'),help:'未提示'},...Array.from({length:8},(_,n)=>
    ({...attempt('f'+n,6),skill:'阅读',finding:'阅读菜单',context:'去餐厅',evidence:'看懂一道菜名'}))]
  db.writePlan({...english,plan:profile(...rows)})
  const seen=[]
  let before
  do {
    const page=db.history(' 英语 ',{before,limit:3})
    assert(page.items.length<=3)
    seen.push(...ids(page))
    before=page.before
  } while(before && seen.length<=rows.length)
  assert.deepEqual(seen,rows.map(x=>x.provenance.id).reverse())
  assert.deepEqual(ids(db.history('英语',{limit:2,query:'花艺'})),['b','a'])
  assert.equal(db.history('英语',{limit:5,query:'今天想聊花艺课'}).items.length,5)
  assert.throws(()=>db.history('英语',{before:'lost'}),{status:409})
  for(const extra of [null,{limit:0},{limit:101},{limit:1.5},{before:[]},{query:42}]) {
    assert.throws(()=>db.history('英语',extra),{status:400})
  }
})
