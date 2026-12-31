import assert from 'node:assert/strict'
import test from 'node:test'
import {createProvider} from '../server/provider.mjs'
import {Thread} from '../web/thread.js'

const language='英语'
const lesson={intent:'learn',language,memoryRevision:0,canGuide:true}
const text='I’ve got two tickets for tonight, but I can only use one.'
const direction='留意她想送出一张票，还是另有安排。'
const ideas=['可以说说拿到票的人临时改了主意。']
const guide=(direction,keep=false)=>({type:'function_call',name:'guide_lesson',status:'completed',
  arguments:JSON.stringify({text,direction,keep})})
const plain=value=>({type:'message',role:'assistant',content:[{type:'output_text',text:value}]})
function classroom(...outputs) {
  const calls=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const p=JSON.parse(body)
    calls.push(p.session||p)
    return Response.json(p.session?{transport:{sdp:'answer'}}:{output:[outputs.shift()||plain(text)]})
  }})
  return {api,calls}
}
function settings({input}) {
  const first=input[0].content
  const data=typeof first==='string'?first:first[0].text
  return JSON.parse(data.slice(data.indexOf('{')))
}
const current=t=>({...lesson,messages:t.context(lesson),lessonDirection:t.direction(language)})

test('A49 T1/T2 老师留下的开场意图能接到 Live 和第一句短答，课后只有真实发言',async()=>{
  const {api,calls}=classroom(guide(direction),guide(''))
  const t=new Thread()
  const reply=await api.chat({...current(t),opening:true},'fixture')
  assert.deepEqual(reply,{text,guidance:{direction,keep:false}})
  assert.equal(calls[0].tool_choice,'auto')
  assert(!calls[0].tools.some(tool=>['keep_exchange','leave_space'].includes(tool.name)))
  assert.deepEqual(calls[0].input.slice(1).map(m=>m.role),['developer'])
  t.reply(reply,language)
  const first=[{role:'assistant',text,voice:false}]
  assert.deepEqual(t.context(lesson),first)
  const report=t.context({...lesson,reflection:true,identify:true})
  assert.deepEqual(report,first)
  assert.deepEqual(await api.reflect({...lesson,messages:report},'fixture'),{proposals:[]})
  assert.deepEqual(await api.plan({...lesson,messages:report,auto:true},'fixture'),{unchanged:true})
  assert.equal(calls.length,1)
  await api.live({...current(t),sdp:'offer'},'fixture')
  assert.deepEqual(calls[1].input.slice(1).map(m=>[m.role,m.content[0].text]),[['assistant',text]])
  t.write('user','OK',language)
  t.reply(await api.chat(current(t),'fixture'),language)
  assert.deepEqual(calls[2].input.slice(1).map(m=>[m.role,m.content]),[['assistant',text],['user','OK']])
  for (const call of calls.slice(1)) {
    assert.equal(settings(call).lessonDirection,direction)
    assert(!call.instructions.includes(direction))
  }
  await api.live({...current(t),sdp:'offer'},'fixture')
  assert(!settings(calls[3]).lessonDirection)
  assert(!JSON.stringify(t.context({...lesson,reflection:true,identify:true})).includes(direction))
})

test('A49 T1 备选想法可用于两种开场，普通回复不捏造方向，本人抢先开口无需再次开场',async()=>{
  const {api,calls}=classroom()
  const empty={...lesson,messages:[],ideas,lessonDirection:direction}
  const t=new Thread()
  t.reply(await api.chat({...empty,opening:true},'fixture'),language)
  assert.equal(t.direction(language),undefined)
  await api.live({...empty,sdp:'offer'},'fixture')
  for (const call of calls) {
    assert.equal(settings(call).language,language)
    assert.doesNotMatch(call.instructions,/\bAvela\b/)
    assert.deepEqual(settings(call).ideas,ideas)
    assert(!settings(call).lessonDirection)
    assert.deepEqual(call.input.slice(1).map(m=>m.role),['developer'])
    assert(!JSON.stringify(call.input.slice(1)).includes(ideas[0]))
    assert(!call.instructions.includes(ideas[0]))
  }
  const first={...lesson,messages:[{role:'user',text:'我明天要接客户。'}]}
  await assert.rejects(api.chat({...first,opening:true},'fixture'),{status:400})
  await api.chat(first,'fixture')
  assert.equal(calls.length,3)
  assert.deepEqual(calls[2].input.slice(1),[{role:'user',content:first.messages[0].text}])
})

