import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {createMemory} from '../server/memory.mjs'
import {request} from '../server/planning.mjs'
import {lessonRecord} from '../server/recall.mjs'
import {resume} from './a13-cases.mjs'
import {language,brief,destinations,course,firstWords,loadCourse,oldEvidence,point,recent,start,stronger,urgent} from './a15-cases.mjs'
import {planReply,practice} from './a15-service.mjs'

async function received(method,body,prior) {
  let messages
  const p=createProvider({fetchImpl:async(_,req)=>{
    const data=JSON.parse(req.body)
    messages=(data.session||data).input.map(({role,content})=>({role,content:typeof content==='string'?content:content[0].text}))
    return Response.json(data.session?{transport:{sdp:'answer'}}:
      {output:[{type:'message',role:'assistant',content:[{type:'output_text',text:data.text?'{"decision":"keep"}':'OK'}]}]})
  }})
  await p[method]({...body,sdp:'offer'},'fixture',undefined,[],prior)
  const [{content},...history]=messages
  if(method==='live') assert(Buffer.byteLength(content)+Buffer.byteLength(JSON.stringify(history))<=7600)
  const settings=JSON.parse(content.slice(content.indexOf('{')))
  return {longTerm:settings.longTerm,previous:settings.previous,history,all:JSON.stringify(messages)}
}

test('T7 相同本人愿望下，课堂接到具体方向，不能只带最初那句',async()=>{
  for(const key of Object.keys(destinations)) {
    const prior={language,brief,plan:course(key)}
    for(const method of ['chat','live']) {
      const {longTerm}=await received(method,firstWords(),prior)
      assert.equal(longTerm.goal,brief)
      assert.equal(longTerm.destination,destinations[key])
      const empty=await received(method,{...firstWords(),intent:'free'},prior)
      assert(!empty.longTerm)
      assert(!(await received(method,{...firstWords(),language:'日语'},prior)).longTerm)
    }
  }
})

test('T7/T8 超出普通召回窗口的正反例仍能进入备课和课堂，删除后不再出现',async t=>{
  for (const key of Object.keys(point)) {
    const db=createMemory(':memory:')
    t.after(()=>db.close())
    const {before,contrast,current}=loadCourse(db,key)
    const body=firstWords()
    const prior=lessonRecord(db,language,body)
    const id=contrast.provenance.id
    assert.equal(prior.linkedEvidence.length,2)
    for (const method of ['chat','live','plan']) {
      const {all,longTerm,previous}=await received(method,body,prior)
      assert(!all.includes(before.provenance.id) && !all.includes(id))
      assert(all.includes(point[key]) && all.includes(stronger))
      assert(!all.includes(point[key==='change'?'share':'change']))
      if(method==='plan') {
        const insight=previous.insights[0]
        const cited=ref=>previous.history.find(x=>x.ref===ref)
        assert.equal(cited(insight.supports[0]).finding,stronger)
        assert.equal(cited(insight.counterexamples[0]).finding,point[key])
      } else {
        const [insight]=longTerm.insights
        assert.equal(insight.counterexamples[0].finding,point[key])
        assert.equal(insight.counterexamples[0].provenance.source,'text')
        assert.equal(insight.counterexamples[0].help,contrast.help)
        assert.equal(insight.supports[0].finding,stronger)
        assert.equal(longTerm.destination,current.destination)
        assert.equal(all.split(point[key]).length,2)
      }
    }
    db.reviseEvidence({language,version:prior.version,revision:0,id})
    for(const method of ['chat','live','plan']) {
      const {all}=await received(method,body,lessonRecord(db,language,body))
      assert(!all.includes(point[key]) && !all.includes(current.insights[0].assessment))
    }
  }
})

