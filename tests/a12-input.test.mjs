import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createProvider} from '../server/provider.mjs'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord,learningClues,recall} from '../server/recall.mjs'

const fact=(skill,support,days,finding)=>({basis:'observed',skill,support,finding,
  help:support==='prompted'?'看了问句开头':'自己组织',context:days===8?'公园':'画廊',
  evidence:'老师对这段文字的摘要',reliability:'只看到文字',
  provenance:{source:'text',id:crypto.randomUUID(),at:new Date(Date.now()-days*86400000).toISOString()}})
const first=fact('自然追问','prompted',8,'问到公园跑步同伴的出发时间')
const later=fact('自然追问','independent',2,'问起朋友第一次逛画廊的感受')
const pair={before:first,after:later,material:'changed',outcome:'met'}
const user={language:'英语',intent:'learn',memoryRevision:0}
test('久远的话题重新出现时，能随关键词带回整个对照，撤回后不再作为一组出现',t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  let version=0
  function save(item,old) {
    const connections=old?[{beforeId:old.provenance.id,afterId:item.provenance.id,material:'changed',outcome:'met'}]:[]
    db.writePlan({language:'英语',version:version++,revision:0,brief:'',automatic:true,plan:{profile:[item]},connections})
  }
  save(first)
  save(later,first)
  for (let n=0;n<6;n++) {
    const f=fact('点菜','prompted',1,'询问价格')
    save(f)
    save(fact('点菜','independent',0,'问了总价'),f)
  }
  assert.equal(db.plan('英语').connections.length,4)
  assert(!JSON.stringify(db.plan('英语')).includes(first.finding))
  const read=()=>lessonRecord(db,'英语',{...user,query:'上次聊跑步'})
  assert.deepEqual(read().connections[0],pair)
  assert.equal(read().connections.length,4)
  assert(JSON.stringify(learningClues('跑步',read(),[])).includes(later.finding))
  db.reviseEvidence({language:'英语',revision:0,version,id:first.provenance.id})
  assert(!JSON.stringify(read().connections).includes(later.finding))
})
function provider() {
  const calls=[]
  const client=createProvider({fetchImpl:async(_,req)=>{
    const payload=JSON.parse(req.body)
    const content=(payload.session||payload).input[0].content
    const raw=typeof content==='string'?content:content[0].text
    calls.push(JSON.parse(raw.slice(raw.indexOf('{'))))
    if (payload.session) return Response.json({transport:{sdp:'answer'}})
    const text=payload.text?.format?.name==='avela_plan' ? '{"decision":"keep"}':'yes'
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  return {calls,client}
}

test('普通课旧记录，两次不同帮助在窗口外也能一起供 Elena 核对，不能凭同名能力定性',async t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  let version=0
  const save=item=>db.writePlan({language:'英语',version:version++,revision:0,brief:'',automatic:true,plan:{profile:[item]}})
  save(first)
  save(later)
  for(let n=0;n<32;n++) save(fact('晚餐邀约','independent',1,'回应一个邀请'))
  const prior=lessonRecord(db,'英语',user)
  const {calls,client}=provider()
  await client.chat({...user,opening:true},'key',undefined,[],prior)
  await client.live({...user,sdp:'offer'},'key',undefined,[],prior)
  for(const {longTerm} of calls) {
    const hint=longTerm.connections?.[0]
    assert.equal(hint?.candidate,true)
    assert.equal(hint.before.finding,first.finding)
    assert.equal(hint.after.finding,later.finding)
    assert.equal(hint.outcome,'unclear')
    assert.equal(hint.material,'unsure')
    assert.equal(longTerm.history.filter(x=>x.skill==='晚餐邀约').length,1)
  }
  db.reviseEvidence({language:'英语',revision:0,version,id:first.provenance.id})
  assert(!lessonRecord(db,'英语',user).connections?.length)
})

test('真实请求先保留本人更正，成对给出两次条件和时间，不送标识，不混入免评估聊天',async()=>{
  const {calls,client}=provider()
  const plan={profile:[{...first,basis:'self',finding:'我想问但担心失礼',provenance:{
    id:crypto.randomUUID(),origin:'correction',source:'manual',at:first.provenance.at}}],
    focus:'今日重点',today:{title:'温习'.repeat(1200)},course:[{title:'今天先练'.repeat(700)}]}
  const prior={language:'英语',plan,connections:[pair],history:[fact('回应','prompted',1,'简单回应')]}
  const body={...user,messages:[{role:'user',text:'今晚我想聊点轻松的'}]}
  await client.live({...body,sdp:'offer'},'key',undefined,[],prior)
  await client.chat(body,'key',undefined,[],prior)
  for(const {longTerm} of calls) {
    assert.equal(longTerm.correction.finding,plan.profile[0].finding)
    const value=longTerm.connections?.[0]
    assert.equal(value?.before.support,'prompted')
    assert.equal(value.after.support,'independent')
    assert.equal(value.after.provenance.at,later.provenance.at)
    assert.equal(value.material,'changed')
    assert.equal(value.outcome,'met')
    assert(!JSON.stringify(longTerm).includes(first.provenance.id))
  }
  await client.chat({...body,intent:'free'},'key',undefined,[],prior)
  assert(!calls.at(-1).longTerm)
  const reply=learningClues('跑步',prior,[])
  assert(JSON.stringify(reply).includes(later.finding))
  assert(!JSON.stringify(reply).includes(first.provenance.id))
  assert(!JSON.stringify(learningClues('烹饪',prior,[])).includes(later.finding))
})

test('给另一门语言参考时只带本人允许的教法说明，紧张的 Live 上下文不会被别的记忆挤占',async()=>{
  const {calls,client}=provider()
  const approved={id:'source-id',language:'英语',kind:'strategy',scope:'all',text:'我想先说完，卡住再给开头',
    source:'manual',next:'仅在英语里给出的后续内容',evidence:'原句',updatedAt:first.provenance.at}
  const filler=Array.from({length:20},(_,i)=>({language:'日语',kind:'goal',scope:'language',text:'开口'.repeat(240)+i}))
  const input={...user,language:'日语',sdp:'offer',messages:[{role:'user',text:'接上次的地方继续。'}]}
  const items=[...filler,{...approved,scope:'language',text:'仅限英语'},approved]
  const pool=recall(items,input)
  await client.live(input,'key',undefined,pool,{language:'日语',plan:{focus:'谈谈感兴趣的事',
    course:Array.from({length:50},()=>({title:'想试试'.repeat(24)}))}})
  await client.chat(input,'key',undefined,pool)
  await client.plan(input,'key',undefined,pool)
  for(const payload of [...calls,learningClues('开头',{language:'日语'},items)]) {
    const content=JSON.stringify(payload)
    assert(content.includes(approved.text))
    for(const secret of [approved.id,approved.next,approved.evidence,'仅限英语']) assert(!content.includes(secret))
  }
  await client.chat({...input,intent:'free'},'key',undefined,pool)
  assert(!JSON.stringify(calls.at(-1)).includes(approved.text))
  await client.live(input,'key',undefined,pool,{language:'英语',connections:[pair]})
  assert(!JSON.stringify(calls.at(-1)).includes(later.finding))
})
