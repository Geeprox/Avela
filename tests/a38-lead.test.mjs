import assert from 'node:assert/strict'
import test from 'node:test'
import {createProvider} from '../server/provider.mjs'
import {forecast} from './a31-fixture.mjs'
import {createDesk} from '../web/studio.js'

const idea=['如果她也有过这种经历，可以分享其中意外的地方。','她如果有顾虑，可以聊自己的感受。']
const body={intent:'learn',language:'英语',memoryRevision:null,forecast:true,canPrepareIdeas:true}
const response=text=>Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
const turns=[{role:'assistant',text:'I came for a weekend and stayed three years.'},{role:'user',text:'Nice.'}]

test('同样一句话，备课能看到已展开、可能照读和未展开的差异。无须调取档案',async()=>{
  const sent=[]
  const p=createProvider({fetchImpl:async(_,{body})=>{
    sent.push(JSON.parse(JSON.parse(body).input))
    return response(JSON.stringify(forecast))
  }})
  for (const flags of [{hintAvailable:true},{afterHint:true,possibleRepeat:true}]) {
    await p.visual({...body,messages:[turns[0],{...turns[1],...flags,openedHint:'未授权的原文'}]},'fixture')
  }
  assert.notDeepEqual(sent[0],sent[1])
  assert(sent[0].recent.at(-1).hintAvailable)
  assert(sent[1].recent.at(-1).afterHint && sent[1].recent.at(-1).possibleRepeat)
  assert(!JSON.stringify(sent).includes('未授权'))
})

test('没有画面也能预想不同机会，内容只进入当下的普通教学，不作为本人发言或持久依据',async()=>{
  const sent=[]
  const p=createProvider({fetchImpl:async(_,{body})=>{
    const data=JSON.parse(body)
    if(data.text?.format?.name==='avela_visual'){
      assert(data.text.format.schema.properties.ideas)
      return response(JSON.stringify({...forecast,sound:'keep',ideas:idea}))
    }
    const items=(data.session||data).input
    sent.push(items.map(r=>typeof r.content==='string'?r.content:r.content[0].text))
    return data.session ? Response.json({transport:{sdp:'answer'}}) : response('Oh!')
  }})
  const {ideas}=await p.visual({...body,messages:turns,canPrepareClip:true},'fixture')
  assert.deepEqual(ideas,idea)
  const ongoing={...body,ideas,sdp:'offer',messages:turns,memoryRevision:0,canGuide:true}
  for (const settings of [ongoing,{...ongoing,intent:'free'},{...ongoing,memoryRevision:null},
    {...ongoing,ideas:[...ideas,'a','b']},{...ongoing,ideas:[]}]){
    await p.chat(settings,'fixture')
    await p.live(settings,'fixture')
  }
  assert(sent.slice(0,2).every(rows=>rows[0].includes(idea[0]) && rows.at(-1)==='Nice.'))
  assert(!JSON.stringify(sent.slice(2)).includes(idea[0]))
})

test('同一句短答不复活旧想法，换人或关掉备课后不接收迟到结果',async t=>{
  const paper={addEventListener(){},querySelectorAll(){return []},replaceChildren(){},classList:{toggle(){}}}
  globalThis.document={getElementById:()=>paper}
  globalThis.ResizeObserver=class {observe(){}}
  t.after(()=>{delete globalThis.document;delete globalThis.ResizeObserver})
  const messages=structuredClone(turns),seen=[]
  let pending=Promise.withResolvers(),ready=Promise.withResolvers(),active=true
  const desk=createDesk({api:()=>{ready.resolve();return pending.promise},allowed:()=>active,focus:()=>'',receipt(){},
    current:()=>({language:'英语',messages}),recentSpeakers:()=>messages.filter(m=>m.role==='user').slice(-2),
    art:()=>({direct(){},background(){},discard(){}}),update:item=>seen.push(item),now:()=>0})
  t.after(()=>desk.stop())
  const deliver=async()=>{
    pending.resolve({...forecast,ideas:idea})
    await new Promise(resolve=>setImmediate(resolve))
  }
  desk.consider(true)
  await ready.promise
  await deliver()
  assert.deepEqual(seen[0].ideas,idea)
  messages.push(...structuredClone(turns))
  assert.deepEqual(desk.ideas(),idea)
  messages.push({role:'assistant',text:'Oh.'})
  assert.equal(desk.ideas(),undefined)
  messages.push({role:'user',text:'Nice.'})
  assert.equal(desk.ideas(),undefined)
  desk.reset()
  pending=Promise.withResolvers()
  ready=Promise.withResolvers()
  desk.consider(true)
  await ready.promise
  desk.reset()
  await deliver()
  assert.equal(seen.length,1)
  active=false
  assert.equal(desk.ideas(),undefined)
})
