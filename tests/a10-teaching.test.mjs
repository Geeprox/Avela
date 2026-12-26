import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {request,guidance} from '../server/planning.mjs'
import {learningClues} from '../server/recall.mjs'
import {createMemory} from '../server/memory.mjs'

const language='英语'
const turnId=crypto.randomUUID()
const utterance='Would you have room for one more?'
const message={role:'user',text:utterance,turnId}
const draft={
  decision:'revise',destination:'聊一聊共同的兴趣',assessment:'',focus:'从听到的细节继续',method:'',next:'',adjustment:'',
  today:null,scene:null,course:[],milestones:[],profile:[]
}
const detail={basis:'observed',support:'prompted',skill:'加入活动',finding:'借助开头询问能否加入观星小组',
  evidence:'补上了参加人数',probe:'换搭档',context:'天文馆的观星活动',help:'给出礼貌的句首',reliability:'只见到打字结果'}
const first={...detail,provenance:{id:crypto.randomUUID(),at:'2025-02-01T12:00:00.000Z',source:'text'}}
const later={...detail,context:'花艺兴趣班',help:'未见提示',support:'independent',finding:'自己问了花艺课能不能旁听',
  provenance:{id:crypto.randomUUID(),at:'2025-03-14T13:00:00.000Z',source:'text'}}
const archived={language,plan:{...draft,profile:[later]},history:[later,first]}
function prepare(prior,messages=[]) {
  const {payload,read}=request('plan','model','teacher',{language,intent:'learn',messages,memories:[]},prior)
  return {data:JSON.parse(payload.input[0].content),read:value=>read(JSON.stringify({...draft,...value}))}
}
function provider(replies=[]) {
  const calls=[]
  const client=createProvider({fetchImpl:async(_,req)=>{
    const call=JSON.parse(req.body)
    calls.push(call.session||call)
    if (call.session) return Response.json({transport:{sdp:'answer'}})
    const text=JSON.stringify(replies.shift()||{decision:'keep'})
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  return {calls,client}
}

test('T6 单次发言再备课来源稳定，真实提示、语境及证据边界都能保留，标识不进模型',async()=>{
  const profile=[{...detail,ref:'message:0'}]
  const {calls,client}=provider([{...draft,profile},{...draft,profile}])
  const body={language,intent:'learn',messages:[message]}
  const a=await client.plan(body,'demo')
  const b=await client.plan(body,'demo')
  const one=a.plan.profile[0]
  assert.equal(one.provenance.id,b.plan.profile[0].provenance.id)
  assert.equal(one.context,detail.context)
  assert.equal(one.help,detail.help)
  assert.equal(one.reliability,detail.reliability)
  assert(!JSON.stringify(calls).includes(turnId))
  assert.throws(()=>prepare(null,[message]).read({profile:[{...profile[0],help:utterance}]}),{status:502})
})

test('T7/T10 把支持和不符的表现关联到具体判断。旧尝试不能被改写或重复算成新表现',()=>{
  const {data,read}=prepare(archived)
  const previous=data.previous
  assert.equal(previous.history?.length,1)
  assert.equal(previous.history[0].help,first.help)
  const a=previous.history[0].ref,b=previous.profile[0].ref
  const insight={skill:'主动询问',assessment:'不同场合需要的帮助有差别',scope:'文字交流',probe:'换成口头试试',
    supports:[b],counterexamples:[a]}
  const profile=[{...detail,ref:a,support:'independent'}]
  const result=read({profile,insights:[insight]})
  assert.equal(result.profile[0].support,'prompted')
  assert.equal(result.profile[0].provenance.at,first.provenance.at)
  assert.deepEqual(result.insights,[{...insight,supports:[later.provenance.id],counterexamples:[first.provenance.id]}])
  for(const id of [first.provenance.id,later.provenance.id]) {
    assert(!JSON.stringify(data).includes(id))
    assert(!JSON.stringify(guidance({...archived,plan:result})).includes(id))
  }
  for(const bad of [{supports:['history:99']},{supports:[a]},{counterexamples:['message:19']},{supports:[]}])
    assert(!(read({profile,insights:[{...insight,...bad}]}).insights?.length))
})

test('只记一条新表现时保留教学方向；没有新材料时不把旧事再记一次',()=>{
  const {read}=prepare(archived,[message])
  const prior=archived.plan
  const profile=[{...detail,ref:'message:0'}]
  const result=read({decision:'note',profile,focus:'这个方向尚未确定'})
  assert.equal(result.focus,prior.focus)
  assert.equal(result.profile.length,2)
  assert.equal(result.profile[0].provenance.id,turnId)
  assert.equal(read({decision:'note',profile:[{...detail,ref:'history:0'}]}),prior)
  assert.equal(prepare({...archived,plan:result},[message]).read({decision:'note',profile}),result)
  assert.equal(read({decision:'keep',profile}),prior)
  const db=createMemory(':memory:')
  try {
    const plan=read({decision:'note',profile:[{...profile[0],support:'independent'},profile[0]]})
    const stored=db.writePlan({language,revision:0,version:0,automatic:true,brief:'',plan})
    assert.equal(stored.plan.profile[0].support,'prompted')
  } finally {db.close()}
})

test('T7/T8 上次计划没写的早期帮助仍能影响文字、Live、按需回忆、新情境。隐私与独立评估隔离',async()=>{
  const {calls,client}=provider([{answer:'ok'},{place:'活动室',partner:'主持',skill:'问明安排',opening:'Thursday is full.',hint:'试试问别的时间'},
    {status:'unobserved',feedback:'没有观察到'}])
  const base={language,intent:'learn',memoryRevision:0}
  const chat=()=>client.chat({...base,opening:true},'demo',undefined,[],archived)
  await chat()
  await client.live({...base,sdp:'offer'},'demo',undefined,[],archived)
  const {task}=await client.transfer({...base,phase:'scene'},'demo',undefined,[],archived)
  for(const {input} of calls) {
    const data=JSON.stringify(input)
    assert(data.includes(first.help) && data.includes(first.context))
    assert(!data.includes(first.provenance.id))
  }
  const clues=learningClues('观星',archived,[]).clues
  assert.equal(clues.length,1)
  assert.equal(clues[0].help,first.help)
  assert.equal(clues[0].provenance.at,first.provenance.at)
  assert(!JSON.stringify(clues).includes(first.provenance.id))
  await client.transfer({...base,phase:'assess',task,answer:'Can I join?',elapsedMs:1200,shownHint:false,support:'none'},'demo',undefined,[],archived)
  await client.chat({...base,intent:'free',messages:[message]},'demo',undefined,[],archived)
  for(const {input} of calls.slice(-2)) {
    const data=JSON.stringify(input)
    assert(!data.includes(first.context) && !data.includes(later.context) && !data.includes(turnId))
  }
})
