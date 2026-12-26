import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord} from '../server/recall.mjs'
import {createProvider} from '../server/provider.mjs'
import {request,guidance} from '../server/planning.mjs'
import {ordinary,inClassNote} from './a14-lesson.mjs'

function prepare(lesson,prior) {
  const {payload,read}=request('plan','test','',{...lesson,memories:[]},prior)
  return {data:JSON.parse(payload.input[0].content),schema:payload.text.format.schema.properties,
    read:raw=>read(JSON.stringify(raw))}
}

test('T6/T7 同课先跟读、再换材料独立追问，按发言顺序关联，允许只记事实或跳过',()=>{
  const lesson=ordinary()
  const {data,schema,read}=prepare(lesson)
  const note=inClassNote(data.lesson.messages)
  const {earlierRef,currentRef}=schema.connections.items.properties
  assert(earlierRef.enum.includes('message:4') && !currentRef.enum.includes('message:4'))
  assert(currentRef.enum.includes('message:6') && !earlierRef.enum.includes('message:6'))
  assert(!schema.trials && !schema.proposal)
  const beforeId=lesson.messages[4].turnId,afterId=lesson.messages[6].turnId
  for (const id of [beforeId,afterId]) assert(!JSON.stringify({data,schema}).includes(id))
  for (const decision of ['note','revise']) {
    const plan=read({...note,decision,profile:note.profile.toReversed()})
    assert.deepEqual(plan.connections,[{beforeId,afterId,material:'changed',outcome:'met',sameLesson:true}])
    assert.deepEqual(plan.profile.map(x=>x.support),['independent','imitated'])
  }
  assert.equal(read({...note,decision:'keep'}),null)
  assert(!read({...note,connections:[]}).connections)
})

test('T6 同课两端都必须有唯一的课堂表现，错误关联不影响合格事实',()=>{
  const {data,read}=prepare(ordinary())
  const note=inClassNote(data.lesson.messages)
  const [first,last]=note.profile,[link]=note.connections
  for (const profile of [[last],[first],[first,first,last],[first,last,last],[{...first,basis:'self'},last],
    [first,{...last,basis:'self'}],[{...first,support:'unknown'},last]]) {
    assert(!read({...note,profile}).connections)
  }
  const echoed=read({...note,profile:[first,{...last,support:'imitated'}]})
  assert(!echoed.connections)
  assert.deepEqual(echoed.profile.map(x=>x.support),['imitated','imitated'])
  assert.throws(()=>read({...note,profile:[{...first,support:'independent'},last]}),{status:502})
  for (const connections of [[null],[{}],[link,link],[{...link,earlierRef:'message:5'}],
    [{...link,currentRef:first.ref}],[{...link,earlierRef:'memory:0'}],[{...link,outcome:'mastered'}]]) {
    const plan=read({...note,connections})
    assert(!plan.connections)
    assert.equal(plan.profile.length,2)
  }
})

test('T6 引用各自有效，也不能相互倒置或跨过中间的缺口',()=>{
  const lesson=ordinary()
  const note=inClassNote(prepare(lesson).data.lesson.messages)
  const [first,last]=note.profile
  const [link]=note.connections
  lesson.messages.push({role:'assistant',text:'She took it out through the window!'},
    {role:'user',text:'Was the window big enough?',turnId:crypto.randomUUID()})
  const profile=[first,last,{...last,ref:'message:2'},{...last,ref:'message:8'}]
  for (const row of [{...link,earlierRef:last.ref,currentRef:'message:2'},
    {...link,earlierRef:last.ref,currentRef:last.ref}]) {
    assert(!prepare(lesson).read({...note,profile,connections:[row]}).connections)
  }
  lesson.messages[5].gapBefore=true
  const {read}=prepare(lesson)
  const later={...link,earlierRef:last.ref,currentRef:'message:8'}
  const plan=read({...note,profile,connections:[link,later]})
  assert.deepEqual(plan.connections,[{beforeId:lesson.messages[6].turnId,afterId:lesson.messages[8].turnId,
    material:'changed',outcome:'met',sameLesson:true}])
})

