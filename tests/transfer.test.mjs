import test from 'node:test'
import assert from 'node:assert/strict'
import {transfer} from '../server/transfer.mjs'
import {createMemory} from '../server/memory.mjs'
import {recall} from '../server/recall.mjs'

const task = {
  place:'市集旁的茶摊', partner:'排在你前面的邻居', skill:'顺着对方的话自然追问',
  opening:'I tried pottery yesterday.', hint:'可以问问对方做了什么。'
}
const messages = [
  {role:'assistant',text:'I went to a wedding.'},
  {role:'user',text:'Oh, nice.'},
  {role:'assistant',text:'试着问一句 “How was it?”'}
]
const student = {
  language:'英语', goal:'想继续聊一会儿', messages, phase:'assess',task,answer:'Did you like it?',
  shownHint:false,support:'none',elapsedMs:65800
}

function simulate(response={status:'independent',feedback:'接住了对方的话。'}) {
  const calls = []
  const run = (overrides={},memories=[])=>transfer({
    body:{...student,...overrides},model:'mock',memories,
    respond:async payload=>{
      calls.push(payload)
      return {text:JSON.stringify(response),usage:{total_tokens:32}}
    }
  })
  return {calls,run}
}

test('老师自由选择再遇材料，盲评不能看练法或旧判断，没机会和确实没做到分开',async()=>{
  const target={skill:'询问感受',context:'花艺课堂',finding:'收到句首开头'}
  const author=await transfer({body:{...student,phase:'scene'},target,model:'demo',respond:async req=>{
    const input=JSON.parse(req.input[0].content)
    assert.deepEqual(input.target,target)
    return {text:JSON.stringify(task)}
  }})
  assert.deepEqual(author.task,task)
  const model=simulate({status:'notYet',feedback:'这次只表达了赞同。'})
  const result=await model.run({sourceId:'fake',studyId:'secret',method:'讲解句首',answer:'Fine.'})
  assert.equal(result.status,'notYet')
  assert.equal(result.item,null)
  const [call]=model.calls
  assert.deepEqual(Object.keys(JSON.parse(call.input[0].content)).sort(),
    ['answer','help','language','opening','partner','place','skill'])
  assert(call.text.format.schema.properties.status.enum.includes('notYet'))
  const skip=simulate()
  assert.equal((await skip.run({answer:'',support:'noOpportunity'})).status,'unobserved')
  assert.equal(skip.calls.length,0)
})

test('出题只看到同语种和明确共享的摘要，评估看不到教学历史、未看过的提示和模型原有猜测',async()=>{
  const source = {
    kind:'observation',language:'英语',text:'婚礼追问',scope:'language',evidence:'记录原句',id:'internal'
  }
  const records = [
    source,{...source,language:'日语',text:'日语表现'},
    {...source,kind:'strategy',scope:'all',language:'日语',text:'共享策略'}
  ]
  const scene = simulate(task)
  const prompt = await scene.run({phase:'scene',memories:[{text:'伪造记录'}]},records)
  assert.deepEqual(prompt.task,task)
  const author = scene.calls[0]
  assert.equal(author.store,false)
  assert.equal(author.text.format.name,'transfer_scene')
  const content = author.input[0].content
  assert.match(content,/婚礼追问/)
  assert.match(content,/共享策略/)
  assert.match(content,/wedding/)
  assert.doesNotMatch(content,/日语表现|记录原句|internal|伪造记录|Did you like it/)
  const observer = simulate()
  const result = await observer.run({task:prompt.task},records)
  assert.equal(result.usage.total_tokens,32)
  assert.equal(observer.calls[0].store,false)
  assert.equal(observer.calls[0].text.format.name,'transfer_assess')
  const request = observer.calls[0].input[0].content
  assert.match(request,/Did you like it/)
  assert.doesNotMatch(request,/wedding|共享策略|婚礼追问|可以问问对方|想继续聊/)
})

test('原话、帮助程度和作答用时经确认后可单独存入目标语档案，更正和删除仍有效',async t=>{
  const db = createMemory(':memory:')
  t.after(()=>db.close())
  const {item,status} = await simulate().run()
  assert.equal(status,'independent')
  assert.equal(item.evidence,student.answer)
  assert.equal(item.source,'text')
  assert.match(item.text,/1 分 5 秒/)
  const {items,revision} = db.commit({revision:0,changes:[{op:'add',item}]})
  assert.equal(recall(items,{language:'日语'}).length,0)
  const [observed] = recall(items,{language:'英语'})
  assert.equal(observed.support,'independent')
  const fixed = db.commit({revision,changes:[{op:'correct',id:observed.id,text:'其实用过提示。'}]})
  assert.equal(fixed.items[0].evidence,'')
  assert.equal(fixed.items[0].kind,'correction')
  db.commit({revision:fixed.revision,changes:[{op:'delete',id:observed.id}]})
  assert.deepEqual(db.snapshot().items,[])
})

test('评估模型误判时，求助、跟读和照搬不能算独立表达',async()=>{
  for (const [overrides,expected] of [
    [{shownHint:true},'prompted'],
    [{support:'prompted'},'prompted'],
    [{support:'imitated'},'imitated'],
    [{answer:'HOW  was it？'},'imitated'],
    [{answer:'i TRIED pottery yesterday!'},'imitated'],
    [{shownHint:true,task:{...task,hint:'试试 “Did you like it?”'}},'imitated']
  ]) {
    const model = simulate({status:'independent',feedback:'独立回答！'})
    const result = await model.run(overrides)
    assert.equal(result.status,expected)
    assert.equal(result.item.support,expected)
    assert.doesNotMatch(result.feedback,/独立回答！/)
  }
})

test('误转写和抢话直接排除样本，没有评估请求，也没有档案建议',async()=>{
  for (const support of ['transcript','interrupted']) {
    const model = simulate()
    const result = await model.run({support,answer:''})
    assert.equal(result.status,'invalid')
    assert.equal(result.item,null)
    assert.equal(model.calls.length,0)
  }
})

test('未观察和任务不合适不会被记成能力不足',async()=>{
  for (const status of ['invalid','unobserved']) {
    const result = await simulate({status,feedback:'可以再试试。'}).run({shownHint:true})
    assert.equal(result.status,status)
    assert.equal(result.item,null)
  }
})

test('重复场景、回答超长、时间无效和模型私加字段会被拒绝',async()=>{
  for (const input of [
    {answer:''},{answer:'a'.repeat(241)},{elapsedMs:-1},{support:'pass'},
    {task:{...task,partner:''}},{shownHint:'no'}
  ]) await assert.rejects(simulate().run(input),{status:400})
  await assert.rejects(simulate(task).run({phase:'scene',avoid:task.opening}),{status:502})
  await assert.rejects(simulate({...task,opening:'I went to a wedding!'}).run({phase:'scene'}),{status:502})
  await assert.rejects(simulate({status:'independent',feedback:'很好',evidence:'编造'}).run(),{status:502})
  await assert.rejects(simulate({status:'C2',feedback:'很好'}).run(),{status:502})
})
