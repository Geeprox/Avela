import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'
import {createProvider} from '../server/provider.mjs'
import {guidance} from '../server/planning.mjs'
import {Thread} from '../web/thread.js'

const language='英语'
const methods=['先听一句','先试一次']
const proposal={question:'哪种练法更容易追问？',methods,burden:'多聊几句',check:'换个对象自己追问'}
const study={...proposal,id:crypto.randomUUID(),status:'active',trials:[],checks:[]}
const options={language,intent:'learn',memoryRevision:0,comparison:true,studyId:study.id,canGuide:true,canLeaveSpace:true}
const prior={language,study}
const ask={role:'user',text:'When did you start?',voice:false}
function fixture(reply={}) {
  const calls=[]
  const api=createProvider({fetchImpl:async(_,{body})=>{
    const p=JSON.parse(body)
    calls.push(p.session||p)
    return Response.json(p.session?{transport:{sdp:'answer'}}:
      {output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(reply)}]}]})
  }})
  return {calls,api}
}
test('T9 只有参加了当前比较，老师才能在比较中选择留白或留下线索，学员也能停止',async()=>{
  for(const [record,active] of [[undefined,false],[prior,true],[{...prior,language:'日语'},false],
    [{...prior,study:{...study,status:'paused'}},false],[{...prior,study:{...study,id:'older'}},false]]) {
    const {calls,api}=fixture()
    const body={...options,messages:[ask],sdp:'offer'}
    await api.chat(body,'fixture',undefined,[],record)
    await api.live(body,'fixture',undefined,[],record)
    assert.equal(calls[0].tools?.some(t=>t.name==='leave_space')??false,active)
    assert.equal(calls[1].delegation.responses.tools?.some(t=>t.name==='guide_lesson')??false,active)
  }
})

test('T9 近期结果反转，较早的反例在有限篇幅下仍保留媒介、顺序和是否经过澄清',()=>{
  const date=d=>new Date(Date.UTC(2026,0,d)).toISOString()
  const sourceId='letter'
  const source={basis:'observed',skill:'改约',finding:'给了备选时间',
    support:'prompted',provenance:{id:sourceId,source:'text',at:date(1)}}
  const trials=[{method:methods[0],source,sourceId,windowMs:16000}]
  const checks=Array.from({length:18},(_,i)=>({sourceId,at:date(i+2),gapMs:(i+1)*86400000,
    elapsedMs:5000,medium:'voice',exchange:i?'missed':'repaired',status:i?'notYet':'independent',
    material:'new',help:'none'}))
  const brief=guidance({language,study:{...study,trials,checks}},true,1550).study
  assert(brief.omitted)
  assert.deepEqual(brief.trials[0].checks.slice(0,2).map(c=>c.exchange),['missed','repaired'])
  assert.equal(brief.trials[0].checks[1].at,date(2))
  assert.equal(brief.trials[0].checks[1].medium,'voice')
})

test('T9 作答时长只随同意比较的备课请求传递，缺失、迟到和撤回不补零',()=>{
  const t=new Thread()
  const snapshot=extra=>t.context({...options,identify:true,reflection:true,...extra}).map(m=>m.windowMs)
  t.write('user',ask.text,language)
  t.drafted(3919)
  t.beginAudio(language)
  t.fragment({role:'user',delta:'When',start_ms:500,end_ms:820})
  t.fragment({role:'user',delta:' exactly?',start_ms:835,end_ms:1400})
  assert.deepEqual(snapshot(),[3919,900])
  for (const override of [{studyId:undefined},{intent:'free'},{memoryRevision:null},{reflection:false},{identify:false}])
    assert(!snapshot(override).some(Boolean))
  t.fragment({role:'assistant',delta:'Wait.',start_ms:350,end_ms:451})
  assert.equal(snapshot().at(-1),undefined)
  t.write('user','停止比较练法。',language)
  assert(!snapshot().some(Boolean))
})

test('T9/T10 旧的新题机会不被最近的干扰抹掉，提示、用时、期间练习和感受分开',()=>{
  const date=n=>new Date(Date.UTC(2026,9,n)).toISOString()
  const trials=methods.map((method,i)=>({method,sourceId:String(i),windowMs:19000,
    reflection:{basis:'self',finding:'我更喜欢先听'},source:{basis:'observed',skill:'追问',finding:'问了路程',
      support:'prompted',provenance:{source:'text',id:String(i),at:date(i+1),afterHint:true}}}))
  const checks=trials.flatMap(({sourceId},i)=>Array.from({length:15},(_,j)=>({sourceId,at:date(10+j),
    gapMs:(9+j-i)*86400000,elapsedMs:13103,help:'none',status:j?'invalid':i?'independent':'notYet',
    material:j?'interference':'new',note:'喜欢，但有点累'.repeat(6)})))
  const record={language,study:{...study,trials,checks}}
  const s=guidance(record,true,1880).study
  assert(s.omitted && Buffer.byteLength(JSON.stringify(s))<=1880)
  assert.deepEqual(s.byMethod.map(m=>[m.independent,m.excluded]),[[0,14],[1,14]])
  assert.deepEqual(s.trials.map(t=>t.checks[0].intervening),[1,0])
  for(const t of s.trials) {
    assert(t.afterHint && t.windowMs===19000 && t.reflection)
    assert.equal(t.checks[0].material,'new')
  }
  assert(!guidance(record,false)?.study)
})

test('T9 时间来自对应发言，无法由模型填写。撤回原依据也撤回比较内容',async t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const base={revision:0,language,brief:'',automatic:true}
  const proposed=db.writePlan({...base,version:0,plan:null,studyChange:{proposal}})
  const active=db.changeStudy({language,revision:0,version:1,id:proposed.study.id,action:'accept'})
  const turnId=crypto.randomUUID(),studyId=active.study.id
  const {calls,api}=fixture({decision:'note',destination:'',assessment:'',focus:'',method:'',adjustment:'',
    next:'',scene:null,today:null,course:[],milestones:[],profile:[{ref:'message:1',basis:'observed',skill:'追问',
    finding:'追问了起点',evidence:'用自己的话询问了时间',probe:'',support:'independent'}],
    trials:[{ref:'message:1',method:methods[1],effort:'写了一次',reflectionRef:'',windowMs:8}]})
  const body={...options,studyId,messages:[{role:'assistant',text:'I started gardening.'},{...ask,turnId,windowMs:4612}]}
  const result=await api.plan(body,'fixture',undefined,[],active)
  assert.equal(JSON.parse(calls[0].input[0].content).lesson.messages[1].windowMs,4612)
  const {studyChange,...plan}=result.plan
  assert.equal(studyChange.trials[0].windowMs,4612)
  db.writePlan({...base,version:active.version,studyId,studyChange,plan})
  const saved=db.plan(language)
  assert.equal(saved.study.trials[0].windowMs,4612)
  const next=db.reviseEvidence({language,version:saved.version,revision:0,id:turnId})
  assert(!next.study.trials.length)
  assert(!JSON.stringify(next).includes('"windowMs"'))
})
