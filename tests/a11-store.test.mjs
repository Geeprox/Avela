import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {test} from 'node:test'
import {createMemory} from '../server/memory.mjs'
import {createHistory} from '../server/history.mjs'
import {createStudies} from '../server/studies.mjs'

const proposal={question:'怎么才能接着问？',methods:['听一句示范','等一等'],check:'遇到不熟的人也能追问',burden:'多花几分钟'}
const [demo,wait]=proposal.methods

function setup(t,language='英语',db=createMemory(':memory:')) {
  t.after(()=>db.close())
  const current=()=>db.plan(language)
  const scope=()=>({language,version:current().version,revision:db.snapshot().revision})
  const write=(profile=[],studyChange,studyId=current().study?.id,extra={})=>
    db.writePlan({...scope(),brief:'和邻居闲聊',automatic:true,plan:{profile,focus:'普通学习目标'},studyChange,studyId,...extra})
  const action=(action,check,overrides={})=>db.changeStudy({...scope(),id:current().study?.id,action,check,...overrides})
  const propose=()=>write([],{proposal})
  const start=()=>{propose();return action('accept').study}
  return {db,write,current,scope,action,start,propose}
}

function attempt(basis='observed',support='prompted') {
  const fact={skill:'追问',basis,finding:basis==='self'?'更喜欢先听':'追问了费用',evidence:'补全问题',
    provenance:{source:'text',id:randomUUID(),at:new Date().toISOString()}}
  if (basis==='observed') fact.support=support
  return fact
}

const trial=(fact,method=demo)=>({method,sourceId:fact.provenance.id,effort:'练了一次'})
function check(source,more={}) {
  const at=new Date(Date.parse(source.provenance.at)+65000).toISOString()
  return {id:randomUUID(),sourceId:source.provenance.id,at,elapsedMs:8713,place:'工作室',partner:'画家',skill:'询问花费',
    status:'independent',help:'none',material:'new',openingKey:randomUUID().replaceAll('-','').repeat(2),...more}
}

test('T9 提议本身不能记录比较。普通备课保留当前比较，暂停或重新同意后旧权限失效',t=>{
  const {db,write,action,current,scope,propose}=setup(t)
  const p=propose().study
  assert.equal(p.status,'proposed')
  const a=attempt()
  assert.deepEqual(write([a],{trials:[trial(a)]}).study.trials,[])
  assert.throws(()=>action('save',check(a)),{status:409})
  const active=action('accept').study
  assert.notEqual(active.id,p.id)
  assert.equal(active.status,'active')
  assert.deepEqual(write().study,active)
  assert.deepEqual(write([],{proposal:{...proposal,methods:['甲','乙']}}).study,active)
  const before=scope()
  const paused=action('pause').study
  assert.equal(paused.status,'paused')
  assert.notEqual(paused.id,active.id)
  assert.throws(()=>db.writePlan({...before,brief:'迟到的请求',automatic:true,plan:null}),{status:409})
  assert.throws(()=>action('resume',undefined,{id:active.id}),{status:409})
  const resumed=action('resume').study
  assert.notEqual(resumed.id,paused.id)
  assert.equal(resumed.status,'active')
  const b=attempt()
  assert.deepEqual(write([b],{trials:[trial(b)]},active.id).study.trials,[])
  assert.deepEqual(write([a],{trials:[trial(a)]},resumed.id).study.trials,[])
  const beforePlan=current().plan
  assert(!action('discard').study)
  assert.deepEqual(current().plan,beforePlan)
  assert.deepEqual(db.history('英语').items.length,2)
})

test('T9 只接受本次已确认的实际表现和本人自述。同一发言不可分到两个方法',t=>{
  const {write,start}=setup(t)
  start()
  const a=attempt(),b=attempt('self'),memo=attempt(),c=attempt(),d=attempt(),e=attempt(),f=attempt()
  memo.provenance.origin='memory'
  const saved=write([a,b,memo,c,d,e,f,{...e,basis:'self'}],{trials:[
    {...trial(a),reflectionId:b.provenance.id},trial(a),trial(memo),trial(c,'新练法'),trial(d),trial(d,wait),
    trial(e),trial(b),{...trial(f),reflectionId:'无效'},trial(attempt())
  ]})
  const group=saved.study.trials
  assert.equal(group[0].sourceId,a.provenance.id)
  assert.deepEqual(group[0].source,a)
  assert.deepEqual(group[0].reflection,b)
  assert.equal(group.filter(x=>x.sourceId===a.provenance.id).length,1)
  for (const item of group) {
    assert([a,f].some(x=>x.provenance.id===item.sourceId))
    if (item.sourceId===f.provenance.id) assert(!item.reflection)
  }
  assert.deepEqual(write().study,saved.study)
})

