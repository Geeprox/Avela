import {test} from 'node:test'
import assert from 'node:assert/strict'
import {request,guidance} from '../server/planning.mjs'

const language='英语'
const draft={decision:'revise',destination:'听懂细节，接着问',focus:'一起聊球赛',method:'',assessment:'',adjustment:'',
  next:'',profile:[],course:[],milestones:[],today:null,scene:null}
const before={basis:'observed',skill:'追问动机',finding:'借助句首询问同伴为何开始看球',evidence:'文字中提出问题',
  support:'prompted',context:'赛后和邻居聊天',help:'给了一句开头',reliability:'只看到文字输入',
  provenance:{id:crypto.randomUUID(),source:'text',at:'2025-01-01T10:00:00Z'}}
const after={...before,finding:'直接问到学习画画的原因',support:'independent',help:'未见提示',
  context:'和搭档谈起兴趣',reliability:'只有转写',
  provenance:{id:crypto.randomUUID(),source:'voice',at:'2025-02-01T10:00:00Z'}}
const prior={language,plan:{...draft,profile:[before]}}
const answer={role:'user',text:'What got you into pottery?',turnId:crypto.randomUUID(),index:37}
const observed={basis:'observed',ref:'message:37',skill:'了解兴趣',finding:'问及学习陶艺的原因',evidence:'文字提问',probe:'',support:'independent'}
const link={earlierRef:'previous:0',currentRef:'message:37',material:'changed',outcome:'met'}
const pair={before,after,material:'changed',outcome:'met'}

function prepare(record=prior,input={}) {
  const {payload,read}=request('plan','test','teacher',{language,intent:'learn',memories:[],messages:[answer],...input},record)
  return {data:JSON.parse(payload.input[0].content),schema:payload.text.format.schema.properties,
    read:overrides=>read(JSON.stringify({...draft,profile:[observed],connections:[link],...overrides}))}
}

test('T7/T10 普通课观察到新表现时可以只记事实、改教法或保留原状',()=>{
  const {schema,data,read}=prepare()
  assert(schema.connections && !schema.trials && !schema.proposal)
  for (const id of [before.provenance.id,answer.turnId]) assert(!JSON.stringify({schema,data}).includes(id))
  for (const decision of ['note','revise']) {
    const result=read({decision,focus:'听听搭档接下来怎么说'})
    assert.deepEqual(result.connections,[{beforeId:before.provenance.id,afterId:answer.turnId,material:'changed',outcome:'met'}])
    assert.equal(result.focus,decision==='note'?draft.focus:'听听搭档接下来怎么说')
  }
  assert.equal(read({decision:'keep'}),prior.plan)
  assert(!read({connections:[]}).connections)
  const limited=read({profile:[{...observed,support:'prompted'}],connections:[{...link,material:'repeated',outcome:'notYet'}]})
  assert.equal(limited.connections[0].material,'repeated')
  assert.equal(limited.connections[0].outcome,'notYet')
  assert.equal(limited.profile[0].support,'prompted')
})

test('T6/T8 临时关联只能使用同语言旧表现和新发言，坏引用不影响课程',()=>{
  const {read}=prepare()
  for (const invalid of [null,{}, {...link,earlierRef:'message:37'},{...link,currentRef:'previous:0'},
    {...link,currentRef:'message:0'},{...link,earlierRef:'memory:0'}, {...link,outcome:'invented'}, {...link,material:'unseen'}]) {
    const plan=read({connections:[invalid]})
    assert(!plan.connections)
    assert.equal(plan.focus,draft.focus)
  }
  assert(!read({profile:[{...observed,basis:'self'}]}).connections)
  assert(!read({profile:[observed,{...observed,support:'prompted'}]}).connections)
  assert(!read({connections:[link,{...link,outcome:'notYet'}]}).connections)
  for (const old of [{...before,basis:'self'}, {...before,provenance:{...before.provenance,origin:'memory'}},
    {...before,provenance:{...before.provenance,source:'manual'}}]) {
    const entry=prepare({plan:{...draft,profile:[old]}})
    assert(!entry.schema.connections && !entry.read().connections)
  }
  const other=prepare({...prior,language:'日语'})
  assert(!other.schema.connections && !other.read().connections)
  assert(!JSON.stringify(other.data).includes(before.finding))
  for (const msg of [{...answer,text:'今度、京都に行きます。'},{...answer,contextOnly:true},
    {...answer,text:'I can speak English.'},{...answer,role:'assistant'}])
    assert(!prepare(prior,{messages:[msg]}).schema.connections)
})

test('T6 同课反复整理、无稳定发言标识、示范复述和缺失上下文不能产生新旧关联',()=>{
  for (const messages of [[{...answer,turnId:undefined}],[{...answer,turnId:before.provenance.id}],
    [{...answer,index:31,turnId:before.provenance.id},answer],[{...answer,index:32},answer],
    [{...answer,gapBefore:true}],[{role:'assistant',text:answer.text},answer]]) {
    const entry=prepare(prior,{messages})
    assert(!entry.schema.connections)
    assert(!entry.read({profile:[{...observed,support:'unknown'}]}).connections)
  }
  for (const intent of ['free',undefined]) {
    const entry=prepare(prior,{intent})
    assert(!entry.schema.connections && !entry.read().connections)
  }
})

test('T10 窗口外的两次表现完整回到教师输入，备课可引用，旧档案的推测不作定论',()=>{
  const record={language,connections:[pair]}
  const projected=guidance(record)?.connections?.[0]
  assert(projected)
  for(const side of ['before','after']) {
    const {skill,finding,evidence,support,context,help,reliability,provenance:{source,at}}=pair[side]
    assert.deepEqual(projected[side],{skill,finding,evidence,support,context,help,reliability,provenance:{source,at}})
  }
  const {data,read}=prepare(record)
  assert.deepEqual(data.previous.connections,[projected])
  assert.equal(data.previous.history.length,2)
  const found=data.previous.history.find(item=>item.finding===after.finding)
  const plan=read({connections:[{...link,earlierRef:found.ref}]})
  assert.equal(plan.connections[0].beforeId,after.provenance.id)
  assert.equal(plan.connections[0].afterId,answer.turnId)
  const combined=prepare({...prior,history:[after,before],connections:[pair]})
  assert.equal(combined.data.previous.history.length,1)
  for(const fact of [before,after]) assert(!JSON.stringify(data).includes(fact.provenance.id))
  const possible=guidance({connections:[{...pair,candidate:true}]}).connections[0]
  assert(possible.candidate && possible.material==='unsure' && possible.outcome==='unclear')
  assert(!guidance({connections:[{...pair,after:null}]}))
})

test('T8/T9 旧档案的课堂依据仍可使用，手记、试验里已经记录过的发言不能当成新表现',()=>{
  const old={...before,provenance:{...before.provenance,id:'legacy-turn'}}
  const record={language,plan:{...draft,profile:[old]}}
  const entry=prepare(record)
  assert.equal(entry.read().connections?.[0].beforeId,old.provenance.id)
  assert(!JSON.stringify(entry.data).includes(old.provenance.id))
  const fromJournal={...old,provenance:{...old.provenance,id:'a'.repeat(64)}}
  assert(!prepare({plan:{profile:[fromJournal]}}).schema.connections)
  const reused=prepare({...prior,study:{trials:[{sourceId:answer.turnId}]}})
  assert(!reused.schema.connections && !reused.read().connections)
  assert(!guidance({connections:{before,after}}))
})
