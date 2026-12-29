import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord,learningClues} from '../server/recall.mjs'
import {readReflection} from '../server/reflection.mjs'
import {request} from '../server/planning.mjs'
import {localDay} from '../web/schedule.js'

const language='英语'
const text='先准备日本旅行，英语只想保持聊天。'
const evidence='今天十五分钟，已经练过十二分钟日语了，还想用英语聊两句。'
const lesson={language,memoryRevision:0,intent:'learn',messages:[],memories:[]}
const zone='Asia/Shanghai'
const proposal={text,languages:['英语','日语'],minutes:15,spent:12,messageIndex:0,evidence}
const make=()=>({op:'prioritize',languages:proposal.languages,text,today:{zone,day:localDay(zone),minutes:15,spent:12}})
function fixture(t) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const change=(op,revision=db.snapshot().revision)=>db.commit({revision,changes:[op]})
  const read=(lang=language,extra={})=>lessonRecord(db,lang,{...lesson,...extra})
  return {change,read,db}
}

test('时间提议只来自本人的原话，直接说、切回中文和只聊、引用、角色台词分开',async t=>{
  const {db}=fixture(t)
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const format=JSON.parse(body).text.format
    assert(format.schema.required.includes('arrangement'))
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',
      text:JSON.stringify({proposals:[],arrangement:proposal})}]}]})
  }})
  const mine={role:'user',index:0,text:evidence,voice:true}
  const reply=await api.reflect({...lesson,messages:[mine]},'fixture')
  assert.equal(reply.arrangement.minutes,15)
  assert.deepEqual(reply.arrangement.languages,proposal.languages)
  assert(!db.snapshot().priority)
  const offer=(message=mine,arrangement=proposal,intent='learn')=>
    readReflection(JSON.stringify({proposals:[],arrangement}),{...lesson,intent,messages:[message]}).arrangement
  for (const item of [{...mine,role:'assistant'},{...mine,text:'我只是说打个比方。'},{...mine,rolePlay:true}]) assert(!offer(item))
  assert(!offer(mine,proposal,'free'))
  assert(!offer(mine,{...proposal,spent:-2}))
  assert(!offer(mine,{...proposal,messageIndex:5}))
  assert(!offer(mine,{...proposal,minutes:1e6}))
  assert.equal(offer(mine,{...proposal,spent:null}).spent,null)
})

test('只传同一人明确确认的总量，刷新、重试、换门语言不重复扣除，未知不推为零',async t=>{
  const {db,change,read}=fixture(t)
  const current=change(make())
  const saved=current.priority.today
  assert.equal(saved.remaining,3)
  assert(!saved.zone)
  assert(!read('法语').timePreference)
  assert(!fixture(t).read().timePreference)
  assert(!read(language,{intent:'free'}).timePreference)
  assert.deepEqual(read('日语').timePreference.today,saved)
  assert.throws(()=>change(make(),0),{status:409})
  const fact={basis:'observed',skill:'换乘',finding:'换乘成功',support:'independent',evidence:'重复目的地',
    provenance:{source:'voice',id:crypto.randomUUID(),at:new Date().toISOString()}}
  db.writePlan({language:'日语',revision:current.revision,version:0,automatic:true,brief:'',plan:{profile:[fact]}})
  const prior=read()
  assert(!JSON.stringify(prior).includes('换乘'))
  assert(!JSON.stringify(learningClues('日语',prior,[])).includes('旅行'))
  const inputs=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const data=JSON.parse(body),input=(data.session||data).input[0].content
    const content=data.session?input[0].text:input
    inputs.push(JSON.parse(content.slice(content.indexOf('{'))))
    return Response.json(data.session?{transport:{sdp:'answer'}}:{output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Hi.'}]}]})
  }})
  const body={...lesson,memoryRevision:current.revision,opening:true,elapsedSeconds:1000}
  await api.chat(body,'fixture',undefined,[],prior)
  await api.live({...body,sdp:'offer'},'fixture',undefined,[],prior)
  inputs.push(JSON.parse(request('scenario','model','teacher',lesson,prior).payload.input[0].content))
  assert.equal(inputs.length,3)
  for (const input of inputs) {
    assert.deepEqual(input.timePreference.today,saved)
    assert(!input.timePreference.languages)
    assert(!JSON.stringify(input).includes('换乘'))
  }
  const unknown=make()
  delete unknown.today.spent
  change(unknown)
  assert(!Object.hasOwn(read().timePreference.today,'remaining'))
  assert(!Object.hasOwn(read().timePreference.today,'spent'))
  const past=make()
  past.today.spent=21
  assert.equal(change(past).priority.today.remaining,0)
  change({op:'prioritize',languages:['英语'],text:'旅行结束，英语优先。'})
  assert(!read('日语').timePreference)
  assert(!read().timePreference.today)
  assert(db.plan('日语').plan.profile[0].finding==='换乘成功')
  assert(!change({op:'prioritize',languages:[],text:''}).priority)
})

test('按本人当地午夜过期。拒绝过期表单、伪造余量与非法时区，长期偏好独立保留',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-01-04T15:59:59Z')})
  const {db,change,read}=fixture(t)
  const op=make()
  for (const patch of [{remaining:40},{zone:'X/alice'},{minutes:1441},{spent:null}]) {
    assert.throws(()=>change({...op,today:{...op.today,...patch}}),{status:400})
  }
  assert.equal(change(op).priority.today.day,'2026-01-04')
  t.mock.timers.tick(2000)
  assert.equal(read().timePreference.text,text)
  assert(!read().timePreference.today)
  assert.throws(()=>change(op),{status:409})
  change({...make(),text:''})
  t.mock.timers.tick(86400000)
  assert(!db.snapshot().priority)
  assert(!read().timePreference)
})
