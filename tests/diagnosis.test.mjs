import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'

const sample={
  decision:'revise',destination:'聊聊旅途见闻',assessment:'还不了解你会怎么追问',
  focus:'一起试着接话',method:'把想问的内容说出来',adjustment:'先看看哪个地方会卡住',
  next:'谈一次临时变化',milestones:[],scene:null,course:[],
  profile:[{skill:'互动',finding:'尚未观察',basis:'unknown',evidence:'',probe:'说说你会问什么',ref:''}],
  today:{title:'听到意外时',why:'想了解你如何回应转折',activity:'听一个意外的结局',check:'说说你的理解'}
}
const dialogue=[
  {role:'assistant',text:'We missed the last train, but I was so glad.'},
  {role:'user',text:'What made you feel that way?',voice:true}
]
function taught(ref) {
  return {...sample,focus:'接住意外的细节',
    profile:[{skill:'交流',finding:'能追问缘由',basis:'observed',ref,
      evidence:'转写显示你顺着对方的感受提问',probe:'换个话题能否继续'}],
    course:[{title:'问问转折背后',goal:'主动追问',activity:'聊聊计划外的收获',check:'换一位陌生人时独立追问'}]}
}
function mock(response) {
  const calls=[]
  const api=createProvider({fetchImpl:async(url,options)=>{
    const payload=JSON.parse(options.body)
    calls.push(payload)
    if (url.endsWith('live/sessions')) return Response.json({transport:{sdp:'answer'}},{status:201})
    return Response.json({output:[{type:'message',role:'assistant',content:[
      {type:'output_text',text:JSON.stringify(response)}
    ]}]})
  }})
  return {api,calls}
}

test('没有语言行为时可继续探索。目标、本人自述、旧 A4 建议不能替代真实表现',async()=>{
  const prior={brief:'想交新朋友',plan:{assessment:'过去认为懂了',focus:'聊聊天'}}
  const input={intent:'meet',goal:'今天先聊我的情况',messages:[]}
  const {api,calls}=mock(sample)
  const {plan}=await api.plan(input,'fixture',undefined,[],prior)
  assert.deepEqual(plan.course,[])
  assert.equal(plan.scene,null)
  assert(!('ref' in plan.profile[0]))
  const schema=calls[0].text.format.schema
  assert(!schema.properties.stage)
  assert(!schema.properties.profile.items.properties.basis.enum.includes('observed'))
  for (const ref of ['brief','goal','previous:0','message:0','message:1','']) {
    await assert.rejects(mock(taught(ref)).api.plan(input,'fixture',undefined,[],prior),{status:502})
  }
})

test('只有本人目标时可以给出暂定课程，保留未知',async()=>{
  const draft={...sample,course:taught('message:1').course}
  const {plan}=await mock(draft).api.plan({intent:'meet'},'fixture')
  assert.equal(plan.profile[0].basis,'unknown')
  assert.deepEqual(plan.course,draft.course)
  assert.deepEqual(plan.today,draft.today)
})

test('教师的话和编造的引用不能作为学习者的证据，允许暂时没有课程或判断',async()=>{
  const lesson={messages:dialogue}
  for (const response of [{...taught('message:1'),course:[]},{...sample,profile:[]}]) {
    const {plan}=await mock(response).api.plan(lesson,'fixture')
    assert.equal(plan.course.length,response.course.length)
  }
  for (const response of [taught('message:0'),taught('message:88'),{...sample,today:{}}]) {
    await assert.rejects(mock(response).api.plan(lesson,'fixture'),{status:502})
  }
})

test('真实交谈中的可追溯表现支持非情境课程，原句和引用不进入保存结果，复核沿用证据原日期',async()=>{
  const {api,calls}=mock(taught('message:1'))
  const {plan}=await api.plan({messages:dialogue},'fixture')
  assert.equal(plan.profile[0].basis,'observed')
  assert.equal(plan.profile[0].provenance.source,'voice')
  assert.equal(plan.scene,null)
  assert.equal(plan.course.length,1)
  assert(!JSON.stringify(plan).includes(dialogue[1].text))
  assert(!JSON.stringify(plan).includes('message:1'))
  const lesson=JSON.parse(calls[0].input[0].content).lesson
  assert(!lesson.messages[0].ref)
  assert.equal(lesson.messages[1].ref,'message:1')
  const previous=mock(taught('previous:0'))
  const {plan:revised}=await previous.api.plan({},'fixture',undefined,[],{plan})
  assert.deepEqual(revised.profile[0].provenance,plan.profile[0].provenance)
  const unconfirmed=structuredClone(plan)
  delete unconfirmed.profile[0].provenance
  await assert.rejects(previous.api.plan({},'fixture',undefined,[],{plan:unconfirmed}),{status:502})
})

