import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {Thread} from '../web/thread.js'
import {teach} from '../deploy/teaching.mjs'

const meal={title:'Salt & Bay',kicker:'TODAY',layout:'list',rows:[
  {label:'Rockfish',detail:'roasted lemon',aside:'£14'},
  {label:'Leek tart',detail:'with herbs',aside:'£9'}]}
const idea={title:'晚饭',place:'港口',role:'船员',situation:'雨要来了，决定在哪里用餐。'}
const scene={intent:'learn',language:'英语',scene:'custom',rolePlay:1,situation:idea.situation,elapsedSeconds:124}
const sample={change:'show',material:meal,opportunity:'朋友要赶船，弄清她能等多久。'}
function teacher(payload=sample) {
  const sent=[]
  const provider=createProvider({fetchImpl:async(url,req)=>{
    sent.push(JSON.parse(req.body))
    if (url.endsWith('sessions')) return Response.json({transport:{sdp:'ok'}})
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(payload)}]}]})
  }})
  return {provider,sent}
}
test('T4 只为当前愿望快速构思，保留个性线索，去掉长计划与无关陈年记录',async()=>{
  const {provider,sent}=teacher(idea)
  const result=await provider.scenario({...scene,goal:'练习委婉拒绝'},'demo',undefined,[],
    {language:'英语',plan:{focus:'先征求同伴意见',course:[{activity:'无关的过往'.repeat(2000)}]}})
  assert.deepEqual(result.scenario,idea)
  const raw=JSON.stringify(sent[0])
  assert(raw.includes('委婉拒绝') && raw.includes('先征求同伴意见'))
  assert(!raw.includes('无关的过往'))
  assert(Buffer.byteLength(raw)<4800)
  assert.equal(sent[0].model,'gpt-5.6-luna')
})
test('T2 T4 现场材料走两端，文字与 Live 看到同一次指向。指向本身不算学员说过的话',async()=>{
  const {provider,sent}=teacher()
  const events=[]
  const result=await teach({path:'/api/visual',input:{...scene,learnerSession:'mock'},signal:new AbortController().signal,
    vault:{get:async()=>'test'},provider,exchange:async(phase)=>{events.push(phase);return {context:[],prior:undefined}}})
  assert.deepEqual(events,['prepare','finish'])
  assert.deepEqual(result.material,meal)
  const body={...scene,desk:{material:result.material,point:1,opportunity:result.opportunity}}
  await provider.live({...body,sdp:'offer'},'test')
  await provider.chat({...body,opening:true},'test')
  for(const frame of [sent[1].session,sent[2]]) {
    const raw=JSON.stringify(frame.input)
    assert(raw.includes('Leek tart') && raw.includes('赶船') && raw.includes('124'))
    assert(!frame.input.slice(1).some(m=>m.role==='user'))
  }
})
test('T5 缺材料、恶意输出或坏格式不向 Live 注入可执行指令，关闭教学不做旁路分析',async()=>{
  const {provider,sent}=teacher({...sample,material:{...meal,onclick:'run()'}})
  await assert.rejects(provider.visual({...scene,intent:'free'},'test'),{status:403})
  assert.equal(sent.length,0)
  await assert.rejects(provider.visual(scene,'test'),{status:502})
  await provider.live({...scene,sdp:'ok',desk:{material:meal,point:100,opportunity:'bad-input'}},'test')
  assert(!JSON.stringify(sent.at(-1)).includes('bad-input'))
})

test('T6 先说的词不被后来出现的材料污染，照读不算独立表达，换材料能另作判断',()=>{
  const t=new Thread()
  const read=()=>t.context({intent:'learn',language:'英语',memoryRevision:0,reflection:true})
  t.write('user','Leek tart','英语')
  t.expose(meal)
  t.beginAudio('英语')
  t.fragment({role:'user',delta:'Leek ',start_ms:10,end_ms:410})
  t.fragment({role:'user',delta:'tart!',start_ms:2500,end_ms:3830})
  t.write('user','Would we have time to split one before the ferry?','英语')
  const messages=read()
  assert.deepEqual(messages.map(m=>!!m.possibleRepeat),[false,true,true,false])
  assert(!JSON.stringify(messages).includes('Rockfish'))
  assert(!t.context({intent:'free'}).some(m=>m.possibleRepeat))
  t.separate()
  t.write('user','Leek tart','英语')
  assert(!read()[0].possibleRepeat)
})
