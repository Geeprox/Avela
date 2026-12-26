import test from 'node:test'
import assert from 'node:assert/strict'
import {request} from '../server/planning.mjs'
import {createProvider} from '../server/provider.mjs'

test('T8 只有临时改练的日语时，英语自动备课不花费也不覆盖旧计划',async()=>{
  let calls=0
  const provider=createProvider({fetchImpl:async()=>{calls++}})
  const lesson={language:'英语',intent:'learn',auto:true,messages:[
    {role:'user',text:'先换成日语。'},{role:'user',text:'今日は花を買いました。'}]}
  assert.equal((await provider.plan(lesson,'demo')).unchanged,true)
  assert.equal(calls,0)
})
import {readProposals,reflectionRequest} from '../server/reflection.mjs'

const user=text=>({role:'user',voice:true,text})
const elena=text=>({role:'assistant',voice:true,text})
function review(turns,language='英语') {
  const messages=turns.map((message,index)=>({...message,index}))
  const lesson={language,messages,memories:[]}
  const {payload,read}=request('plan','dummy','',lesson)
  const advisory=JSON.parse(payload.input[0].content).lesson
  const reflection=JSON.parse(reflectionRequest('dummy',lesson).input[0].content)
  function plan(index,basis='observed',support='independent') {
    return read(JSON.stringify({
      decision:'revise',destination:'出行沟通',assessment:'',focus:'',method:'',adjustment:'',next:'',
      course:[],today:null,scene:null,milestones:[],
      profile:[{skill:'问路',finding:'尝试了解车站位置',evidence:'当次交流',probe:'',basis,support,ref:'message:'+index}]
    })).profile[0]
  }
  function note(index,kind='observation',support='independent',evidence=messages[index].text) {
    return readProposals(JSON.stringify({proposals:[{
      kind, text:'问路时想确认车站位置',messageIndex:index,evidence,support,next:'',replaceId:null
    }]}),lesson)[0].item
  }
  return {plan,note,advisory,reflection}
}

test('T6 自述可以引导下一课，但自动备课不能把自述当作实际表现',()=>{
  for(const text of ['我会用英语问路。','我英语是 B1 水平。','我会用 English 问路。','I can ask for directions in English.']) {
    const {plan,advisory}=review([user(text)])
    assert.throws(()=>plan(0),{status:502})
    assert.equal(plan(0,'self','unknown').basis,'self')
    assert.deepEqual(advisory.messages[0].allowed,['self'])
  }
})

test('T6 学习者手动回顾中也不能把自评写为课堂行为',()=>{
  const {note,reflection}=review([user('我会用英语问路。')])
  assert.throws(()=>note(0),{status:502})
  assert.equal(note(0,'statement','unknown').kind,'statement')
  assert.deepEqual(reflection.messages[0].allowed,['self'])
})

test('T8 日语表现不能借接通时的英语标签进入英语能力记录',()=>{
  const turn=user('この近くに駅はありますか？')
  const {plan,note}=review([turn])
  assert.throws(()=>plan(0),{status:502})
  assert.throws(()=>note(0),{status:502})
  assert.equal(review([turn],'日语').plan(0).basis,'observed')
  assert.equal(review([turn],'日语').note(0).language,'日语')
})

test('T8 同为拉丁字母的语言也可临时切换，教学上下文连续，返回后可继续取证',()=>{
  for (const transition of ['换成法语练一下。','Can we switch to French?']) {
    const dialogue=[user('Where is the station?'),user(transition),elena('Très bien !'),
      user('Où est la gare ?'),user('现在换回英语。'),user('请问，is the station nearby?')]
    const {plan,note,advisory,reflection}=review(dialogue)
    assert.equal(plan(0).basis,'observed')
    assert.throws(()=>plan(3),{status:502})
    assert.throws(()=>note(3),{status:502})
    for (const view of [advisory,reflection]) {
      assert.equal(view.messages[3].text,dialogue[3].text)
      assert.deepEqual(view.messages[3].allowed,[])
    }
    assert.equal(plan(5).basis,'observed')
    assert.equal(note(5).support,'independent')
  }
})

test('T6 手动回顾中先前示范的原话也不能算独立完成',()=>{
  const {note}=review([elena('可以试试 “Where is the station?”'),user('好。'),user('Where is the station?')])
  assert.throws(()=>note(2),{status:502})
  assert.equal(note(2,'observation','imitated').support,'imitated')
})

test('T6/T8 采样保留的上下文限制不能给缺少前文的答复或其他语种发放独立证据',()=>{
  const answer=user('Where can I take a train?')
  for (const hint of [{gapBefore:true},{possibleRepeat:true}]) {
    const {plan,note}=review([{...answer,...hint}])
    assert.throws(()=>plan(0),{status:502})
    assert.throws(()=>note(0),{status:502})
    assert.equal(plan(0,'observed','unknown').support,'unknown')
    assert.equal(note(0,'observation','unknown').support,'unknown')
  }
  const offTopic=review([{...answer,contextOnly:true}])
  assert.throws(()=>offTopic.plan(0,'self','unknown'),{status:502})
  assert.throws(()=>offTopic.note(0,'statement','unknown'),{status:502})
})

test('T6 助教提议换语言、本人表示不换、使用自选语言都不妨碍真正的表现',()=>{
  const dialogue=[elena('Can we switch to French?'),user('不要换成法语。'),user('Where is Tokyo Station?')]
  assert.equal(review(dialogue).plan(2).basis,'observed')
  assert.equal(review([user('Πού είναι ο σταθμός;')],'现代希腊语').plan(0).basis,'observed')
  assert.equal(review([user('我会用日语问路。')],'日语').plan(0,'self','unknown').basis,'self')
})

test('T8 口头切换被转写拆为两条后，后续回答只能帮助理解语境',()=>{
  const {plan,note}=review([user('请换成'),elena('嗯'),user('西班牙语。'),user('¿Dónde está la estación?')])
  assert.throws(()=>plan(3),{status:502})
  assert.throws(()=>note(3),{status:502})
})
