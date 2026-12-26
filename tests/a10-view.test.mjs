import test from 'node:test'
import assert from 'node:assert/strict'
import {createPlanning} from '../web/planning.js'

const current={basis:'observed',skill:'自然追问',finding:'换话题后自己问了开课时间',support:'independent',
  provenance:{id:'new',source:'text',at:'2026-05-11T12:00:00Z'}}
const earlier={basis:'observed',skill:'自然追问',finding:'给出句首后，问了展览什么时候开门',support:'prompted',
  context:'和新邻居谈起展览',help:'给了一个英语句首',reliability:'仅有转写，发音未知',
  provenance:{id:'old',source:'voice',at:'2025-12-20T12:00:00Z'}}
const corrected={basis:'self',skill:earlier.skill,finding:'当时我照着翻译软件念的',
  provenance:{id:'statement',source:'manual',at:'2026-06-01T12:00:00Z',origin:'correction'}}
const record={language:'英语',version:4,linkedEvidence:[{finding:earlier.finding,provenance:{id:'old'}}],
  plan:{profile:[current],assessment:'留意你怎样接话',
  insights:[{skill:current.skill,assessment:'已能在熟悉活动里主动问时间',scope:'熟悉的展览',probe:'换个新搭档',
    supports:['new'],counterexamples:['old']}]}}

function classroom(t,{initial=record,request}={}) {
  const sheet={open:false,dataset:{}}
  const elements={sheet}
  const requests=[],broadcasts=[]
  const state={language:'英语',memoryRevision:2,messages:[],busy:false}
  const globals={document:globalThis.document,BroadcastChannel:globalThis.BroadcastChannel}
  t.after(()=>{for(const [k,v] of Object.entries(globals)) if(v===undefined) delete globalThis[k]; else globalThis[k]=v})
  globalThis.document={getElementById:key=>elements[key]}
  globalThis.BroadcastChannel=class {
    constructor(){state.channel=this}
    postMessage(data){broadcasts.push(data)}
  }
  const ui={
    sheet(title,html,panel){sheet.open=true;sheet.dataset.panel=panel;sheet.html=html},
    esc:x=>String(x).replaceAll('<','&lt;'),
    button:(act,label,style,icon,id)=>'<button data-act="'+act+'" data-value="'+(id||'')+'">'+label+'</button>',
    resetScene(){state.reset=true},notice(){},close(){sheet.open=false}
  }
  const p=createPlanning({
    ui,person:{id:'one',name:'Mo'},lesson:()=>({...state}),ready:()=>false,busy:()=>state.busy,
    refreshHome(){},reload(){state.reloaded=true},
    async api(route,data) {
      requests.push([route,data])
      if (route==='plan/read') return initial
      if (request) return request(route,data)
      if (route==='plan/history') return data.before===undefined ?
        {version:4,items:[current],before:'older'} : {version:4,items:[earlier]}
      if (route==='plan/correct') return {language:'英语',version:5,plan:{profile:[current,corrected]}}
      if (route==='plan/retract') return {language:'英语',version:5,plan:{profile:[current]}}
      throw Error(route)
    }
  })
  return {p,actions:p.actions,sheet,elements,requests,broadcasts,state}
}

test('从能力页按需查看过往表现，分清不同时间和帮助，来回翻页',async t=>{
  const {actions,sheet,requests}=classroom(t)
  await actions.plan()
  assert(!sheet.html.includes('evidenceHistory'))
  await actions.profile()
  assert.equal(requests.filter(([path])=>path==='plan/history').length,0)
  assert.match(sheet.html,/已能在熟悉活动里主动问时间/)
  assert.match(sheet.html,/熟悉的展览/)
  assert.match(sheet.html,/不同表现/)
  assert(sheet.html.includes(earlier.finding))
  assert.match(sheet.html,/evidenceHistory/)
  await actions.evidenceHistory()
  assert.match(sheet.html,/独立表达/)
  assert.match(sheet.html,/文字/)
  assert.doesNotMatch(sheet.html,/给出句首后/)
  await actions.earlierEvidence()
  assert.deepEqual(requests.at(-1),['plan/history',{language:'英语',memoryRevision:2,version:4,before:'older'}])
  for (const s of ['2025','语音转写','有提示',earlier.context,earlier.help,earlier.reliability,earlier.finding])
    assert(sheet.html.includes(s),s)
  assert(sheet.html.includes(record.plan.insights[0].assessment))
  assert.doesNotMatch(sheet.html,/独立表达/)
  await actions.laterEvidence()
  assert.match(sheet.html,/独立表达/)
  assert.doesNotMatch(sheet.html,/给出句首后/)
})

test('清空当前课程后仍能查看历史，单条更正只走本地档案，不触发备课',async t=>{
  const {actions,sheet,requests,elements,p,broadcasts,state}=classroom(t,{initial:{...record,plan:null}})
  await actions.profile()
  assert.match(sheet.html,/evidenceHistory/)
  await actions.evidenceHistory()
  await actions.earlierEvidence()
  actions.editEvidence('old')
  assert(sheet.html.includes(earlier.finding))
  assert.match(sheet.html,/maxlength="600"/)
  assert(!requests.some(([path])=>path==='plan/correct'))
  elements.evidenceCorrection={value:' '+corrected.finding+' '}
  await actions.confirmCorrection('old')
  assert.deepEqual(requests.at(-1),['plan/correct',{language:'英语',version:4,memoryRevision:2,evidenceId:'old',correction:corrected.finding}])
  assert.equal(p.current().version,5)
  assert(sheet.html.includes(corrected.finding) && sheet.html.includes(current.finding))
  assert(!sheet.html.includes(earlier.finding))
  assert.match(sheet.html,/本人更正/)
  assert(state.reset)
  assert.deepEqual(broadcasts,[{language:'英语',version:5}])
  assert(!requests.some(([path])=>path==='plan'))
})

