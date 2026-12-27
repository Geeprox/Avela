import {createPreparation} from '../web/scenarios.js'
import {validMaterial,facts} from '../web/desk.js'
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

test('T4 大幅分区材料在文字和语音中保住所指原文，材料不制造学习者发言',async()=>{
  const {provider,sent}=teacher()
  const rows=Array.from({length:32},(_,i)=>({
    section:i%4?'':'区 '+i,label:'展品 '+i,detail:'仅供观看的材质说明'.repeat(8),aside:'No. '+i}))
  const material={...meal,layout:'board',rows}
  const body={...scene,desk:{material,point:31,opportunity:''}}
  await provider.live({...body,sdp:'offer'},'test')
  await provider.chat({...body,opening:true},'test')
  for(const frame of [sent[0].session,sent[1]]) {
    const raw=JSON.stringify(frame.input)
    assert(raw.includes('展品 31') && raw.includes(rows[31].detail) && raw.includes('partial'))
    assert(!frame.input.slice(1).some(m=>m.role==='user'))
  }
  const t=new Thread()
  t.expose(material)
  t.write('user','区 24','英语')
  assert(t.context({intent:'learn',language:'英语',memoryRevision:0,reflection:true})[0].possibleRepeat)
})
test('T4 预测只带当前重点和最近交流，未揭示的备选没有进入课堂输入',async()=>{
  const proposal={change:'prepare',brief:'a short receipt',background:{change:'keep',view:''},highlight:'',opportunity:''}
  const {provider,sent}=teacher(proposal)
  const body={...scene,forecast:true,focus:'主动核对费用',background:{enabled:true},
    messages:Array.from({length:15},(_,i)=>({role:'user',text:'Line '+i+'!'})),
    reserve:{title:'Unseen',brief:'not yet',private:'secret content'},privateNote:'personal secret'}
  assert.equal((await provider.visual(body,'demo')).brief,proposal.brief)
  const input=JSON.parse(sent[0].input)
  assert.equal(input.recent.length,12)
  assert.equal(input.focus,body.focus)
  assert(!JSON.stringify(input).includes('secret'))
  await provider.live({...body,sdp:'offer'},'test')
  assert(!JSON.stringify(sent[1].session.input).includes('Unseen'))
  const invalid=teacher({...proposal,background:{change:'show',view:''}})
  await assert.rejects(invalid.provider.visual(body,'demo'),{status:502})
})
test('T5 对超长材料和不可信内容封闭失败，空桌面仍能交流',async()=>{
  for(const rows of [Array(33).fill(meal.rows[0]),[{...meal.rows[0],section:'bad\nheader'}],
    [{...meal.rows[0],section:'Books',href:'javascript:void 0'}]]) {
    const {provider}=teacher({...sample,material:{...meal,rows}})
    await assert.rejects(provider.visual(scene,'test'),{status:502})
  }
})

test('T4 自由图形只传坐标和可指认事实，拒绝外部引用、越界、指向不存在的对象及活动内容',()=>{
  const diagram={layout:'canvas',title:'River bend',kicker:'Park',rows:[{label:'West',detail:'Gate',aside:'',x:122,y:171}],
    drawing:{height:340,paper:'#f9eaea',paths:[{d:'M 123 140 Q 134 260 155 160 Z',fill:'#db6775',stroke:'none',width:0,target:1}]}}
  assert(validMaterial(diagram))
  const data=facts({material:diagram,point:0,opportunity:''})
  assert.deepEqual(data.map.positions,[[122,171]])
  assert.equal(data.item.label,'West')
  assert(!JSON.stringify(data).includes('paths'))
  for(const patch of [{fill:'url(https://example.org)'},{d:'M 0 0 <script>'},{d:'M 1 2 Q 99'}, {target:2},{onload:'run()'}]){
    assert(!validMaterial({...diagram,drawing:{...diagram.drawing,paths:[{...diagram.drawing.paths[0],...patch}]}}))
  }
  assert(!validMaterial({...diagram,rows:[{...diagram.rows[0],y:400}]}))
})

test('T4 备课只在当前个人版本和许可下生成，允许选择不扮演',async()=>{
  const prior={version:3,automatic:true,language:'英语',plan:{focus:'解释时间变化',profile:[{skill:'确认',finding:'有提示可问',help:'句首提示',probe:'另一个时间'}]}}
  const body={language:'英语',intent:'learn',warmup:true,memoryRevision:2,version:3,recentTitles:['海港','邮局']}
  const {provider,sent}=teacher({title:'',place:'',role:'',situation:''})
  for(const p of [{...prior,version:4},{...prior,automatic:false},{...prior,language:'法语'}])
    await assert.rejects(provider.scenario(body,'fixture',null,[],p),{status:409})
  assert.equal(sent.length,0)
  const result=await provider.scenario(body,'fixture',null,[],prior)
  assert.equal(result.scenario,null)
  const input=JSON.parse(sent.at(-1).input[0].content)
  assert.deepEqual(input.recentTitles,body.recentTitles)
  assert.equal(input.observations[0].help,'句首提示')
})
test('T4 预取在开课前就绪，离线复用不重复绘制，跨人失效，先开口不等预取',async()=>{
  const db=new Map(),storage=()=>({getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v)})
  let state={owner:'one',key:'one/1',version:1,memoryRevision:3,language:'英语',materials:true}
  const calls=[],delayed=Promise.withResolvers()
  const api=async (name,body,signal)=>{
    calls.push({name,body,signal})
    if(name==='visual')return sample
    if(state.owner==='two')await delayed.promise
    return {scenario:idea}
  }
  const prep=createPreparation({api,scope:()=>state,storage,refresh(){}})
  await Promise.all([prep.prepare(),prep.prepare()])
  assert.deepEqual(calls.map(c=>c.name),['scenario','visual'])
  assert.equal(prep.take(true).result.material.title,meal.title)
  await prep.prepare()
  assert.deepEqual(calls.at(-1).body.recentTitles,[idea.title])
  assert(!prep.scene())
  state={...state,owner:'two',key:'two/1'}
  const request=prep.prepare()
  assert.deepEqual(calls.at(-1).body.recentTitles,[])
  assert.equal(prep.take(false),undefined)
  assert(calls.at(-1).signal.aborted)
  delayed.resolve()
  await request
  assert(!prep.scene())
  await prep.prepare()
  state={...state,key:'two/2',version:2}
  assert.equal(prep.take(true),undefined)
  assert(!prep.scene())
})

test('T5 图形失效时保留经过校验的纯文本，不重试计费，也不把绘图数据带进课内',async()=>{
  const {provider,sent}=teacher({...sample,material:{...meal,layout:'canvas',drawing:{paths:[{d:'broken'}]}}})
  const result=await provider.visual(scene,'fixture')
  assert.deepEqual(result.material,meal)
  assert.equal(sent.length,1)
})