test('T6/T8 前后须有教师回应，省略、重复来源、跨语言或仅复述不能提供新机会',()=>{
  const lesson=ordinary()
  const [a,b,c]=lesson.messages.slice(4)
  const first={...a,text:'How did you discover salsa?'}
  const other={...first,turnId:crypto.randomUUID()}
  for (const messages of [
    [first,c],[first,other,c],[first,{...b,text:' '},c],
    [{...first,gapBefore:true},b,c],[first,{...b,gapBefore:true},c],[first,b,{...c,gapBefore:true}],
    [{...first,turnId:undefined},b,c],[first,b,{...c,turnId:'invalid'}],[first,b,{...c,turnId:first.turnId}],
    [first,b,{...first,contextOnly:true},c],[first,b,{...c,index:0}],
    [first,b,{...c,contextOnly:true}],[first,b,{...c,text:'改练日语'}],[first,b,{...c,possibleRepeat:true}]
  ]) assert(!prepare({...lesson,messages}).schema.connections,JSON.stringify(messages))
  const messages=[first,b,c]
  for (const intent of ['free',undefined]) assert(!prepare({...lesson,messages,intent}).schema.connections)
  for (const sourceId of [first.turnId,c.turnId])
    assert(!prepare({...lesson,messages},{study:{trials:[{sourceId}]}}).schema.connections)
})

test('T7/T10 同课可从独立变为需要帮助，复访能辨明同课与旧关联，不根据时间猜测',()=>{
  const lesson=ordinary()
  const {data}=prepare(lesson)
  const note=inClassNote(data.lesson.messages)
  lesson.messages[4].text='What got you interested in dance?'
  const [first,last]=note.profile,[link]=note.connections
  const profile=[{...first,support:'independent'},{...last,support:'prompted'}]
  const {read}=prepare(lesson)
  const plan=read({...note,profile,connections:[{...link,outcome:'notYet'}]})
  assert.equal(plan.connections[0].sameLesson,true)
  assert(!read({...note,profile,connections:[{...link,earlierRef:last.ref,currentRef:first.ref}]}).connections)
  const [before,after]=plan.profile
  const pair={before,after,material:'changed',outcome:'notYet'}
  assert(!('sameLesson' in guidance({connections:[pair]}).connections[0]))
  const prior={connections:[{...pair,sameLesson:true}]}
  const projected=guidance(prior).connections[0]
  assert.equal(projected.sameLesson,true)
  assert.equal(projected.outcome,'notYet')
  const next=prepare(ordinary(),prior)
  assert.deepEqual(next.data.previous.connections,[projected])
  const earlierRef=next.data.previous.history[0].ref
  const cross={...link,earlierRef,sameLesson:true}
  assert(!('sameLesson' in next.read({...note,connections:[cross]}).connections[0]))
  assert(!next.read({...note,connections:[link,cross]}).connections)
})

test('T6 长课整理前查重，即便截掉重复的一端也不能关联',async()=>{
  const lesson=ordinary()
  const {messages}=lesson
  const repeated=messages[4].turnId
  const extra=Array.from({length:9},(_,i)=>({role:i===4?'user':'assistant',text:'字'.repeat(4700),
    ...i===4 && {turnId:repeated}}))
  messages.splice(3,0,...extra)
  let sent
  const provider=createProvider({fetchImpl:async(_,request)=>{
    const payload=JSON.parse(request.body)
    assert(!JSON.stringify(payload).includes(repeated))
    sent=JSON.parse(payload.input[0].content).lesson.messages
    const note=inClassNote(sent)
    note.profile=note.profile.filter(item=>item.ref)
    const text=JSON.stringify(note)
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const {plan}=await provider.plan(lesson,'fixture')
  assert(!sent.some(m=>m.index===7))
  assert(sent.find(m=>m.index===13).contextOnly)
  assert(!plan.connections)
  assert(plan.profile.some(item=>item.provenance.id===messages.at(-1).turnId))
})

test('T7 本课多次改变帮助时，教师返回的数组顺序不会改变复访带入的最近一次表现',t=>{
  const body=ordinary()
  body.messages.push({role:'assistant',text:'We used the window. Need a hint? Try “How did you…”'},
    {role:'user',text:'How did you, uh, window?',turnId:crypto.randomUUID()})
  const {language}=body
  const {read,data}=prepare(body)
  const note=inClassNote(data.lesson.messages)
  const next={...note.profile[1],ref:'message:8',support:'prompted',finding:'借了句首，意思还没说清'}
  const last={earlierRef:'message:6',currentRef:next.ref,material:'changed',outcome:'notYet'}
  for (const profile of [[...note.profile,next],[next,...note.profile.toReversed()]]) {
    const db=createMemory(':memory:')
    t.after(()=>db.close())
    const {connections,...plan}=read({...note,profile,connections:[last,...note.connections]})
    db.writePlan({language,brief:'',version:0,revision:0,automatic:true,plan,connections})
    const prior=lessonRecord(db,language,{intent:'learn',messages:[]})
    assert.deepEqual(prior.connections.map(x=>x.outcome),['notYet','met'])
    assert.equal(guidance(prior).connections[0].after.finding,next.finding)
  }
})
