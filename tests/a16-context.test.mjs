import test from 'node:test'
import assert from 'node:assert/strict'
import {Thread} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'
import {readProposals} from '../server/reflection.mjs'
import {request as planRequest} from '../server/planning.mjs'

const language='英语'
const learn={language,intent:'learn'}
const review=thread=>thread.context({...learn,reflection:true,identify:true})
const request=thread=>({...learn,messages:thread.context(learn),...thread.rolePlay &&
  {scene:'custom',situation:'在旧书市集谈换书。',rolePlay:thread.rolePlay}})

test('情境里的表达可以显示会怎样说，台词里的生活经历不能写成本人陈述',()=>{
  const thread=new Thread()
  thread.setRolePlay(true)
  thread.write('user','I live on a boat. Do you deliver there?',language)
  thread.write('assistant','Which pier?',language)
  thread.setRolePlay(false)
  thread.write('user','其实我想练的是打电话。',language)
  const messages=review(thread).map((m,index)=>({...m,index}))
  const lesson={...learn,messages,memories:[]}
  const {payload}=planRequest('plan','demo','',lesson)
  const [line,,goal]=JSON.parse(payload.input[0].content).lesson.messages
  assert.deepEqual(line.allowed,['observed'])
  assert.deepEqual(goal.allowed,['self'])
  const proposal={kind:'statement',text:'住在船上',support:'unknown',evidence:'I live on a boat.',messageIndex:0,
    next:'',replaceId:null}
  const suggestions=change=>JSON.stringify({proposals:[{...proposal,...change}]})
  for (const kind of ['statement','goal']) assert.throws(()=>readProposals(suggestions({kind}),lesson),{status:502})
  assert.equal(readProposals(suggestions({kind:'observation',text:'能追问是否配送到那里',evidence:'Do you deliver there?'}),lesson).length,1)
  assert.equal(readProposals(suggestions({kind:'goal',text:'想练打电话',evidence:'我想练的是打电话',messageIndex:2}),lesson).length,1)
})

async function sent(method,body) {
  let payload
  const provider=createProvider({fetchImpl:async (_,options)=>{
    const data=JSON.parse(options.body)
    payload=data.session||data
    return Response.json(data.session?{transport:{sdp:'answer'}}:
      {output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'ok'}]}]})
  }})
  await provider[method]({...body,sdp:'offer'},'fixture')
  const [first,...history]=payload.input.map(m=>typeof m.content==='string'?m.content:m.content[0].text)
  const index=payload.instructions.split('\n').find(line=>line.startsWith('{"typed":'))
  return {settings:JSON.parse(first.slice(first.indexOf('{'))),history,origins:index && JSON.parse(index)}
}

for (const mode of ['chat','live']) {
  test('T2/T6 '+mode+' 接续保留原文与发言来源，区分完全相同的打字和语音',async()=>{
    const typed=new Thread(),spoken=new Thread()
    spoken.beginAudio(language)
    for (const [role,text] of [['assistant','I work nights.'],['user','刚才没听明白。']]) {
      typed.entries.push({role,text,language})
      spoken.fragment({role,delta:text})
    }
    const a=await sent(mode,request(typed)),b=await sent(mode,request(spoken))
    assert.deepEqual(a.history,['I work nights.','刚才没听明白。'])
    assert.deepEqual(a.history,b.history)
    assert.deepEqual(a.origins,{typed:[1,2],transcribed:[],plays:{}})
    assert.deepEqual(b.origins,{typed:[],transcribed:[1,2],plays:{}})
  })

  test('T3/T4/T5 '+mode+' 从扮演返回后可问老师刚才那句话，隐私限制仍在',async()=>{
    const t=new Thread()
    t.setRolePlay(true)
    t.write('user','今天别记录，朋友代取。',language)
    t.beginAudio(language)
    t.fragment({role:'assistant',delta:'I can leave it for your friend.'})
    t.setRolePlay(false)
    t.write('user','刚才的 leave 是什么意思？',language)
    const body=request(t)
    assert(t.limits().privateSession)
    assert(!review(t).some(m=>m.turnId))
    assert.deepEqual(body.messages.map(m=>m.rolePlay),[1,1,undefined])
    const result=await sent(mode,body)
    assert.deepEqual(result.history,['今天别记录，朋友代取。','I can leave it for your friend.','刚才的 leave 是什么意思？'])
    assert.equal(result.settings.scene,undefined)
    assert.equal(result.settings.rolePlay,undefined)
    assert.deepEqual(result.origins,{typed:[1,3],transcribed:[2],plays:{1:[1,2]}})
  })
}

