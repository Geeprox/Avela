import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'
import {recall,lessonRecord,learningClues} from '../server/recall.mjs'
import {createProvider} from '../server/provider.mjs'
import {request} from '../server/planning.mjs'

const suggestion='先让我自己选怎么开头，再帮我接下去。'
const goal='想在出差时讲清楚临时变化'
const words='回信确认改期'
const english='英语',japanese='日语',french='法语'
const fact=(date,support='prompted')=>({skill:words,basis:'observed',support,
  finding:'确认了换时间的原因',evidence:'读了原信后回复对方',
  provenance:{source:'text',id:crypto.randomUUID(),at:date,...support==='prompted' && {afterHint:true}}})
const settings=language=>({language,intent:'learn',memoryRevision:0,messages:[],opening:true})

function classroom(t) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const scope=language=>({language,revision:db.snapshot().revision,version:db.plan(language).version})
  const write=(language,profile=[],method='试写简短的回信',extra={})=>
    db.writePlan({...scope(language),automatic:true,brief:'',plan:{method,profile},...extra})
  const change=op=>db.commit({revision:db.snapshot().revision,changes:[op]}).items[0]
  const share=()=>change({op:'adopt',language:english,version:db.plan(english).version,text:suggestion})
  const inputs=language=>recall(db.snapshot().items,settings(language))
  return {db,scope,change,write,share,inputs}
}
async function calls(language,items,prior) {
  const data=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const p=JSON.parse(body)
    const input=(p.session||p).input[0].content
    const row=p.session?input[0].text:input
    data.push(JSON.parse(row.slice(row.indexOf('{'))))
    return Response.json(p.session?{transport:{sdp:'answer'}}:{output:[
      {type:'message',role:'assistant',content:[{type:'output_text',text:'Hi.'}]}]})
  }})
  await api.chat(settings(language),'fixture',undefined,items,prior)
  await api.live({...settings(language),sdp:'sdp'},'fixture',undefined,items,prior)
  return data
}

test('T8 只收回日语的参考权限，其他语言的依据和本人更正保持隔离',async t=>{
  const {db,scope,write,share,change,inputs}=classroom(t)
  const origin=write(english,[fact('2026-03-01')])
  const {id}=share()
  const fr=write(french,[],suggestion)
  const jp=write(japanese,[{...fact('2026-03-04'),skill:'问清换乘时间'}],suggestion)
  const old=scope(japanese)
  assert.equal(inputs(japanese)[0].text,suggestion)
  assert(!JSON.stringify(inputs(japanese)).includes(words))
  const block={op:'excludeLanguage',id,language:japanese}
  assert.throws(()=>change({...block,language:english}),{status:409})
  assert.throws(()=>change({...block,language:''}),{status:400})
  change(block)
  assert.throws(()=>change(block),{status:409})
  assert.throws(()=>db.writePlan({...old,automatic:true,brief:'',plan:jp.plan}),{status:409})
  assert.deepEqual(db.plan(english),origin)
  assert.deepEqual(db.plan(french),fr)
  assert.equal(db.plan(japanese).plan,null)
  assert.equal(inputs(japanese).length,0)
  assert.equal(inputs(french)[0].text,suggestion)
  assert(!JSON.stringify(inputs(french)).includes(japanese))
  const local=lessonRecord(db,japanese,settings(japanese))
  assert(local.history.some(x=>x.skill==='问清换乘时间'))
  const snapshot=db.snapshot().items
  const recallData=learningClues('自己选',local,snapshot)
  const prepared=JSON.parse(request('plan','model','teacher',
    {...settings(japanese),memories:inputs(japanese)},local).payload.input[0].content)
  for(const data of [recallData,prepared,...await calls(japanese,snapshot,local)]) {
    assert(!JSON.stringify(data).includes(suggestion))
    assert(!JSON.stringify(data).includes(words))
  }
  change({op:'correct',id,text:'先读给我听。'})
  assert.deepEqual(inputs(japanese),[])
  assert.equal(inputs(french)[0].text,'先读给我听。')
  const saved=write(japanese,[],'先用日语自己想')
  change({op:'includeLanguage',language:japanese,id})
  assert.equal(inputs(japanese)[0].text,'先读给我听。')
  change(block)
  change({op:'localize',id})
  assert.deepEqual(db.plan(japanese),saved)
  assert(!db.snapshot().items[0].excludedLanguages)
  assert(!inputs(french).length)
  assert(!classroom(t).inputs(english).length)
})

test('T10 回到旧语言时带上本语言的使用条件，不能拿新的计划日期、另一门课或更正替代',async t=>{
  const {db,scope,write,inputs}=classroom(t)
  const first=fact('2026-01-05'),later=fact('2026-01-19','independent')
  write(english,[first])
  write(japanese,[{...fact('2026-02-01'),skill:'不相关的日语观察'}])
  write(english,[later],goal,{connections:[{beforeId:first.provenance.id,afterId:later.provenance.id,
    material:'changed',outcome:'met'}]})
  write(english,[],goal)
  const current=()=>lessonRecord(db,english,settings(english))
  const review=async()=>calls(english,inputs(english),current())
  for(const call of await review()) {
    const {recentUse:use,asOf}=call.longTerm
    assert.equal(use.latest.at,'2026-01-19')
    assert.equal(use.latest.outcome,'met')
    assert(use.previous.afterHint && use.previous.at==='2026-01-05')
    assert(Number.isFinite(Date.parse(asOf)))
    assert(!JSON.stringify(call).includes('不相关的日语观察'))
    assert(!JSON.stringify(call).includes(later.provenance.id))
  }
  db.reviseEvidence({...scope(english),id:later.provenance.id,correction:'刚才其实是照抄的。'})
  for(const call of await review()) assert.equal(call.longTerm.recentUse.latest.at,first.provenance.at)
  db.reviseEvidence({...scope(english),id:first.provenance.id})
  for(const call of await review()) assert(!call.longTerm?.recentUse)
})

test('T8 不分享其他语言的能力、时间或停用清单。已有全局意愿仍按本人许可使用',async t=>{
  const {db,write,share,change,inputs}=classroom(t)
  write(english,[fact('2026-01-01')])
  const {id}=share()
  change({op:'excludeLanguage',language:japanese,id})
  const budget='我每天只有一小段时间，日语优先，也想保持英语。'
  change({op:'add',item:{kind:'goal',scope:'all',language:english,text:budget}})
  for (const language of [japanese,french]) {
    const prior=lessonRecord(db,language,settings(language))
    for (const call of await calls(language,inputs(language),prior)) {
      assert.equal(JSON.stringify(call).includes(suggestion),language===french)
      assert(JSON.stringify(call).includes(budget))
      assert(!call.longTerm?.recentUse && !JSON.stringify(call).includes('excludedLanguages'))
    }
  }
})
