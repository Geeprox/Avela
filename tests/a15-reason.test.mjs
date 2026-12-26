import assert from 'node:assert/strict'
import {test} from 'node:test'
import {guidance,request} from '../server/planning.mjs'
import {brief,course,language,start} from './a15-cases.mjs'

const priorFact={basis:'observed',skill:'接住变化',finding:'自行说明对方换了工作',support:'independent',
  evidence:'读到消息后打字回应',help:'未见提示',context:'谈近况',reliability:'只见文字',
  provenance:{id:'source-text',source:'text',at:'2026-03-03T12:00:00Z'}}
const contrast={...priorFact,finding:'借助提示才说清对方已经搬家',support:'prompted',
  evidence:'提示后口头回应',help:'老师指出了时间词',context:'说起住处',reliability:'只有转写',
  provenance:{id:'source-voice',source:'voice',at:'2026-03-07T13:00:00Z'}}
const judgment={skill:'理解变化',assessment:'能抓住部分生活变化',scope:'见过的材料',probe:'换了话题还需要提示吗？',
  supports:['source-text'],counterexamples:['source-voice']}
const plan={...course('change'),profile:[priorFact],insights:[judgment]}
const prior={language,brief,plan,history:[contrast]}
function prepare(record) {
  const {payload,read}=request('plan','stub','',{...start,memories:[]},record)
  const {previous}=JSON.parse(payload.input[0].content)
  return {previous,revise:insights=>read(JSON.stringify({...course('share'),decision:'revise',insights}))}
}

test('T7 本人愿望与具体目标都能进入下次课堂，只有一个时不重复',()=>{
  assert.equal(guidance(prior).goal,brief)
  assert.equal(guidance(prior).destination,plan.destination)
  for (const record of [{plan},{plan,brief:plan.destination}]) {
    assert.equal(guidance(record).goal,plan.destination)
    assert(!('destination' in guidance(record)))
    assert.equal(prepare(record).previous.destination,plan.destination)
  }
})

test('T6/T7 课堂用原来的帮助、媒介和条件理解正反例，备课只引用本次列出的事实',()=>{
  const record={...prior,history:[{...priorFact,probe:'再看一次'},contrast]}
  const advice=guidance(record)
  assert.deepEqual(advice.insights,[{...judgment,
    supports:[{skill:priorFact.skill,evidence:priorFact.evidence,finding:priorFact.finding,support:'independent',help:'未见提示',context:'谈近况',reliability:'只见文字',
      provenance:{source:'text',at:priorFact.provenance.at}}],
    counterexamples:[{skill:contrast.skill,evidence:contrast.evidence,finding:contrast.finding,support:'prompted',help:'老师指出了时间词',context:'说起住处',reliability:'只有转写',
      provenance:{source:'voice',at:contrast.provenance.at}}]}])
  const {previous,revise}=prepare(record)
  assert.deepEqual(previous.insights,[{...judgment,supports:['previous:0'],counterexamples:['history:0']}])
  assert.deepEqual(revise(previous.insights).insights,[judgment])
  for (const fact of [priorFact,contrast]) {
    assert(!JSON.stringify({advice,previous}).includes(fact.provenance.id))
    assert.equal(JSON.stringify(previous).split(fact.finding).length,2)
  }
  const reordered=prepare({plan:{...plan,profile:[]},history:[contrast,priorFact]})
  assert.deepEqual(reordered.previous.insights,[{...judgment,supports:['history:1'],counterexamples:['history:0']}])
  assert.deepEqual(reordered.revise(reordered.previous.insights).insights,[judgment])
  assert(!reordered.revise(previous.insights).insights)
})

