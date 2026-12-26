import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {request,guidance} from '../server/planning.mjs'

const draft={decision:'revise',destination:'聊天时接住一句话',assessment:'',focus:'先回应别人的心情',
  method:'',adjustment:'',next:'',scene:null,today:null,course:[],profile:[],milestones:[]}
const proposal={question:'怎样更容易表达关心？',methods:['给个开头','用一个手势示意'],burden:'多练一会儿',check:'换位陌生搭档，自己接住新的细节。'}
const sourceId=crypto.randomUUID()
const source={basis:'observed',skill:'接话',finding:'提示后问起了新爱好',support:'prompted',context:'邻居聊宠物',
  provenance:{id:sourceId,source:'text',at:'2026-09-12T08:00:00Z'}}
const reflection={basis:'self',finding:'喜欢先拿到提示',provenance:{id:crypto.randomUUID(),source:'text',at:source.provenance.at}}
const check={sourceId,id:crypto.randomUUID(),openingKey:'a'.repeat(64),at:'2026-09-15T08:00:00Z',
  gapMs:259200000,elapsedMs:17500,place:'候船室',partner:'陌生乘客',skill:'延续新话题',help:'none',
  status:'notYet',material:'new',note:'话题更陌生'}
const study={...proposal,id:crypto.randomUUID(),status:'active',
  trials:[{method:proposal.methods[0],sourceId,source,reflectionId:reflection.provenance.id,reflection,effort:'试了两次'}],checks:[check]}
const prior={plan:draft,study}
const messages=[{role:'assistant',text:'We got a puppy last week.'},
  {role:'user',text:'How old is she?',turnId:crypto.randomUUID()},
  {role:'user',text:'我喜欢这一种说法。',turnId:crypto.randomUUID()}]
const observed={skill:'接话',finding:'询问动物年龄',basis:'observed',evidence:'借助示意接住了话题',probe:'',support:'prompted',ref:'message:1'}
const self={...observed,ref:'message:2',finding:'更喜欢听开头',basis:'self'}
const trial={method:proposal.methods[1],ref:observed.ref,effort:'说了两句',reflectionRef:self.ref}
function prepare(previous,input={}) {
  const {payload,read}=request('plan','test','teacher',{language:'英语',intent:'learn',comparison:true,messages,memories:[],...input},previous)
  return {data:JSON.parse(payload.input[0].content),schema:payload.text.format.schema.properties,read:change=>read(JSON.stringify({...draft,...change}))}
}

test('T9 询问意愿时可以只提案或毫无变化，不能直接记录试验或引用没有依据的结论',()=>{
  const {schema,read}=prepare()
  assert(schema.proposal && !schema.trials && !schema.comparison)
  assert.equal(read({decision:'keep'}),null)
  assert.deepEqual(read({decision:'keep',proposal}),{studyChange:{proposal}})
  const old=prepare({plan:draft})
  assert.equal(old.read({decision:'keep',proposal}).focus,draft.focus)
  assert.equal(old.read({decision:'note',proposal}).focus,draft.focus)
  for(const invalid of [null,{}, {...proposal,methods:['同一种','同一种 ']},{...proposal,methods:['一个']},
    {...proposal,question:messages[1].text},{...proposal,methods:['message:0','自由发挥']},{...proposal,burden:''},
    {...proposal,methods:['A','Ａ']},{...proposal,check:'验证这句话 '+messages[1].text}]) {
    const plan=read({proposal:invalid,trials:[trial],profile:[observed,self]})
    assert.equal(plan.focus,draft.focus)
    assert(!plan.studyChange)
  }
})
test('T9 已接受后只能把约定练法关联到本次实际表现和本人感受，旧记录与错误引用不计入',()=>{
  const {schema,read}=prepare(prior)
  assert(!schema.proposal && schema.trials)
  const profile=[observed,self]
  for (const decision of ['note','revise']) {
    const next=read({profile,decision,proposal,trials:[trial]})
    assert.deepEqual(next.studyChange,{trials:[{method:trial.method,sourceId:messages[1].turnId,
      effort:trial.effort,reflectionId:messages[2].turnId}]})
    assert(!JSON.stringify(next).includes('message:'))
  }
  for (const bad of [{method:'没商量过'}, {ref:self.ref}, {ref:'message:0'}, {ref:'previous:1'},
    {ref:'history:0'}, {ref:'message:42'}, {effort:messages[1].text},{reflectionRef:observed.ref}]) {
    const next=read({profile,trials:[{...trial,...bad}]})
    assert(!next.studyChange)
    assert.equal(next.focus,draft.focus)
  }
  assert(!read({decision:'keep',profile,trials:[trial]}).studyChange)
  assert(!read({profile:[],trials:[trial]}).studyChange)
  assert(!prepare(prior,{messages:messages.map(({turnId,...rest})=>rest)}).read({profile,trials:[trial]}).studyChange)
  const repeated={...prior,history:[{...source,provenance:{...source.provenance,id:messages[1].turnId}}]}
  assert(!prepare(repeated).read({profile,trials:[trial]}).studyChange)
  const seen=messages.map((m,i)=>i===1?{...m,turnId:sourceId}:m)
  assert(!prepare(prior,{messages:seen}).read({profile,trials:[trial]}).studyChange)
  assert(!read({profile,trials:[trial,{...trial,method:proposal.methods[0]}]}).studyChange)
  const alone=read({profile:[observed],trials:[{...trial,effort:'',reflectionRef:''}]})
  assert.deepEqual(alone.studyChange,{trials:[{method:trial.method,sourceId:messages[1].turnId,effort:''}]})
})