test('撤回归档的一条需要确认，其他来源的记录仍可读',async t=>{
  const {actions,sheet,requests}=classroom(t)
  await actions.profile()
  await actions.evidenceHistory()
  await actions.earlierEvidence()
  actions.retract('old')
  assert(sheet.html.includes(earlier.finding))
  assert(!requests.some(([path])=>path==='plan/retract'))
  await actions.confirmRetract('old')
  assert.deepEqual(requests.at(-1),['plan/retract',{language:'英语',memoryRevision:2,version:4,evidenceId:'old'}])
  assert(sheet.html.includes(current.finding))
  assert(!sheet.html.includes(earlier.finding))
})

test('只在教师记忆中修改原始记录，旧版来源也适用。按普通文字显示档案内容',async t=>{
  const memories=[{origin:'memory',id:'linked'},{id:'a'.repeat(64)}].map(x=>({...current,
    provenance:{...current.provenance,...x},finding:'<iframe src="bad">'}))
  const {actions,sheet}=classroom(t,{initial:{...record,plan:{profile:memories}}})
  await actions.profile()
  assert.equal((sheet.html.match(/管理教师记忆/g)||[]).length,2)
  assert.doesNotMatch(sheet.html,/data-act="(?:retract|editEvidence)"|<iframe/)
  assert.match(sheet.html,/&lt;iframe/)
})

test('离开、切换语言、隐私设置、另一个标签更新时，迟到的历史不能复活',async t=>{
  const responses=[]
  const outdated={...earlier,finding:'已失效的记录'}
  const {actions,sheet,state,p}=classroom(t,{request:()=>new Promise(resolve=>responses.push(resolve))})
  for (const change of [()=>{sheet.open=false},()=>{state.language='日语'},()=>{state.memoryRevision=null},
    ()=>{state.memoryRevision++},()=>{state.channel.onmessage({data:{language:'英语',version:5}})},()=>p.cancel()]) {
    Object.assign(state,{language:'英语',memoryRevision:2})
    await actions.profile()
    const receipt=actions.evidenceHistory()
    change()
    responses.shift()({version:4,items:[outdated]})
    await receipt
    assert(!sheet.html.includes(outdated.finding))
  }
})

test('忙碌或关闭记忆时不加载记录或显示编辑入口',async t=>{
  const {actions,sheet,requests,state}=classroom(t)
  for (const [busy,revision] of [[true,2],[false,null]]) {
    Object.assign(state,{busy,memoryRevision:revision})
    await actions.profile()
    assert.doesNotMatch(sheet.html,/data-act="(?:retract|editEvidence|evidenceHistory)"/)
    await actions.evidenceHistory()
  }
  assert(!requests.some(([path])=>path==='plan/history'))
})

test('还没有记录时可以返回，内容不属于当前版本时重新读进度',async t=>{
  let stale=false
  const {actions,sheet,requests}=classroom(t,{request:()=>stale ?
    {version:3,items:[earlier]}:{version:4,items:[]}})
  await actions.profile()
  await actions.evidenceHistory()
  assert.match(sheet.html,/还没有保存的学习记录/)
  assert.match(sheet.html,/data-act="profile"/)
  assert.doesNotMatch(sheet.html,/data-act="(?:retract|editEvidence|earlierEvidence|laterEvidence)"/)
  await actions.profile()
  stale=true
  await actions.evidenceHistory()
  assert.doesNotMatch(sheet.html,/语音转写/)
  assert.equal(requests.at(-1)[0],'plan/read')
})

test('只确认选中的操作和记录，取消、空白、偏长、档案版本变化不写入',async t=>{
  const {actions,sheet,requests,state,elements}=classroom(t)
  await actions.profile()
  actions.retract('new')
  actions.cancelEvidence()
  await actions.confirmRetract('new')
  actions.editEvidence('new')
  await actions.confirmRetract('new')
  await actions.confirmCorrection('old')
  const field=elements.evidenceCorrection={focus(){},reportValidity(){},value:'   '}
  await actions.confirmCorrection('new')
  field.value='x'.repeat(601)
  await actions.confirmCorrection('new')
  state.memoryRevision++
  field.value='其实当时有提示'
  await actions.confirmCorrection('new')
  actions.retract('new')
  await actions.confirmRetract('new')
  assert(!requests.some(([path])=>['plan/retract','plan/correct'].includes(path)))
  await actions.profile()
  actions.editEvidence('new')
  await actions.confirmCorrection('new')
  assert.equal(requests.at(-1)[0],'plan/correct')
  assert.match(sheet.html,/已保存你的更正/)
})

test('更正途中切换档案版本，迟到的写入响应不覆盖新页面',async t=>{
  let complete
  const {actions,elements,sheet,state,broadcasts}=classroom(t,{request:()=>new Promise(resolve=>{complete=resolve})})
  await actions.profile()
  actions.editEvidence('new')
  elements.evidenceCorrection={value:corrected.finding}
  const pending=actions.confirmCorrection('new')
  state.memoryRevision++
  complete({language:'英语',version:5,plan:{profile:[corrected]}})
  await pending
  assert(!sheet.html.includes(corrected.finding))
  assert(!state.reset)
  assert.deepEqual(broadcasts,[])
})
