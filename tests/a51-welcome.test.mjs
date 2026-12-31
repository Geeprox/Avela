import test from 'node:test'
import assert from 'node:assert/strict'
import {createCoach} from '../web/coach.js'
import {createPreparation} from '../web/scenarios.js'
import {createProvider} from '../server/provider.mjs'

const language='英语',version=3,memoryRevision=1
const scope={language,version,memoryRevision,owner:'one',key:'one.3',materials:true}
const ideas=['不急着给句首，听她想往哪儿聊。']
const scene={title:'午后的码头',role:'船员',place:'码头',situation:'今天的最后一班船已经开走了。'}
const direct={title:'',role:'',place:'',situation:''}
const prior={language,version,automatic:true,plan:{focus:'和朋友聊出行'}}
const base={language,intent:'learn',messages:[],memoryRevision,canGuide:true}

function fixture(t,result) {
  const calls=[],updates=[],storage=new Map(),state={...scope},room={...base,messages:[]}
  const prep=createPreparation({scope:()=>state,refresh(){},storage:()=>({
    getItem:key=>storage.get(key)||null,setItem:(k,v)=>storage.set(k,v)
  }),api:async name=>{calls.push(name);return name==='scenario'?result:{}}})
  const coach=createCoach({current:()=>room,allowed:()=>true,recentSpeakers:()=>room.messages.filter(m=>m.role==='user'),
    update:info=>updates.push(info),focus:()=>room.focus,api:async()=>({ideas:[]})})
  t.after(coach.stop)
  return {prep,calls,updates,coach,storage,state,room}
}

test('T7 没有情境或关掉画面仍可备课。同一题材不再上台，教法可以保留，存储只记标题',async t=>{
  for(const scenario of [null,scene]) {
    const {prep,calls,storage,state}=fixture(t,{scenario,ideas})
    state.materials=false
    await prep.prepare()
    const first=prep.take(true)
    assert.deepEqual(first.ideas,ideas)
    assert.equal(first.scene||null,scenario)
    await prep.prepare()
    const next=prep.take(true)
    assert(!next.scene)
    assert.deepEqual(next.ideas,ideas)
    assert.deepEqual(calls,['scenario','scenario'])
    assert(!JSON.stringify([...storage]).includes(ideas[0]))
    await prep.prepare()
    state.key='two.3'
    assert.equal(prep.take(true),undefined)
  }
})

test('T1/T7 晚到的想法不换场，不追上已开口的人，不跨到下一位或下一门语言',async t=>{
  for(const change of ['none','switch','spoke','decline']) {
    const pending=Promise.withResolvers()
    const {prep,calls,updates,coach,room,state}=fixture(t,pending.promise)
    const task=prep.prepare(),key=state.key
    const entry=prep.take(change!=='decline',(scene,usage,notes)=>{
      coach.suggest(scene,notes,{version,valid:()=>key===state.key})
    })
    if(change==='switch')state.key='two.3'
    if(change==='spoke')room.messages.push({role:'user',text:'换个话题吧。'})
    pending.resolve({scenario:null,ideas})
    await task
    assert(!entry?.scene && !prep.scene())
    assert.deepEqual(calls,['scenario'])
    assert.deepEqual(updates,change==='none'?[{ideas}]:[])
    room.language='法语'
    assert.equal(coach.ideas(),undefined)
  }
})

test('T7/T8 老师先开口，短答后仍可用上次的想法。本人已经接手、变更许可或旧档案变化后就放下',async t=>{
  for(const change of ['answered','changed','space','role','focus']) {
    const {coach,room,state}=fixture(t)
    room.rolePlay=3
    const key=state.key
    coach.suggest(null,ideas,{version,valid:()=>key===state.key})
    assert.deepEqual(coach.facts(),{ideas,preparationVersion:version})
    room.messages.push({role:'assistant',text:'A whole year!',rolePlay:3})
    coach.consider(true)
    await new Promise(done=>setTimeout(done,10))
    room.messages.push({role:'user',text:'Nice.',rolePlay:3})
    assert.deepEqual(coach.ideas(),ideas)
    if(change==='answered')room.messages.push({role:'assistant',text:'It felt like a day.',rolePlay:3})
    if(change==='changed')state.key='one.4'
    if(change==='role')room.rolePlay=4
    if(change==='focus')room.focus='聊聊你自己的事'
    if(change==='space')room.messages.at(-1).leftSpace=true
    assert.equal(coach.ideas(),undefined)
    assert.equal(coach.facts().preparationVersion,undefined)
  }
})

test('T7/T8 备课想法进入文字和语音资料，不会成为发言。复访前另一端撤回也能拦住',async()=>{
  const calls=[]
  const teacher=createProvider({fetchImpl:async(url,{body})=>{
    const p=JSON.parse(body)
    calls.push(p.session||p)
    if(p.session)return Response.json({transport:{sdp:'answer'}})
    const text=p.text?.format?.name==='avela_scenario'?JSON.stringify({...direct,ideas}):'Hello!'
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const prepared=await teacher.scenario({...base,version,warmup:true},'fixture',null,[],prior)
  assert.equal(prepared.scenario,null)
  assert.deepEqual(prepared.ideas,ideas)
  const request={...base,opening:true,ideas:prepared.ideas,preparationVersion:version}
  for(const record of [prior,{...prior,version:version+1},{...prior,automatic:false},null]) {
    await teacher.chat(request,'fixture',null,[],record)
    await teacher.live({...request,sdp:'offer'},'fixture',null,[],record)
    for(const {input,instructions} of calls.slice(-2)) {
      assert.equal(JSON.stringify(input[0]).includes(ideas[0]),record===prior)
      assert(!JSON.stringify(input.slice(1)).includes(ideas[0]) && !instructions.includes(ideas[0]))
    }
  }
  const staged={...request,scene:'custom',rolePlay:1,situation:'过期的情境'}
  const removed={...prior,version:4,plan:null,automatic:false}
  const count=calls.length
  await assert.rejects(teacher.chat(staged,'fixture',null,[],removed),{status:409})
  await assert.rejects(teacher.live({...staged,sdp:'offer'},'fixture',null,[],removed),{status:409})
  assert.equal(calls.length,count)
  await assert.rejects(teacher.scenario({...base,comparison:true,version,warmup:true},'fixture',null,[],prior),{status:409})
})