test('T9 仅提案也能越过普通的保留原计划去重，课中尝试关联到发言，模型拿不到原始 ID',async()=>{
  const requests=[]
  const answers=[{decision:'keep',proposal},{...draft,decision:'note',profile:[observed,self],trials:[trial]}]
  const provider=createProvider({fetchImpl:async(_,options)=>{
    const body=JSON.parse(options.body)
    requests.push(body)
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(answers.shift())}]}]})
  }})
  const lesson={language:'英语',comparison:true,intent:'learn',auto:true,messages}
  const proposed=await provider.plan(lesson,'demo',undefined,[],{plan:draft})
  assert(!proposed.unchanged)
  assert.deepEqual(proposed.plan.studyChange,{proposal})
  const active=await provider.plan({...lesson,studyId:study.id},'demo',undefined,[],prior)
  assert.equal(active.plan.studyChange.trials[0].sourceId,messages[1].turnId)
  for (const id of [study.id,sourceId,check.id,...messages.slice(1).map(m=>m.turnId)])
    assert(!JSON.stringify(requests).includes(id))
})

test('T7/T9 停止、未同意、只聊天、旧计划不能访问方法或写入新的比较',()=>{
  for(const [record,input] of [[prior,{comparison:false}],[prior,{intent:'free'}],[prior,{intent:undefined}],
    [{study:{...study,status:'paused'}},{}],[{study:{...study,status:'proposed'}},{}]]) {
    const {schema,data,read}=prepare(record,input)
    assert(!schema.trials && !schema.proposal)
    assert(!JSON.stringify(data).includes(proposal.question))
    assert(!read({proposal,trials:[trial],profile:[observed,self]}).studyChange)
  }
  assert(!JSON.stringify(guidance(prior)).includes(proposal.question))
})

test('T10 新搭档的独立验证、个人感受、当场提示与干扰分开进入备课、文字和 Live，标识不进模型',async()=>{
  const calls=[]
  const api=createProvider({fetchImpl:async(_,options)=>{
    const data=JSON.parse(options.body)
    calls.push(data.session||data)
    return Response.json(data.session ? {transport:{sdp:'answer'}} :
      {output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'今天试一试'}]}]})
  }})
  const record={...prior,study:{...study,checks:[check,{...check,id:crypto.randomUUID(),status:'invalid',material:'interference',note:'同伴说出了答案'}]}}
  const settings={language:'英语',intent:'learn',comparison:true,sdp:'offer',opening:true}
  for(const method of ['chat','live']) {
    await api[method]({...settings,comparison:false},'demo',undefined,[],record)
    assert(!JSON.stringify(calls.pop().input).includes(proposal.question))
    await api[method](settings,'demo',undefined,[],record)
  }
  const items=[prepare(record).data,...calls.map(x=>x.input)]
  for (const item of items) {
    const data=JSON.stringify(item)
    for (const value of [proposal.question,check.gapMs,check.elapsedMs,check.partner,check.note,source.finding,
      source.support,reflection.finding,'notYet','interference','同伴说出了答案']) assert(data.includes(value),String(value))
    for (const id of [sourceId,reflection.provenance.id,study.id,check.id,check.openingKey,...messages.slice(1).map(x=>x.turnId)]) assert(!data.includes(id))
  }
  const many={...record,study:{...study,checks:Array.from({length:200},()=>({...check,id:crypto.randomUUID()}))}}
  const evidence=prepare(many).data.previous.study
  assert(evidence && Buffer.byteLength(JSON.stringify(evidence))<16*1024)
  assert(evidence.omitted)
})