test('A49 T1/T8 转场前的本人发言不能被新开场选留，换语言或结束时方向不再传递',async()=>{
  const {api,calls}=classroom(guide(direction,true))
  const t=new Thread()
  t.write('user','我们聊点别的。',language)
  t.setRolePlay(true)
  const scene={scene:'custom',rolePlay:t.rolePlay,situation:'演出临时改了时间。'}
  const reply=await api.chat({...current(t),...scene,opening:true,canKeepExchange:true,lessonDirection:'旧的打算'},'fixture')
  assert(!settings(calls[0]).lessonDirection)
  assert.equal(reply.guidance.keep,false)
  t.reply(reply,language)
  assert(!t.context(lesson).some(m=>m.keepExchange))
  await api.live({...current(t),...scene,sdp:'offer'},'fixture')
  assert.equal(settings(calls[1]).lessonDirection,direction)
  assert.equal(t.direction('日语'),undefined)
  t.setRolePlay(false)
  assert.equal(t.direction(language),undefined)
  await api.live({...current(t),lessonDirection:direction,sdp:'offer'},'fixture')
  assert(!settings(calls[2]).lessonDirection)
  t.separate()
  t.reply({text,guidance:{direction,keep:false}},language)
  assert.equal(t.direction(language),direction)
  t.separate()
  assert.deepEqual(t.context(lesson),[])
  assert.equal(t.direction(language),undefined)
})

test('A49 T1/T2 仅有真实教师开场时可备选下一句，空课堂、未发生的材料和档案不产生学员话语',async()=>{
  for(const voice of [false,true]) {
    const {api,calls}=classroom(plain(JSON.stringify({ideas})))
    const input={language,intent:'learn',memoryRevision:null,focus:direction}
    assert.deepEqual(await api.coach({...input,messages:[]},'fixture'),{ideas:[]})
    for (const flag of [{contextOnly:true},{rolePlay:1}])
      assert.deepEqual(await api.coach({...input,messages:[{role:'assistant',text,...flag}]},'fixture'),{ideas:[]})
    assert.equal(calls.length,0)
    const messages=[{role:'assistant',text,voice}]
    const choice=await api.coach({...input,messages,history:['档案'],desk:{draft:'未展示'}},'fixture')
    assert.deepEqual(choice.ideas,ideas)
    assert.deepEqual(JSON.parse(calls[0].input).recent,[{role:'assistant',text,...voice && {voice:true}}])
    assert.doesNotMatch(calls[0].input,/未展示|档案/)
    assert.equal(calls[0].store,false)
    await api.live({...lesson,messages,...choice,sdp:'offer'},'fixture')
    assert.deepEqual(settings(calls[1]).ideas,ideas)
    assert.deepEqual(calls[1].input.slice(1).map(m=>m.role),['assistant'])
  }
})

test('A49 T2 语音开场后改用文字，接着真实的短答。本人没有开口前不能选留她的话',async()=>{
  const {api,calls}=classroom()
  const t=new Thread()
  t.beginAudio(language)
  t.fragment({role:'assistant',delta:text,start_ms:100,end_ms:1200})
  assert(!t.guideLive({direction,hint:'',keep:true},false))
  assert(t.guideLive({direction,hint:'',keep:false},false).updated)
  t.finishAudio(true)
  t.write('user','Oh!',language)
  t.reply(await api.chat(current(t),'fixture'),language)
  assert.equal(settings(calls[0]).lessonDirection,direction)
  assert.deepEqual(calls[0].input.slice(1).map(m=>m.content),[text,'Oh!'])
  assert.equal(t.direction(language),direction)
  t.clearGuidance()
  await api.live({...current(t),sdp:'offer'},'fixture')
  assert(!settings(calls[1]).lessonDirection)
})

test('A49 T9 比较中开场只能沿用本人已接受的许可，不混入普通备课建议',async()=>{
  const {api,calls}=classroom(guide(direction))
  const study={id:'active-study',status:'active',methods:['先听一句','先试一次'],trials:[],checks:[]}
  const prior={language,study}
  const active={...lesson,studyId:study.id,comparison:true,ideas}
  const t=new Thread()
  t.reply(await api.chat({...active,opening:true},'fixture',undefined,[],prior),language)
  const body={...current(t),...active,sdp:'offer'}
  await api.live(body,'fixture',undefined,[],prior)
  assert.equal(settings(calls[1]).lessonDirection,direction)
  await api.live(body,'fixture',undefined,[],{language,study:{...study,status:'paused'}})
  assert(!settings(calls[2]).lessonDirection)
  for (const call of calls) assert(!settings(call).ideas)
})

test('A49 T1/T8 开场遵守备课和比较许可，非法意图不会覆盖正常回复',async()=>{
  const first={...lesson,messages:[],opening:true,ideas}
  for (const override of [{canGuide:false},{memoryRevision:null},{comparison:true},{memoryRevision:undefined}]) {
    const {api,calls}=classroom()
    await api.chat({...first,...override},'fixture')
    assert(!calls[0].tools?.some(t=>t.name==='guide_lesson'))
    assert(!settings(calls[0]).ideas)
  }
  for (const override of [{intent:'free'},{comparison:true},{memoryRevision:null},{canGuide:false}]) {
    const {api,calls}=classroom()
    await api.live({...lesson,ideas,lessonDirection:direction,messages:[{role:'assistant',text}],sdp:'offer',...override},'fixture')
    assert(!settings(calls[0]).ideas && !settings(calls[0]).lessonDirection)
  }
  for (const invalid of ['two\nlines','x'.repeat(161),'\u202einvisible']) {
    const {api}=classroom(guide(invalid))
    assert.deepEqual(await api.chat(first,'fixture'),{text})
  }
})