test('T9/T10 实际间隔由来源计算，提示、污染、重复、无机会与未达成分别保留',t=>{
  const {action,start,write,current}=setup(t)
  start()
  const a=attempt()
  write([a],{trials:[trial(a)]})
  const original=check(a,{gapMs:2,answer:'原始作答',note:'一开始紧张'})
  const result=action('save',original).study.checks[0]
  assert.equal(result.status,'independent')
  assert.equal(result.gapMs,65000)
  assert(!Object.hasOwn(result,'answer'))
  assert.equal(result.note,original.note)
  assert.throws(()=>action('save',original),{status:409})
  for (const change of [{help:'prompted'},{help:'imitated'},{material:'familiar'},{material:'unsure'},
      {material:'interference'},{help:'interrupted'},{openingKey:result.openingKey}]) {
    const outcome=action('save',check(a,change)).study.checks.at(-1)
    assert.notEqual(outcome.status,'independent')
  }
  for (const status of ['notYet','unobserved','invalid']) {
    assert.equal(action('save',check(a,{status})).study.checks.at(-1).status,status)
  }
  const saved=current()
  for (const change of [{at:'2021-01-01T00:00:00.000Z'},{at:'无效'},{note:'a'.repeat(201)},{status:'unknown'},
      {material:'best'},{elapsedMs:-1},{openingKey:'任意'}, {sourceId:randomUUID()}])
    assert.throws(()=>action('save',check(a,change)))
  assert.deepEqual(current(),saved)
  assert.deepEqual(action('pause').study.checks,saved.study.checks)
  assert.throws(()=>action('save',check(a)),{status:409})
})

test('T8 仅撤回有关证据，旧结论、感受与复试无法通过新计划恢复',t=>{
  const {db,start,write,action,current,scope}=setup(t)
  start()
  const a=attempt(),b=attempt('self'),c=attempt()
  write([a,b,c],{trials:[{...trial(a),reflectionId:b.provenance.id},trial(c,wait)]})
  action('save',check(a,{note:'已撤销的复试'}))
  write()
  db.reviseEvidence({...scope(),id:a.provenance.id,correction:'我当时是在照读。'})
  assert(!JSON.stringify(current().study).includes(a.provenance.id))
  assert(!JSON.stringify(current().study).includes(b.provenance.id))
  assert(!JSON.stringify(current().study).includes('已撤销的复试'))
  assert.deepEqual(current().study.trials.map(x=>x.sourceId),[c.provenance.id])
  assert.throws(()=>action('save',check(a)),{status:409})
  db.forgetPlan(scope())
  assert(!current().study)
})

test('T8 单独撤回感受后仍可验证原来的表现，暂停与同意须校验当前版本和记忆范围',t=>{
  const {db,start,write,action,current,scope}=setup(t)
  start()
  const a=attempt(),b=attempt('self')
  write([a,b],{trials:[{...trial(a),reflectionId:b.provenance.id}]})
  const older=scope()
  const record=db.reviseEvidence({...scope(),id:b.provenance.id})
  assert(!JSON.stringify(record).includes(b.provenance.id))
  assert(!record.study.trials[0].reflection)
  assert.equal(record.study.trials[0].effort,'')
  assert.throws(()=>action('pause',undefined,older),{status:409})
  assert.throws(()=>action('pause',undefined,{revision:1}),{status:409})
  assert.deepEqual(current(),record)
  assert.equal(action('save',check(a)).study.checks.length,1)
})

test('比较只引用原有记录，旧版本清除档案后无法重现比较',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec("CREATE TABLE plans (language TEXT PRIMARY KEY,version INTEGER,brief TEXT,automatic INTEGER,plan TEXT);"+
    "INSERT INTO plans VALUES ('英语',1,'聊天',1,NULL)")
  const reject=()=>assert.fail('unexpected request')
  const history=createHistory(db,reject)
  const store=createStudies(db,history,reject)
  const a=attempt(),fresh=new Map()
  history.remember('英语',{profile:[a]},fresh)
  const offered=store.learn(undefined,undefined,{proposal},fresh)
  const allowed=store.change(offered,{action:'accept',id:offered.id})
  const active=store.learn(allowed,allowed.id,{trials:[trial(a)]},fresh)
  store.save('英语',1,active)
  assert.equal(store.read('英语',1).trials[0].source.finding,a.finding)
  assert(!db.prepare('SELECT details FROM studies').get().details.includes(a.finding))
  db.exec("UPDATE plans SET version=2,brief='',automatic=0,plan=NULL WHERE language='英语'")
  assert.equal(db.prepare('SELECT count(*) AS n FROM studies').get().n,0)
  assert(!store.read('英语',2))
})

test('T8 换语言、换人、修改目标和教师记忆不保留无效比较',t=>{
  const {db,start,write,current}=setup(t)
  const japanese=setup(t,'日语',db)
  const other=setup(t)
  const a=start(),b=japanese.start(),c=other.start()
  assert.throws(()=>other.action('pause',undefined,{id:a.id}),{status:409})
  assert.throws(()=>japanese.action('pause',undefined,{id:a.id}),{status:409})
  japanese.write([],undefined,undefined,{brief:'新目标',plan:null})
  assert(!japanese.current().study)
  assert.deepEqual(current().study,a)
  const {items:[memo]}=db.commit({revision:0,changes:[{op:'add',item:{language:'英语',kind:'goal',text:'出游'}}]})
  db.commit({revision:1,changes:[{op:'delete',id:memo.id}]})
  assert(!current().study)
  assert.deepEqual(other.current().study,c)
  assert.notEqual(a.id,b.id)
  assert.equal(write().plan.focus,'普通学习目标')
})

test('旧版没有出处的观察或异常提案不能污染正常备课',t=>{
  const {write}=setup(t)
  for(const change of [null,{}, {trials:[null]}, {proposal:{...proposal,methods:['重复','重复']}},
      {proposal:{...proposal,question:''}},{proposal:{...proposal,methods:['单项']}}]) {
    const saved=write([],change,undefined,{plan:{focus:'普通课',comparison:{observations:'流利度更好'},studyChange:{proposal}}})
    assert.deepEqual(saved.plan,{focus:'普通课'})
    assert(!saved.study)
  }
})
