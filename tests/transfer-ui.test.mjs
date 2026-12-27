import test from 'node:test'
import assert from 'node:assert/strict'
import {createTransfer} from '../web/transfer.js'

const task = {
  place:'春日的车站',partner:'咖啡摊摊主',skill:'问问对方的计划',
  opening:'I finally have a day off!',hint:'可以问问去哪里。'
}
const result = {
  status:'independent',item:{text:'自己问了计划',evidence:'Any plans?'},feedback:'接住了对方的话。'
}

// 只提供课堂对话框的边界，验证页面交互和异步请求互相独立。
function classroom(t,fields={}) {
  const panel = new EventTarget()
  panel.dataset = {}
  const elements = {
    sheet:panel,transferAnswer:{value:'Any plans?'},transferSupport:{value:'none'},
    inside:{querySelectorAll:()=>[]}
  }
  const dom = new EventTarget()
  dom.getElementById=id=>elements[id]
  const original = globalThis.document
  globalThis.document = dom
  t.after(()=>{ if (original) globalThis.document = original; else delete globalThis.document })
  const ui = {
    sheet(title,body,panelName) {
      Object.assign(panel,{title,body,open:true})
      panel.dataset.panel = panelName
    },
    button:(action,label)=>'<button data-act="'+action+'">'+label+'</button>',
    esc:String,notice:message=>notices.push(message),
    close(){ panel.open=false; panel.dispatchEvent(new Event('close')) }
  }
  const lesson = {goal:'继续接话',scene:'free',language:'英语',memoryRevision:3,...fields}
  const requests=[],saved=[],notices=[]
  const practice = createTransfer({
    context:()=>({...lesson}),ui,ready:()=>true,busy:()=>false,receipt(){},
    save:async(item,revision)=>{ saved.push({item,revision}); return true },
    api(route,body,signal) {
      return new Promise(resolve=>requests.push({route,body,signal,resolve}))
    }
  })
  const {actions} = practice
  actions.transfer()
  return {actions,practice,ui,lesson,panel,requests,saved,notices}
}

test('跳过后即使出题请求迟到也不能弹回旧场景',async t=>{
  const {actions,requests,ui,panel,notices} = classroom(t)
  assert.equal(requests.length,0)
  const pending = actions.prepareTransfer()
  const [scene] = requests
  assert.equal(scene.body.phase,'scene')
  actions.skipTransfer()
  assert.equal(panel.open,false)
  assert.equal(scene.signal.aborted,true)
  ui.sheet('新的目标','想聊工作','goal')
  scene.resolve({task})
  await pending
  assert.equal(panel.title,'新的目标')
  assert.deepEqual(notices,[])
})

test('评估未返回也能离开，换目标后迟到结果不会打扰当前课堂',async t=>{
  const {actions,requests,lesson,ui,panel,notices} = classroom(t)
  const pending = actions.prepareTransfer()
  requests[0].resolve({task})
  await pending
  assert.match(panel.body,/day off!/)
  assert.doesNotMatch(panel.body,/问问去哪里/)
  const assessing = actions.assessTransfer()
  assert.equal(requests[1].body.phase,'assess')
  assert.match(panel.body,/稍后再看/)
  ui.close()
  assert.equal(panel.open,false)
  lesson.goal = '谈谈晚餐'
  requests[1].resolve(result)
  await assessing
  assert.equal(panel.open,false)
  assert.deepEqual(notices,[])
  actions.transfer()
  assert.doesNotMatch(panel.body,/自己问了计划/)
  assert.match(panel.body,/prepareTransfer/)
})

test('提示被揭示后保留求助事实，查看反馈并不会保存，只有显式确认才写入',async t=>{
  const {actions,ui,panel,requests,saved} = classroom(t)
  const pending = actions.prepareTransfer()
  requests[0].resolve({task})
  await pending
  actions.hintTransfer()
  assert.match(panel.body,/可以问问去哪里/)
  const assessing = actions.assessTransfer()
  assert.equal(requests[1].body.shownHint,true)
  ui.close()
  const item = {...result.item,text:'有提示后完成',support:'prompted'}
  requests[1].resolve({...result,status:'prompted',item})
  await assessing
  assert.equal(panel.open,false)
  actions.transfer()
  assert.match(panel.body,/有提示后完成/)
  assert.deepEqual(saved,[])
  await actions.saveTransfer()
  assert.deepEqual(saved,[{item,revision:3}])
  assert.equal(panel.open,false)
})

test('选择本次不记仍可答题，但没有保存入口',async t=>{
  const {actions,panel,requests,saved} = classroom(t,{memoryRevision:null})
  const pending = actions.prepareTransfer()
  requests[0].resolve({task})
  await pending
  const assessing = actions.assessTransfer()
  requests[1].resolve(result)
  await assessing
  assert.match(panel.body,/仅本次查看/)
  assert.doesNotMatch(panel.body,/saveTransfer/)
  await actions.saveTransfer()
  assert.deepEqual(saved,[])
})
