import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord} from '../server/recall.mjs'

const language='英语'
function observation(id,day,fields={}) {
  return {basis:'observed',skill:'约时间',finding:'报出了日期',evidence:'写出下周可用的时间',
    support:'independent',provenance:{id,source:'text',at:new Date(Date.UTC(2026,0,day)).toISOString()},...fields}
}
const first=observation('concert',1,{skill:'接话',finding:'问起乐队的近况',support:'prompted',
  context:'谈起音乐节',help:'老师给了半句开头',evidence:'接着开头写出了问题',reliability:'只见文字'})
const other=observation('detour',2,{skill:'澄清',finding:'没能说明改道的原因',support:'unknown',
  context:'对方没听懂',help:'未记录',evidence:'又讲了一遍改道的时间',reliability:'只有转写',
  provenance:{id:'detour',source:'voice',at:'2026-01-02T00:00:00.000Z'}})
const newer=Array.from({length:24},(_,i)=>observation('date'+i,i+10))
const judgment={skill:'补充细节',assessment:'能接着对方的话补充信息',scope:'待核实',probe:'没有提示能否说清？',
  supports:['concert'],counterexamples:['detour']}

function classroom(t,language='英语',db=createMemory(':memory:')) {
  t.after(()=>db.close())
  const scope=()=>({language,version:db.plan(language).version,revision:0})
  const write=(profile,fields={})=>db.writePlan({...scope(),brief:'',automatic:true,plan:{profile,...fields}})
  const read=(lesson={})=>lessonRecord(db,language,{intent:'learn',...lesson})
  return {db,write,read,scope}
}

test('T6/T7 旧判断的支持和反例在近期窗口外，复访仍能核对原帮助、媒介和条件',t=>{
  const {db,write,read}=classroom(t)
  write([first,other,...newer])
  write([])
  assert.deepEqual(read().history,newer.toReversed())
  const saved=write([],{insights:[judgment]})
  const {history}=read()
  assert.equal(history.length,24)
  assert.deepEqual(history.filter(item=>item.skill!=='约时间'),[other,first])
  assert.deepEqual(history[0],newer.at(-1))
  assert.deepEqual(db.history(language,{limit:2}).items,newer.slice(-2).toReversed())
  assert.deepEqual(saved.linkedEvidence,[first,other].map(({finding,provenance})=>({finding,provenance:{id:provenance.id}})))
})

test('T6 画像中已有的依据也命中查找时，只保留一次，反例仍能从历史取回',t=>{
  const {write,read}=classroom(t)
  write([first,other,...newer])
  write([first],{insights:[judgment]})
  const {plan,history}=read({query:'音乐节'})
  assert.deepEqual(plan.profile,[first])
  assert.deepEqual(history.filter(item=>item.skill!=='约时间'),[other])
})

test('T6 自述可供查找，但不能代替观察成为旧判断的反例',t=>{
  const {write,read}=classroom(t)
  write([first,{...other,basis:'self'},...newer])
  write([],{insights:[judgment]})
  const {plan,history}=read()
  assert(!plan.insights)
  assert.deepEqual(history,newer.toReversed())
  assert.equal(read({query:'改道'}).history.at(-1).basis,'self')
})

test('T7 多条旧判断竞争时，保留正反例、本人更正、最近表现和本次话题',t=>{
  const {db,write,read,scope}=classroom(t)
  const correction='我那次是在念同事的笔记'
  const past=Array.from({length:24},(_,i)=>observation('past'+i,i-30))
  const topic=observation('topic',3,{finding:'说明了帆船比赛的规则'})
  write([observation('mistake',1),first,other,topic,...past])
  db.reviseEvidence({...scope(),id:'mistake',correction})
  const recent=observation('latest',1,{provenance:{...first.provenance,id:'latest',at:new Date(Date.now()+1000).toISOString()}})
  write([...newer,recent])
  const successes=past.map(({provenance})=>({...judgment,supports:[provenance.id],counterexamples:[]}))
  write([],{insights:[...successes,judgment]})
  const {history}=read({query:'帆船'})
  assert.equal(history.length,24)
  assert.equal(history.find(item=>item.provenance.origin==='correction')?.finding,correction)
  for (const item of [first,other,topic,recent]) assert(history.some(x=>x.provenance.id===item.provenance.id),item.provenance.id)
})

test('T7 本人未提供新话题时，具体目标可找回窗口外的旧表现',t=>{
  const {write,read}=classroom(t)
  write([first,...newer])
  write([],{destination:'谈谈音乐节'})
  assert.deepEqual(read().history.at(-1),first)
})

test('T8 同名依据按本人和语言取回，撤回一端后无法再用旧判断',t=>{
  const a=classroom(t),japanese=classroom(t,'日语',a.db),b=classroom(t)
  for (const [room,label] of [[a,'甲英语'],[japanese,'甲日语'],[b,'乙英语']]) {
    room.write([{...first,finding:label},other,...newer])
    room.write([],{insights:[judgment]})
  }
  const source=room=>room.read().history.find(x=>x.provenance.id==='concert')?.finding
  assert.equal(source(a),'甲英语')
  assert.deepEqual(a.read({intent:'free'}),{language,version:a.scope().version})
  const previous=a.scope()
  a.db.reviseEvidence({...previous,id:'concert'})
  const revoked=a.read({query:'甲英语'})
  assert(!revoked.plan?.insights && !revoked.linkedEvidence)
  assert(!JSON.stringify(revoked).includes('甲英语'))
  assert.throws(()=>a.db.writePlan({...previous,brief:'',automatic:true,plan:{profile:[],insights:[judgment]}}),{status:409})
  a.write([],{insights:[judgment]})
  const after=a.read({query:'甲英语'})
  assert(!after.plan.insights && !after.linkedEvidence)
  assert(!JSON.stringify(after).includes('甲英语'))
  assert.equal(source(japanese),'甲日语')
  assert.equal(source(b),'乙英语')
})