test('T6 关联里的原始记录可供核对，获准的当前观察笔记仍可用，缺少的帮助不补写',()=>{
  const pair={before:priorFact,after:contrast,material:'changed',outcome:'unclear'}
  const record={plan:{...plan,profile:[]},connections:[pair]}
  assert.deepEqual(guidance(record).insights,guidance(prior).insights)
  const {previous,revise}=prepare(record)
  assert.deepEqual(previous.insights,[{...judgment,supports:['history:0'],counterexamples:['history:1']}])
  assert.deepEqual(revise(previous.insights).insights,[judgment])
  const {help,...fact}=priorFact
  const memory={...fact,provenance:{...fact.provenance,origin:'memory'}}
  const journal={...prior,plan:{...plan,profile:[memory]}}
  assert.equal(guidance(journal).insights[0].supports[0].help,undefined)
  assert.deepEqual(prepare(journal).previous.insights[0].supports,['previous:0'])
  const joined={...prior,connections:[pair]}
  assert.deepEqual(prepare(joined).previous.insights,prepare(prior).previous.insights)
  assert.deepEqual(guidance(joined).insights,guidance(prior).insights)
  const conflict={...prior,connections:[{...pair,after:{...contrast,help:'给出了整句'}}]}
  assert(!guidance(conflict).insights)
  assert(!prepare(conflict).previous.insights)
})

test('T6/T8 缺失、冲突或重复的依据使整条判断失效，不能靠界面摘要或自述补足',()=>{
  const linkedEvidence=[{finding:contrast.finding,provenance:{id:'source-voice'}}]
  const invalid=[
    {...prior,history:[],linkedEvidence},
    {...prior,history:[contrast,contrast]},
    {...prior,history:[contrast,{...priorFact,support:'imitated'}]},
    {...prior,plan:{...plan,profile:[priorFact,priorFact]}},
    ...['self','hypothesis','unknown'].map(basis=>({...prior,history:[{...contrast,basis}]})),
    ...[{at:'invalid'},{at:'2026-02-31T00:00:00Z'},{at:16},{source:'manual'},{source:'other'},
      {origin:'memory'},{origin:'correction'}].map(p=>({...prior,
      history:[{...contrast,provenance:{...contrast.provenance,...p}}]})),
    ...[{help:{}},{finding:' '},{evidence:''},{support:'bad'}].map(fields=>({...prior,history:[{...contrast,...fields}]})),
    ...[{supports:[]},{supports:['source-text','source-text']},{counterexamples:['source-voice','source-text']},
      {counterexamples:['source-voice','missing']},{counterexamples:null},{counterexamples:'source-voice'}]
      .map(fields=>({...prior,plan:{...plan,insights:[{...judgment,...fields}]}}))
  ]
  for (const record of invalid) {
    for (const advice of [guidance(record),prepare(record).previous]) {
      assert(!advice.insights)
      assert(!JSON.stringify(advice).includes(judgment.assessment))
      assert.equal(advice.goal,brief)
    }
  }
  const valid={...judgment,counterexamples:[]}
  const record={plan:{...plan,insights:[judgment,valid]}}
  assert.deepEqual(guidance(record).insights.map(row=>row.counterexamples),[[]])
  assert.deepEqual(prepare(record).previous.insights,[{...valid,supports:['previous:0']}])
})

test('T6/T8 重新备课时伪造、重复或失效的引用不能恢复一条判断，其他判断仍可正常调整',()=>{
  const {revise,previous}=prepare(prior)
  const [row]=previous.insights
  for (const invalid of [judgment,{...row,supports:['previous:0','previous:0']},
    {...row,counterexamples:['history:0','history:0']},{...row,counterexamples:['previous:0']},
    {...row,supports:['message:0']},{...row,supports:['previous:0','history:2']}]) {
    assert.deepEqual(revise([invalid,row]).insights,[judgment])
  }
  for (const history of [[contrast,contrast],[{...contrast,provenance:{...contrast.provenance,origin:'correction'}}]]) {
    const update=prepare({...prior,history})
    assert(!update.previous.history.some(item=>item.ref))
    assert(!update.revise([row]).insights)
  }
})