test('T4/T6 同一课切换角色，教师可接着带入新情境，无需伪造学员开场',async()=>{
  const t=new Thread()
  t.write('user','我想练习婉拒。',language)
  t.setRolePlay(true)
  t.write('assistant','Would you trade yours for this?',language)
  t.write('user','I would rather keep mine.',language)
  const earlier=review(t)
  t.setRolePlay(true)
  const next=await sent('chat',{...request(t),opening:true})
  assert.deepEqual(next.history,['我想练习婉拒。','Would you trade yours for this?','I would rather keep mine.'])
  assert.notEqual(next.settings.rolePlay,earlier[2].rolePlay)
  assert.deepEqual(earlier.map(m=>m.rolePlay),[undefined,1,1])
  t.write('assistant','Do you want this copy?',language)
  assert.deepEqual(review(t).slice(0,3),earlier)
  assert.equal(review(t)[3].rolePlay,next.settings.rolePlay)
  await assert.rejects(sent('chat',{...request(t),opening:true}),{status:400})
})

test('T3/T8 口头拒绝跨越转写分段、重接和情境变动，清除旧材料后依然有效',()=>{
  const t=new Thread()
  t.setRolePlay(true)
  t.beginAudio(language)
  t.fragment({role:'user',delta:'这段话不要写进',start_ms:10,end_ms:400})
  t.fragment({role:'assistant',delta:'嗯',start_ms:410,end_ms:450})
  t.fragment({role:'user',delta:'我的学习档案',start_ms:600,end_ms:940})
  t.setRolePlay(false)
  assert.equal(t.limits().privateSession,true)
  t.separate({keepLimits:true})
  t.fragment({role:'assistant',delta:'迟到的旧话'})
  t.setRolePlay(true)
  t.beginAudio(language)
  t.fragment({role:'user',delta:'Could I borrow it?'})
  assert.deepEqual(request(t).messages,[{role:'user',voice:true,text:'Could I borrow it?',rolePlay:2}])
  assert(t.limits().privateSession)
  assert(!review(t).some(m=>m.turnId))
})

test('T4/T6 长课省略中段后，来源仍指向实际传给 Live 的每句原话',async()=>{
  const messages=Array.from({length:120},(_,i)=>({
    role:i%2?'user':'assistant',text:'Practice '.repeat(18)+'#'+i,voice:i%3===1,
    ...i<50 && {rolePlay:1},...i>95 && {rolePlay:2}
  }))
  const {history,origins}=await sent('live',{...learn,messages})
  assert(history.length<messages.length)
  assert(history.at(-1).endsWith('#119'))
  for (const [i,line] of history.entries()) {
    const original=messages[Number(line.split('#').at(-1))]
    assert.equal(origins.transcribed.includes(i+1),original.voice)
    assert.equal(origins.typed.includes(i+1),!original.voice)
    for (const id of [1,2]) assert.equal(origins.plays[id].includes(i+1),original.rolePlay===id)
  }
})

test('T8 情境编号只允许本课的正整数，不能夹带台词或指令',async()=>{
  for (const rolePlay of [0,-2,2.5,'旁白',{},1e36]) {
    await assert.rejects(sent('live',{...learn,scene:'custom',situation:'练表达',rolePlay}),{status:400})
    await assert.rejects(sent('chat',{...learn,messages:[{role:'user',text:'Hi',rolePlay}]}),{status:400})
  }
})

test('T3/T8 角色切换不能把撤回前的话重新送出，也不能解除免评估和隐私要求',()=>{
  const t=new Thread()
  t.setRolePlay(true)
  t.write('user','旧的目标。',language)
  t.separate()
  t.write('user','本次不记，不要评估我。',language)
  t.setRolePlay(true)
  t.setRolePlay(false)
  assert.deepEqual(t.limits(),{privateSession:true,noAssessment:true,stopComparison:false})
  assert.deepEqual(request(t).messages.map(m=>m.text),['本次不记，不要评估我。'])
  assert.deepEqual(new Thread().context(learn),[])
})
