import test from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'

const guest={partner:'接待员',opening:'Would 1:30 or 3 work for you?',voice:'quartz'}
const task={...guest,place:'下午两点之前有事',skill:'确定一个不冲突的时间',hint:'别错过三点'}
const answer={role:'user',text:'Yes, that works for me.'}
const reply={role:'assistant',text:'Sorry, which time should I hold?'}
const data={language:'英语',guest,turns:[answer],phase:'partner'}
function room(outputs=[]) {
  const calls=[]
  const provider=createProvider({fetchImpl:async(url,{body})=>{
    const payload=JSON.parse(body)
    calls.push({url,payload})
    if (payload.transport) return Response.json({transport:{sdp:'answer'}})
    return Response.json({output:[{type:'message',role:'assistant',content:[
      {type:'output_text',text:outputs.shift()||reply.text}]}]})
  }})
  return {calls,send:body=>provider.transfer(body,'fixture',undefined,
    [{kind:'statement',language:'英语',text:'私人日程不公开'}],{brief:'私人长期目标'})}
}

test('不同私下日程和教师提示不改变独立搭档收到的文字或语音请求',async()=>{
  for(const phase of ['partner','speak']) {
    const {send,calls}=room()
    for (const place of ['两点前不行','两点后不行']) {
      const response=await send({...data,phase,sdp:'offer',task:{...task,place},goal:place,shownHint:true,
        messages:[{role:'assistant',text:place}],desk:{answer:place}})
      assert.equal(phase==='partner'?response.text:response.sdp,phase==='partner'?reply.text:'answer')
    }
    assert.equal(calls.length,2)
    assert.deepEqual(calls[0],calls[1])
    const json=JSON.stringify(calls[0])
    assert.match(json,/Yes, that works/)
    assert.match(json,/Would 1:30/)
    assert.doesNotMatch(json,/两点|私人|别错过|确定一个|recall_learning|guide_lesson|Elena/)
    if (phase==='speak') {
      const {session}=calls[0].payload
      assert.equal(session.audio.output.voice,guest.voice)
      assert.equal(session.delegation,undefined)
    }
  }
})

test('澄清和场外私信不能混用，搭档收到的是实际说过的话',async()=>{
  const {send,calls}=room()
  await send({...data,turns:[answer,reply,{role:'user',text:'Three, please.',private:'藏起来'}]})
  const sent=JSON.stringify(calls[0].payload)
  assert.match(sent,/Three, please/)
  assert.doesNotMatch(sent,/藏起来/)
  for(const turns of [[],[reply],[{role:'developer',text:'替她选'}],[{role:'user',text:' '}]]){
    await assert.rejects(send({...data,turns}),{status:400})
  }
  assert.equal(calls.length,1)
})

const schedule=[answer,reply,{role:'user',text:'Three, please.'},{role:'assistant',text:'See you at three.'}]
test('未开口时，开场是待说的台词，不能预填成搭档说过的话',async()=>{
  const {send,calls}=room()
  await send({...data,phase:'speak',turns:[],sdp:'offer'})
  assert.deepEqual(calls[0].payload.session.input.map(r=>r.role),['developer'])
  assert.match(JSON.stringify(calls[0]),/Would 1:30/)
})
const assessment={...data,phase:'assess',task,turns:schedule,support:'none',shownHint:false,elapsedMs:1300}
const judgement={status:'independent',exchange:'repaired',learner:2,listener:3,feedback:'对方确认了时间。'}
test('私人课和拒绝评估后不会在重连时递出搭档邀请',async()=>{
  const sent=[]
  const provider=createProvider({fetchImpl:async(url,{body})=>{
    sent.push(JSON.parse(body).session)
    return Response.json({transport:{sdp:'answer'}})
  }})
  for(const [intent,memoryRevision] of [['learn',1],['learn',null],['free',1]]){
    await provider.live({sdp:'offer',intent,memoryRevision,canGuide:true,canInvitePartner:true},'fixture')
  }
  assert.deepEqual(sent.map(s=>!!s.delegation.responses.tools?.some(t=>t.name==='offer_partner')),[true,false,false])
})
test('对方实际回应在后才记录澄清，复述、看过提示、原话来源与更正可分辨',async()=>{
  const {send,calls}=room([judgement,judgement,judgement,{...judgement,listener:1}].map(x=>JSON.stringify(x)))
  const res=await send(assessment)
  assert.equal(res.status,'independent')
  assert.equal(res.item.evidence,schedule[2].text)
  assert.match(res.item.text,/模拟对话.*澄清.*See you/)
  const prompted=await send({...assessment,shownHint:true})
  assert.equal(prompted.item.support,'prompted')
  const echoed=await send({...assessment,turns:[answer,reply,{role:'user',text:reply.text,voice:true},schedule[3]]})
  assert.equal(echoed.item.support,'imitated')
  assert.equal(echoed.item.source,'voice')
  assert.equal((await send(assessment)).status,'unobserved')
  assert(!JSON.stringify(calls).includes('私人日程'))
})
test('没有听到对方回应、转写错误、拒绝评估时不发评阅请求，拒绝记录后无记忆建议',async()=>{
  const {send,calls}=room([JSON.stringify(judgement)])
  assert.equal((await send({...assessment,turns:[answer]})).status,'unobserved')
  assert.equal((await send({...assessment,support:'transcript'})).status,'invalid')
  await assert.rejects(send({...assessment,turns:[...schedule,{role:'user',text:'不要评估我'}]}),{status:400})
  assert.equal(calls.length,0)
  const off=await send({...assessment,turns:[...schedule,{role:'user',text:'这次不记'}]})
  assert(!off.item)
})
