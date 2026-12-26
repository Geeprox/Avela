import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {test} from 'node:test'
import {createHistory} from '../server/history.mjs'
import {createMemory} from '../server/memory.mjs'

function classroom(t,language='英语',db=createMemory(':memory:')) {
  t.after(()=>db.close())
  const current=()=>db.plan(language)
  const scope=()=>({language,version:current().version,revision:0})
  const write=(profile,connections)=>db.writePlan({...scope(),brief:'能继续聊',automatic:true,plan:{profile},...connections && {connections}})
  return {db,scope,write,current}
}

function attempt(day,support,skill='追问经历') {
  return {basis:'observed',skill,support,finding:'追问同行者的经历',evidence:'根据课堂交流',
    context:'旅途中',help:support==='prompted'?'给开头':'未提示',reliability:'仅观察表达',
    provenance:{source:support==='prompted'?'text':'voice',id:randomUUID(),at:new Date(Date.UTC(2026,1,day)).toISOString()}}
}
const connect=(before,after,more={})=>({beforeId:before.provenance.id,afterId:after.provenance.id,
  material:'changed',outcome:'met',...more})
const unrelated=()=>Array.from({length:32},(_,i)=>attempt(i+20,'independent','约时间'+i))

test('T7/T10 两次课堂观察可跨普通课读回，不以新摘要改写原帮助和媒介',t=>{
  const {db,current,scope,write}=classroom(t)
  const before=attempt(1,'prompted'),after=attempt(8,'independent')
  write([before])
  const pair=connect(before,after,{before:'凭空改写原文',minutes:200})
  const stored=write([after],[pair])
  assert.deepEqual(stored.connections,[{before,after,material:'changed',outcome:'met'}])
  assert(!stored.plan.connections)
  write([{...after,support:'imitated'},...unrelated()],[connect(before,after,{outcome:'notYet'})])
  assert.deepEqual(current().connections,stored.connections)
  const history=db.history('英语',{query:'今天换一个话题',limit:24})
  assert(!history.candidate)
  assert(!history.items.some(x=>x.skill===before.skill))
  const changed=db.writePlan({...scope(),brief:'工作汇报',automatic:true,plan:null})
  assert.deepEqual(changed.connections,stored.connections)
  assert(!db.plan('日语').connections)
  assert(!classroom(t).current().connections)
})

test('T6 不以自述、记忆、双新、旧 ID、其他语言或矛盾关系证明新的独立表现',t=>{
  const {db,write,scope}=classroom(t)
  const before=attempt(1,'prompted'),other=attempt(2,'prompted')
  const self={...attempt(3,'prompted'),basis:'self'}
  const memo=attempt(4,'prompted')
  memo.provenance.origin='memory'
  const foreign=attempt(5,'independent')
  classroom(t,'日语',db).write([foreign])
  write([before,other,self,memo])
  for(const bad of [null,'坏数据',[null,{}],undefined]) {
    const {plan,connections}=db.writePlan({...scope(),brief:'能继续聊',automatic:true,plan:{profile:[],connections:[{bad:true}]},connections:bad})
    assert(!connections && !plan.connections)
  }
  const [a,b,c,d,e,f,g,h,i,j,k,l,m]=Array.from({length:13},()=>attempt(9,'independent'))
  const pair=connect(before,m)
  const saved=write([a,b,c,d,e,f,g,h,i,j,k,k,{...l,basis:'self'},m],[
    connect(self,a),connect(memo,b),connect(c,c),connect(d,e),connect(foreign,f),connect(other,before),
    connect(before,g),connect(other,g),connect(before,h,{material:'new'}),
    connect(before,i,{outcome:'fluent'}),connect(before,j),connect(before,j,{outcome:'notYet'}),
    connect(before,k),connect(before,l),pair
  ])
  assert.deepEqual(saved.connections,[{before,after:m,material:'changed',outcome:'met'}])
})

test('T8 撤回或更正任一端后关系消失。保留另一端并拒绝迟到结果',t=>{
  for (const eraseFirst of [true,false]) {
    const {db,current,scope,write}=classroom(t)
    const a=attempt(1,'prompted'),b=attempt(3,'independent')
    write([a])
    write([b],[connect(a,b)])
    write([])
    const stale=scope()
    const [remove,keep]=eraseFirst?[a,b]:[b,a]
    db.reviseEvidence({...scope(),id:remove.provenance.id,...eraseFirst && {correction:'我当时照着示范说。'}})
    assert(!current().connections)
    assert(!db.history('英语',{query:'追问'}).candidate)
    assert(db.history('英语').items.some(x=>x.provenance.id===keep.provenance.id))
    for (const value of [stale,scope()]) assert.throws(()=>db.writePlan({...value,brief:'能继续聊',automatic:true,
      plan:{profile:[remove]},connections:[connect(a,b)]}),{status:409})
    db.forgetPlan(scope())
    assert.deepEqual(db.history('英语').items,[])
  }
})

test('T10 旧档案中同一能力的不同帮助可作为未确认线索，不成为已记录的关系',t=>{
  const {db,write,current}=classroom(t)
  const a=attempt(1,'prompted'),b=attempt(4,'independent')
  const c=attempt(5,'independent','表达关心'),d=attempt(6,'imitated','表达关心')
  write([a]);write([b]);write([c]);write([d])
  write([attempt(7,'unknown'),...unrelated()])
  const history=db.history('英语',{query:'新话题',limit:24})
  assert.equal(history.items.length,24)
  assert.deepEqual(history.candidate,{before:c,after:d,material:'unsure',outcome:'unclear',candidate:true})
  const earlier=db.history('英语',{query:'追问经历',limit:1})
  assert.deepEqual(earlier.candidate,{before:a,after:b,material:'unsure',outcome:'unclear',candidate:true})
  assert(!db.history('英语').candidate && !db.history('日语',{query:''}).candidate)
  assert(!current().connections)
})

test('T8 旧版清除也会移除关系，重开只读最近四对',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec("CREATE TABLE plans (language TEXT PRIMARY KEY,version INTEGER,brief TEXT,automatic INTEGER,plan TEXT);"+
    "INSERT INTO plans VALUES ('英语',1,'聊天',1,NULL)")
  const open=()=>createHistory(db,()=>assert.fail('unexpected input'))
  const history=open(),before=attempt(1,'prompted')
  history.remember('英语',{profile:[before]})
  const ids=[]
  for (let i=2;i<=7;i++) {
    const after=attempt(i,'independent')
    ids.unshift(after.provenance.id)
    history.remember('英语',{profile:[after]},new Map(),[connect(before,after)])
  }
  assert.deepEqual(open().connections('英语').map(x=>x.after.provenance.id),ids.slice(0,4))
  db.exec("UPDATE plans SET version=2,brief='',automatic=0,plan=NULL WHERE language='英语'")
  assert.deepEqual(open().connections('英语'),[])
})
