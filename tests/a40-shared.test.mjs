import {test} from 'node:test'
import assert from 'node:assert/strict'
import {forecast} from './a31-fixture.mjs'
import {createProvider} from '../server/provider.mjs'
import {checkedDesk,facts,amendment,carryQuotes} from '../web/desk.js'

const material={title:'Elm | 217',layout:'ledger',kicker:'Copy',rows:[
  {section:'Goods',label:'Two bowls',detail:'green',aside:'£20'},
  {section:'Delivery',label:'Collect',detail:'June 6',aside:'Free'},
  {section:'',label:'Total',detail:'',aside:'£20'}]}
const revision=[{index:1,was:'Collect',label:'Post',detail:'June 4',aside:'£4'},
  {index:2,was:'Total',label:'Total',detail:'',aside:'£24'}]
const old={role:'user',text:'Two green bowls, please.'}
const recent=[{role:'assistant',text:'Postage is four pounds.'},{role:'user',text:'Please post them on June 4.'}]
const agreed=[old,...recent]
const desk={material,point:null,opportunity:'',quotes:[old]}

test('T4 寄送方式和合计在同一次更改，指认对照旧版，遇到半份错稿整份作废',()=>{
  const changed=amendment(material,revision)
  assert.equal(changed.rows[1].label,'Post')
  assert.equal(changed.rows[2].aside,'£24')
  assert.equal(changed.rows[1].section,'Delivery')
  assert.equal(material.rows[1].label,'Collect')
  for(const bad of [{index:17},{was:'Pickup'},{aside:'£4\nnot text'},{index:2,was:'Total'},{raw:'html'}]) {
    assert(!amendment(material,[{...revision[0],...bad},revision[1]]))
  }
  assert(!amendment(changed,revision))
})

test('T4 课堂前台可把回复和局部更新一起交付，旧单号只留下回复',async()=>{
  let edition=4
  const p=createProvider({fetchImpl:async(_,{body})=>{
    const payload=JSON.parse(body)
    const type=payload.session?.delegation?.responses||payload
    assert(type.tools.some(t=>t.name==='revise_sheet'))
    if(payload.session)return Response.json({transport:{sdp:'answer'}})
    const args={text:'I’ll post them on June 4.',title:material.title,edition,revise:revision}
    return Response.json({output:[{type:'function_call',name:'revise_sheet',status:'completed',arguments:JSON.stringify(args)}]})
  }})
  const base={language:'英语',intent:'learn',desk:{...desk,edition},canRevise:true,memoryRevision:0,messages:recent}
  const reply=await p.chat(base,'fixture')
  assert.deepEqual(reply.edit.revise,revision)
  edition++
  assert.deepEqual(await p.chat(base,'fixture'),{text:reply.text})
  await p.live({...base,sdp:'offer'},'fixture')
})

test('T4 冷启动不等备课，后到场景只给老师参考，不强制换题或生成画面',async()=>{
  const {createPreparation}=await import('../web/scenarios.js')
  const pending=Promise.withResolvers(),calls=[],late=[]
  const prep=createPreparation({scope:()=>({key:'a',language:'英语',materials:true}),
    api:name=>{calls.push(name);return pending.promise},refresh(){assert.fail()}})
  const running=prep.prepare()
  const entry=prep.take(true,scene=>late.push(scene.title))
  assert(!entry.scene && !entry.controller.signal.aborted)
  pending.resolve({scenario:{title:'A different world'}})
  await running
  assert.deepEqual(late,['A different world'])
  assert(!prep.scene() && !entry.scene)
  assert.deepEqual(calls,['scenario'])
})
test('T6 只按模型选的发言保留原文，最新改口可以撤掉旧说法。草稿、截断、背景和私人备注都不能混入',()=>{
  assert.deepEqual(carryQuotes([2,1,0],desk.quotes,recent),agreed)
  assert.deepEqual(carryQuotes([0,2],desk.quotes,recent),[old,recent[1]])
  assert.deepEqual(carryQuotes([],desk.quotes,recent),[])
  for(const bad of [[9],[-1],[0,0],['Post'],null])assert.equal(carryQuotes(bad,desk.quotes,recent),undefined)
  assert(!carryQuotes([0],[],[{...old,gapBefore:true}]))
  assert.deepEqual(carryQuotes([0],[],[{...old,openedHint:'private'}]),[old])
  assert.deepEqual(facts(checkedDesk(desk)).quotes,[old])
  assert(!checkedDesk({...desk,quotes:[{...old,private:'x'}]}).quotes)
})
test('T4 同一份引文和眼前原件送进老师、后台和制作者，不把预想当订单',async()=>{
  const calls=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const req=JSON.parse(body),visual=req.text?.format?.name==='avela_visual'
    const input=visual?JSON.parse(req.input):req.input[0].content
    calls.push(input)
    const text=visual?JSON.stringify(req.text.format.schema.properties.remember?
      {...forecast,remember:[0,1,2],revise:revision}:{change:'show',material,opportunity:''}):'All right.'
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const base={messages:recent,language:'英语',intent:'learn',desk,memoryRevision:0}
  const next=await api.visual({...base,canRevise:true,forecast:true},'fixture')
  assert.deepEqual(next.revise,revision)
  assert.deepEqual(carryQuotes(next.remember,desk.quotes,recent),agreed)
  await api.chat({...base,desk:{...desk,quotes:agreed}},'fixture')
  await api.visual({...base,desk:{...desk,quotes:agreed},brief:'Post the two bowls'},'fixture')
  assert.deepEqual(calls[0].desk.quotes,[old])
  assert(JSON.stringify(calls[1]).includes(old.text))
  assert.deepEqual(calls[2].desk.quotes,agreed)
})
