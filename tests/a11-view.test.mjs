import test from 'node:test'
import assert from 'node:assert/strict'
import {createPlanning} from '../web/planning.js'
import {journeyView} from '../web/journey.js'

const study={id:'one',status:'proposed',question:'怎样接住新话题？',burden:'可能多花两分钟',check:'试试能否独立追问',
  methods:['先听示范','先自己想'],trials:[],checks:[]}
const source={basis:'observed',support:'prompted',help:'给了句首',finding:'问了对方学陶艺的原因',
  provenance:{id:'origin',at:'2026-05-01T10:00:00Z',source:'text'}}
const trial={method:study.methods[0],sourceId:'origin',source,effort:'花了一分钟',reflection:{basis:'self',finding:'我更喜欢示范'}}
const check={sourceId:'origin',at:'2026-05-03T10:00:00Z',gapMs:172800000,elapsedMs:4300,place:'旅馆前台',
  partner:'接待员',skill:'追问原因',status:'independent',help:'none',material:'new',note:'<b>没有排练</b>'}
const active={...study,status:'active',trials:[trial],checks:[check]}
const ui={esc:value=>String(value).replaceAll('<','&lt;'),
  button:(act,label,style,icon,id)=>'<button data-act="'+act+'" data-value="'+(id||'')+'">'+label+'</button>'}
const render=(data,busy=false,plan=null)=>journeyView({record:{plan,language:'英语',study:data},person:{name:'Me'},tab:'plan',busy,...ui})

test('没有计划也能了解提议，普通课和没有依据的旧版评语不显示比较',()=>{
  const proposal=render(study)
  for(const word of [...study.methods,study.check,study.question,study.burden,'接受','暂停','discardStudy','acceptStudy','beginClass'])
    assert(proposal.includes(word),word)
  assert.doesNotMatch(proposal,/tryStudy|resumeStudy|data-act="pauseStudy"/)
  assert.doesNotMatch(render(null,false,{comparison:{observations:'效果更好'}}),/效果更好|j-study/)
  assert.doesNotMatch(render(study,true),/acceptStudy|discardStudy/)
})

test('练法保留各自的当场帮助、本人感受、后续情境、间隔及耗时，同一表现可以再试',()=>{
  const page=render(active)
  for(const part of [...study.methods,source.finding,source.help,trial.effort,trial.reflection.finding,
    check.partner,check.place,check.skill,'2 天','4 秒','文字','新材料','独立完成','&lt;b>','pauseStudy']) assert(page.includes(part),part)
  assert.match(page,/data-act="tryStudy" data-value="origin"/)
  assert.doesNotMatch(page,/<b>没有排练|获胜|排名|更有效/)
  assert.doesNotMatch(render(active,true),/tryStudy|pauseStudy/)
  const paused=render({...active,status:'paused'})
  assert.match(paused,/resumeStudy/)
  assert.doesNotMatch(paused,/tryStudy|pauseStudy/)
})

test('受干扰、提示、无机会和未达成分开呈现，冲突时也不能声称是独立完成',()=>{
  for(const [delta,label] of [
    [{material:'familiar'},'见过'],[{material:'interference'},'干扰'],[{material:'unsure'},'不确定'],
    [{help:'prompted'},'提示'],[{help:'imitated'},'模仿'],[{status:'notYet'},'未达成'],
    [{status:'unobserved'},'未能观察'],[{status:'invalid'},'不作判断']
  ]) {
    const text=render({...active,checks:[{...check,...delta}]})
    assert(text.includes(label),label)
    assert.doesNotMatch(text,/独立完成/)
  }
})

function setup(t,{initial=study,send}={}) {
  const calls=[],updates=[],sheet={open:false,dataset:{}}
  const state={language:'英语',memoryRevision:4,messages:[]}
  const globals={document:globalThis.document,BroadcastChannel:globalThis.BroadcastChannel}
  t.after(()=>{for(const [k,v] of Object.entries(globals)) if(v===undefined) delete globalThis[k]; else globalThis[k]=v})
  globalThis.document={getElementById:key=>key==='sheet'?sheet:null}
  globalThis.BroadcastChannel=class {
    constructor(){state.channel=this}
    postMessage(data){updates.push(data)}
  }
  let record={language:'英语',version:2,plan:null,study:initial}
  const p=createPlanning({ui:{...ui,sheet(title,html,panel){Object.assign(sheet,{open:true,html,dataset:{panel}})},
    resetScene(){state.reset=true},notice(){},close(){sheet.open=false}},person:{id:'id',name:'Lin'},
    busy:()=>!!state.busy,ready:()=>false,lesson:()=>state,refreshHome(){},reload(){state.reload=true},
    api:async(path,body)=>{
      if (path==='plan/read') return record
      calls.push([path,body])
      if (send) return send(body)
      const status=body.action==='pause'?'paused':'active'
      const next=body.action==='discard'?null:{...record.study,status,id:'study-'+record.version}
      return record={...record,version:record.version+1,study:next}
    }})
  return {p,actions:p.actions,state,sheet,calls,updates}
}

test('先本人接受，才可暂停恢复，删除还有单独确认；不调用备课接口',async t=>{
  const {actions,p,sheet,calls,updates}=setup(t)
  await actions.plan()
  await actions.pauseStudy(study.id)
  assert.equal(calls.length,0)
  await actions.acceptStudy(study.id)
  assert.deepEqual(calls.at(-1),['plan/study',{language:'英语',memoryRevision:4,version:2,action:'accept',studyId:'one'}])
  assert.match(sheet.html,/pauseStudy/)
  await actions.pauseStudy(p.current().study.id)
  assert.match(sheet.html,/resumeStudy/)
  await actions.resumeStudy(p.current().study.id)
  const id=p.current().study.id
  actions.discardStudy(id)
  assert.match(sheet.html,/confirmDiscardStudy/)
  assert.equal(calls.length,3)
  actions.cancelDiscardStudy()
  await actions.confirmDiscardStudy(id)
  assert.equal(calls.length,3)
  actions.discardStudy(id)
  await actions.confirmDiscardStudy(id)
  assert(!p.current().study)
  assert.deepEqual(calls.map(([,b])=>b.action),['accept','pause','resume','discard'])
  assert.deepEqual(updates.map(x=>x.version),[3,4,5,6])
})