test('只采纳同语种课堂观察，手写猜测与跨语言记忆不能被升级为表现',async()=>{
  const {api,calls}=mock(taught('memory:0'))
  const record={kind:'observation',source:'text',language:'英语',text:'练习中得到提示',support:'prompted',
    id:'private-memory-id',updatedAt:'2026-01-01T00:00:00.000Z'}
  const {plan}=await api.plan({},'fixture',undefined,[record])
  assert.equal(plan.profile[0].provenance.source,'text')
  assert.equal(plan.profile[0].provenance.at,record.updatedAt)
  assert(!JSON.stringify(calls[0]).includes(record.id))
  assert(!JSON.stringify(plan).includes(record.id))
  for (const change of [{kind:'hypothesis'},{source:'manual'},{language:'日语'},{language:'日语',scope:'all'}]) {
    await assert.rejects(api.plan({},'fixture',undefined,[{...record,...change}]),{status:502})
  }
})

test('整理计划时拒绝照录对话和把临时引用写进给学员看的文字',async()=>{
  for (const evidence of [dialogue[1].text,'你问了「'+dialogue[1].text+'」','看 message:1']) {
    const response=taught('message:1')
    response.profile[0].evidence=evidence
    await assert.rejects(mock(response).api.plan({messages:dialogue},'fixture'),{status:502})
  }
})

test('更正可以改变判断，不能转化为独立成功的证据',async()=>{
  const goal='我想更正上次的判断。我不想追问私人问题。'
  const correction={skill:'交谈意愿',basis:'self',finding:'你希望保持礼貌距离',evidence:'自己解释了上次的选择',probe:'尝试适合问候的开放话题',ref:'goal'}
  const {api,calls}=mock({...sample,profile:[correction]})
  const {plan}=await api.plan({goal},'fixture')
  assert.equal(plan.profile[0].basis,'self')
  assert.equal(JSON.parse(calls[0].input[0].content).lesson.goal,goal)
  assert(!calls[0].instructions.includes(goal))
  await assert.rejects(mock(taught('previous:0')).api.plan({},'fixture',undefined,[],{plan}),{status:502})
})

test('Live 与文字采用同一教学意图。仅首次接通时主动开场，语音和文字都能使用课程依据',async()=>{
  const {api,calls}=mock(taught('message:1'))
  const {plan}=await api.plan({messages:dialogue},'fixture')
  const prior={plan}
  const options={sdp:'offer',goal:'今天只想说一件小事'}
  for (const intent of ['learn','meet','lesson','free']) {
    await api.live({...options,intent},'fixture',undefined,[],prior)
    const {session}=calls.at(-1)
    const opening=session.input.filter(m=>m.role==='developer')
    assert.equal(opening.length,intent==='free'?0:1)
    if (intent!=='free') {
      assert.equal(opening[0].content[0].type,'input_text')
      assert(!JSON.stringify(opening).includes(options.goal))
      assert.equal(session.input.length,2)
    }
    await api.chat({...options,intent,messages:dialogue},'fixture',undefined,[],prior)
    for (const payload of [session,calls.at(-1)]) {
      for (const value of [plan.today.title,plan.profile[0].evidence,plan.course[0].activity]) {
        assert.equal(JSON.stringify(payload.input).includes(value),intent!=='free')
        assert(!payload.instructions.includes(value))
      }
      assert(!payload.instructions.includes(options.goal))
    }
  }
  await api.live({...options,intent:'meet',messages:dialogue},'fixture')
  assert(!calls.at(-1).session.input.some(m=>m.role==='developer'))
  const n=calls.length
  await assert.rejects(api.live({...options,intent:'__proto__'},'fixture'),{status:400})
  assert.equal(calls.length,n)
})