test('T2/T7 转入语音前已聊很久，最新请求、目标、完整反例和当下活动仍在',async t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const {current}=loadCourse(db,'change')
  const body=firstWords()
  const prior=lessonRecord(db,language,body)
  prior.plan.today={title:'新的近况',why:'练习听出变化',activity:'和刚认识的人聊搬家后周末习惯的变化。',check:'按需要确认细节'}
  for(let i=0;i<100;i++) body.messages.push({role:i%2?'user':'assistant',text:'A recent chat about daily life. '.repeat(4)+i})
  body.messages.push({role:'user',text:urgent})
  const {longTerm,history}=await received('live',body,prior)
  assert.equal(history.at(-1).content,urgent)
  assert.equal(history[0].content,body.messages[0].text)
  assert.equal(longTerm.destination,current.destination)
  assert.equal(longTerm.insights[0].counterexamples[0].finding,point.change)
  assert.equal(longTerm.today.activity,prior.plan.today.activity)
})

test('T6 只有依据提到看过答案时，听说两端仍要知道这一限制',async()=>{
  const {before,contrast,current}=oldEvidence('share')
  const evidence='同一原题，已看过中文答案。'
  const prior={language,brief,plan:current,history:[before,{...contrast,evidence,help:undefined,reliability:undefined}]}
  for(const method of ['chat','live']) {
    const {longTerm,all}=await received(method,firstWords(),prior)
    assert.equal(longTerm.insights[0].counterexamples[0].evidence,evidence)
    assert.equal(all.split(evidence).length,2)
  }
})

function adjustedCourse(t,detail) {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const save=(plan,connections=[])=>db.writePlan({language,version:db.plan(language).version,revision:0,brief,automatic:true,plan,connections})
  const {before,contrast,current}=oldEvidence('share')
  for (const item of [before,contrast]) {
    item.context+='材料细节'.repeat(detail)
    item.finding+='课堂表现'.repeat(detail)
  }
  save({...course('share'),profile:[before]})
  const prior=save({...current,profile:[before,contrast]},[{beforeId:before.provenance.id,
    afterId:contrast.provenance.id,material:'repeated',outcome:'unclear'}])
  const {payload,read}=request('plan','stub','',{...recent('share'),memories:[]},prior)
  save(read(JSON.stringify(planReply(JSON.parse(payload.input[0].content)))))
  const record=lessonRecord(db,language,start)
  assert.equal(record.connections.length,1)
  return record
}

test('T7 旧判断与关联引用同一对表现时，复访仍有新练法、本人解释和原来的正反例',async t=>{
  const record=adjustedCourse(t,49)
  const [{before,after:contrast}]=record.connections
  for (const method of ['chat','live']) {
    const {longTerm,all}=await received(method,start,record)
    assert.deepEqual(longTerm.today,practice.today)
    assert.equal(longTerm.revisit.basis.finding,practice.profile[0].finding)
    assert.equal(longTerm.insights[0].supports[0].finding,before.finding)
    assert.equal(longTerm.insights[0].counterexamples[0].evidence,contrast.evidence)
    for (const item of [before,contrast,practice.profile[0]]) assert.equal(all.split(item.finding).length,2)
  }
})

test('T2/T7/T9 旧关联重复时，先让更正、获准的尝试和正在进行的对话进入 Live',async t=>{
  const record=adjustedCourse(t,18)
  const {body,prior:{history:[source]}}=resume()
  const correction={basis:'self',finding:'我当时照着手稿念',skill:'本人更正',evidence:'',
    provenance:{id:'correction',origin:'correction',source:'manual',at:new Date().toISOString()}}
  record.history.unshift(correction)
  record.study={status:'active',question:'什么时候更容易开口？',methods:['等一下','给个开头'],
    burden:'多等一会',check:'换话题再试',checks:[],trials:[{method:'等一下',source,sourceId:source.provenance.id}]}
  const {longTerm,history}=await received('live',{...body,comparison:true},record)
  assert.equal(longTerm.correction.finding,correction.finding)
  assert.equal(longTerm.study.trials[0]?.finding,source.finding)
  assert.deepEqual(history,body.messages.map(({role,text})=>({role,content:text})))
})
