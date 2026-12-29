import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord,learningClues} from '../server/recall.mjs'
import {request,guidance} from '../server/planning.mjs'
import {createProvider} from '../server/provider.mjs'

const language='英语',goal='旅行时能闲聊'
const lesson={language,goal,intent:'learn',memoryRevision:0,opening:true,messages:[],memories:[]}

function archive(t,missed=false,fork=false) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const ids=[]
  const scope=()=>({language,revision:db.snapshot().revision,version:db.plan(language).version})
  const read=(extra={})=>lessonRecord(db,language,{...lesson,...extra})
  for(let i=0;i<9;i++) {
    const id=crypto.randomUUID(),help=i===0 || i===2 || missed && i===8
    const item={skill:i===8?'接住对方的回答':'旅行闲聊',basis:'observed',
      support:help?'prompted':'independent',finding:i===2?'写信时漏掉了新的时间':
        missed && i===8?'听漏了目的地':'接着说了自己的打算',evidence:'对方临时改了行程',
      provenance:{source:i===2?'text':'voice',id,at:'2025-'+(i===8?'11':'02')+'-0'+(i+1),...help && {afterHint:true}}}
    db.writePlan({...scope(),automatic:true,brief:'',plan:{destination:goal,profile:[item]},
      ...i && {connections:[{beforeId:ids[fork?0:i-1],afterId:id,material:'changed',outcome:i===2 || missed && i===8?'notYet':'met'}]}})
    ids.push(id)
  }
  return {db,ids,read,scope}
}

test('同一个愿望，在自动备课、长期改课、查找依据和开口时都能带回不同的变化与旧反例',async t=>{
  for(const missed of [false,true]) {
    const {read,ids}=archive(t,missed,missed)
    const prior=read()
    const warm=JSON.parse(request('scenario','model','teacher',{...lesson,warmup:true},prior).payload.input[0].content)
    const plan=JSON.parse(request('plan','model','teacher',lesson,prior).payload.input[0].content)
    const results=[warm,plan.previous,learningClues('接住对方的回答',prior,[])]
    const provider=createProvider({fetchImpl:async(_,{body})=>{
      const p=JSON.parse(body),part=(p.session||p).input[0].content
      const row=p.session?part[0].text:part
      results.push(JSON.parse(row.slice(row.indexOf('{'))).longTerm)
      return Response.json(p.session?{transport:{sdp:'answer'}}:{output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Hi.'}]}]})
    }})
    await provider.chat(lesson,'fixture',undefined,[],prior)
    await provider.live({...lesson,sdp:'sdp'},'fixture',undefined,[],prior)
    assert.equal(results.length,5)
    for (const result of results) {
      const changes=result?.continuity?.visits
      assert(changes?.length>=3)
      assert.equal(changes[0].at,'2025-02-01')
      assert.equal(changes.at(-1).outcome,missed?'notYet':'met')
      assert.equal(changes.at(-1).support,missed?'prompted':'independent')
      assert(changes.some(x=>x.finding==='写信时漏掉了新的时间' && x.source==='text' && x.afterHint))
      assert(changes.some(x=>x.outcome==='met' && x.source==='voice'))
      assert(!ids.some(id=>JSON.stringify(result.continuity).includes(id)))
    }
  }
})

test('收回中间的依据会断开前后，不能按名字把老师没有关联的记录接回来',t=>{
  const {db,ids,read,scope}=archive(t)
  assert(guidance(read()).continuity)
  db.reviseEvidence({...scope(),id:ids[6],correction:'那段我照着书念的。'})
  const updated=read()
  assert(!guidance(updated).continuity)
  assert(!JSON.stringify(updated).includes(ids[6]))
  assert(JSON.stringify(updated).includes('照着书念'))
  assert(!guidance(read({intent:'free'})))
  assert(!lessonRecord(db,'日语',lesson).sequence)
  const prior=read()
  assert(!guidance({...prior,connections:[],sequence:[]}).continuity)
})
