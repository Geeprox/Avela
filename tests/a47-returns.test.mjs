import {test} from 'node:test'
import assert from 'node:assert/strict'
import {guidance} from '../server/planning.mjs'
import {scopeLesson} from '../server/checks.mjs'

const methods=['先听示范','直接开口']
const day=n=>new Date(Date.UTC(2026,0,n)).toISOString()
function practice(n,method,windowMs) {
  const sourceId='trial-'+n
  return {method,sourceId,windowMs,source:{basis:'observed',skill:'确认听到的变化',finding:'复述了新时间',
    support:'independent',provenance:{id:sourceId,at:day(n),source:n===3?'text':'voice'}}}
}
function check(n,end,status='independent',extra={}) {
  return {sourceId:'trial-'+n,at:day(end),gapMs:(end-n)*86400000,elapsedMs:39000,material:'new',
    medium:'voice',exchange:'repaired',status,help:status==='prompted'?'prompted':'none',...extra}
}
const trials=[practice(1,methods[0],11000),practice(2,methods[1],15500),practice(3,methods[0],6200),practice(7,methods[1])]
const checks=[check(1,5),check(1,4,'prompted',{note:'昨天还跟同事练过，今天有点累'}),check(1,6),check(2,5,'notYet',{exchange:'missed'}),
  check(2,9,'independent',{material:'familiar'}),check(3,5,'independent',{medium:undefined,exchange:undefined}),
  check(7,8,'invalid',{help:'transcript'})]
const study={status:'active',methods,trials,checks,id:'only-me'}
const details=(e=study,budget)=>guidance({study:e},true,budget).study

test('同一练习的三次复测只贡献一次初次表现，保留后来反转和另一种练法穿插的事实',()=>{
  const view=details()
  assert.equal(view.byMethod[0].independent,3)
  const [a,b]=view.returns
  assert.deepEqual(a.first,{assisted:1,independent:0,notYet:0})
  assert.equal(a.changed,1)
  assert.equal(a.unchecked,1)
  assert.equal(b.first.notYet,1)
  assert.equal(b.unchecked,1)
  assert(!b.beforeIndependent)
  assert.deepEqual(a.beforeIndependent,{voiceMs:11000,textMs:6200,otherPractices:1,unknown:0,at:day(5)})
  assert.equal(view.trials.find(t=>t.at===day(3)).order,3)
  assert(view.trials.some(t=>t.checks.some(c=>c.note?.includes('同事'))))
  assert(!JSON.stringify(view).includes('trial-'))
})

test('时间或条件未知不能算零投入，重复来源和同刻、未遇见、受干扰的换题不充当独立的延迟复访',()=>{
  const next={...study,trials:[...trials,trials[0]],checks:[check(1,1),check(2,4,'unobserved'),check(7,9),
    check(3,6,'independent',{exchange:'unclear'}),check(1,4,'independent',{gapMs:1})]}
  const result=details(next)
  assert.equal(result.trials.length,4)
  assert.equal(result.returns[0].unchecked,2)
  assert(!result.returns[0].beforeIndependent)
  assert.deepEqual(result.returns[1].beforeIndependent,{voiceMs:15500,otherPractices:2,unknown:1,at:day(9)})
  for (const limit of [420,1200,2050,3800]) {
    const small=details(next,limit)
    assert(Buffer.byteLength(JSON.stringify(small))<=limit)
    if(small.returns)assert.deepEqual(small.returns,result.returns)
  }
})

test('中止、撤回和没有同意比较的课堂都拿不到旧结果',()=>{
  const record={language:'英语',study}
  assert(!guidance(scopeLesson(record,{intent:'learn'}),true)?.study)
  assert(!guidance({...record,study:{...study,status:'paused'}},true)?.study)
  const result=details({...study,trials:trials.slice(1)})
  assert(!result.returns[0].beforeIndependent)
  assert(!JSON.stringify(result).includes('昨天还'))
})