test('外部面板只交保存凭据和本人说明，不接受前端判定，不重绘练习；主课堂可在通话时停止',async t=>{
  const {p,state,sheet,calls,updates}=setup(t,{initial:active})
  await p.sync()
  Object.assign(sheet,{open:true,html:'practice',dataset:{panel:'transfer'}})
  const data={studyId:active.id,version:2,receipt:'ticket',material:'new',note:'很轻松'}
  assert.equal(await p.changeStudy('save',{...data,version:0}),false)
  assert.equal(await p.changeStudy('save',{...data,studyId:'old'}),false)
  assert.equal(calls.length,0)
  assert.equal(await p.changeStudy('save',{...data,status:'independent',action:'discard'}),true)
  assert.deepEqual(calls[0],['plan/study',{...data,action:'save',language:'英语',memoryRevision:4}])
  state.busy=true
  assert.equal(await p.changeStudy('pause'),true)
  assert.equal(p.current().study.status,'paused')
  assert.deepEqual(updates.map(x=>x.version),[3,4])
  assert(sheet.open && sheet.html==='practice' && !state.reset)
})

test('失效按钮和私密课不提交，切换用户、权限、语言时迟到回执不进入当前界面',async t=>{
  const pending=[]
  const {p,actions,state,calls,updates}=setup(t,{initial:active,send:()=>new Promise(resolve=>pending.push(resolve))})
  await actions.plan()
  state.memoryRevision++
  await actions.pauseStudy(active.id)
  state.memoryRevision=null
  assert.equal(await p.changeStudy('pause'),false)
  assert.equal(calls.length,0)
  for(const switchOut of [()=>state.memoryRevision++,()=>{state.language='日语'},()=>p.cancel()]) {
    Object.assign(state,{language:'英语',memoryRevision:4})
    await actions.plan()
    const request=p.changeStudy('pause')
    assert.equal(await p.changeStudy('pause'),false)
    switchOut()
    pending.shift()({language:'英语',version:3,study:{...active,status:'paused'}})
    assert.equal(await request,false)
    assert.notEqual(p.current()?.version,3)
  }
  assert.deepEqual(updates,[])
})

test('请求教学提议时课后可以直接打开，即使没有当堂评语，也不能代替本人接受',async t=>{
  const {p,actions,state,sheet,calls}=setup(t)
  Object.assign(state,{intent:'learn',comparison:true,messages:[{role:'user',text:'我想了解两种办法'}]})
  await p.sync()
  assert.match(p.summary(),/data-act="reviewStudy"/)
  await actions.reviewStudy()
  assert(sheet.html.includes(study.question))
  assert.match(sheet.html,/acceptStudy/)
  assert.equal(calls.length,0)
  state.comparison=false
  assert.doesNotMatch(p.summary(),/reviewStudy/)
})

test('本次拒绝和只聊天时不提供新实验或验证，仍可暂停',async t=>{
  const {p,actions,sheet,state,calls}=setup(t,{initial:active})
  for (const mode of [{intent:'free',stopComparison:false},{intent:'learn',stopComparison:true}]) {
    Object.assign(state,mode)
    await actions.plan()
    assert.doesNotMatch(sheet.html,/tryStudy|acceptStudy|resumeStudy/)
    assert.match(sheet.html,/pauseStudy/)
    assert.equal(await p.changeStudy('save',{studyId:active.id,version:2,receipt:'stay',material:'new'}),false)
  }
  assert.equal(calls.length,0)
  assert.equal(await p.changeStudy('pause'),true)
  await actions.plan()
  assert.doesNotMatch(sheet.html,/resumeStudy/)
  await actions.resumeStudy(p.current().study.id)
  assert.equal(calls.length,1)
})

test('请求失败提示仍可重试，取消后到达的回复不会覆盖进度',async t=>{
  const pending=Promise.withResolvers()
  let attempts=0
  const {actions,sheet,p,updates,state}=setup(t,{send:async()=>{
    if (!attempts++) throw {status:503,safeMessage:'暂时保存不了'}
    return pending.promise
  }})
  Object.assign(state,{comparison:true,intent:'learn',messages:[{role:'user',text:'好的'}]})
  await actions.plan()
  await actions.acceptStudy(study.id)
  assert.match(sheet.html,/暂时保存不了/)
  assert.match(sheet.html,/acceptStudy/)
  assert.doesNotMatch(p.summary(),/重新评估|暂时保存不了/)
  const second=actions.acceptStudy(study.id)
  p.cancel()
  pending.resolve({language:'英语',version:3,study:active})
  await second
  assert.equal(p.current(),null)
  assert.doesNotMatch(sheet.html,/pauseStudy/)
  assert.deepEqual(updates,[])
})

test('从外部暂停后打开旅程，更新结束便显示最新比较状态',async t=>{
  const pending=Promise.withResolvers()
  const {actions,sheet,p}=setup(t,{initial:active,send:()=>pending.promise})
  await p.sync()
  const action=p.changeStudy('pause')
  await actions.plan()
  assert.match(sheet.html,/正在更新/)
  pending.resolve({language:'英语',version:3,study:{...active,status:'paused'}})
  assert.equal(await action,true)
  assert.match(sheet.html,/resumeStudy/)
})
