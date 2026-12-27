import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Thread} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'
import {createMemory} from '../server/memory.mjs'
import {lessonRecord} from '../server/recall.mjs'

const language='英语'
const lesson={language,intent:'learn',memoryRevision:0}
const review={...lesson,reflection:true,identify:true}
const spoken=(thread,role,delta,start_ms,end_ms)=>thread.fragment({role,delta,start_ms,end_ms})

function exchange() {
  const thread=new Thread()
  thread.beginAudio(language)
  spoken(thread,'assistant','I only paint in winter now.',0,1200)
  thread.present({text:'hidden',audio:'signal'})
  spoken(thread,'user','You used to',1300,1700)
  spoken(thread,'user',' paint in summer?',1700,3150)
  return thread
}
test('T2/T6 教师在学员发言中开口时，上文仍可见，接话前的条件和后来的交叠分别保留',()=>{
  const thread=exchange()
  const original=thread.context(review)[1]
  spoken(thread,'assistant','Actually,',2350,3160)
  spoken(thread,'assistant',' just in the spring.',3200,4030)
  const messages=thread.context(review)
  assert.deepEqual(messages[1],{...original,overlapAfter:true})
  assert.equal(thread.interruptedReply(),'You used to paint in summer?')
  assert.deepEqual(messages.map(m=>m.text),['I only paint in winter now.','You used to paint in summer?','Actually, just in the spring.'])
  for (const change of [{memoryRevision:null},{intent:'free'},{language:'日语'}]) {
    assert(!thread.context({...review,...change}).some(m=>m.overlapAfter))
  }
  spoken(thread,'user','Oh, only in April?',4100,5100)
  assert(!thread.interruptedReply())
  assert(!thread.context(review).at(-1).overlapAfter)
  assert.equal(thread.context(review)[1].overlapAfter,true)
  thread.beginAudio(language)
  assert(!thread.interruptedReply())
})

test('T6 边界相接、迟来的片段、缺时间、换角色、换课不推测发言重叠',()=>{
  for(const kind of ['edge','late','untimed','other','new','blank']) {
    const thread=exchange()
    if(kind==='other') thread.setRolePlay(true)
    if(kind==='new') thread.beginAudio(language)
    const t={edge:3150,late:1400,other:2800,new:2800,blank:2800}[kind]
    spoken(thread,'assistant',kind==='blank'?'  ':'No.',t,t+450)
    assert(!thread.interruptedReply(),kind)
    assert(!thread.context(review).some(m=>m.overlapAfter),kind)
  }
})

test('T7/T10 旧课已有别的对照，也能按今天的需要找回先提示后独立的两次机会',async t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const current=()=>db.plan(language)
  const make=(skill,day,support)=>({basis:'observed',skill,support,context:'课堂交流',finding:'尝试'+skill,
    evidence:day===3?'跟着句首提问':'自己选了一个细节',help:day===3?'给出开头':'未给出提示',
    provenance:{id:crypto.randomUUID(),source:'voice',at:'2026-01-0'+day+'T00:00:00Z',...day===3 && {overlapAfter:true}}})
  const write=(item,connections=[])=>db.writePlan({language,revision:0,version:current().version,automatic:true,brief:'',
    plan:{profile:[item]},connections})
  const a=make('道别',1,'prompted'),b=make('道别',2,'independent')
  write(a)
  write(b,[{beforeId:a.provenance.id,afterId:b.provenance.id,material:'changed',outcome:'met'}])
  const c=make('追问',3,'prompted'),d=make('追问',4,'independent')
  write(c)
  write(d)
  const visit=goal=>lessonRecord(db,language,{goal,intent:'learn'})
  assert.equal(visit('道别').connections[0].after.skill,'道别')
  assert.equal(visit('').connections[0].after.skill,'道别')
  const sent=[]
  const teacher=createProvider({fetchImpl:async(_,o)=>{
    const {session}=JSON.parse(o.body)
    const raw=session.input[0].content
    const text=typeof raw==='string'?raw:raw[0].text
    sent.push(JSON.parse(text.slice(text.indexOf('{'))))
    return Response.json({transport:{sdp:'answer'}})
  }})
  const start=()=>teacher.live({...lesson,goal:'追问',sdp:'sdp'},'fixture',undefined,[],visit('追问'))
  await start()
  const [pair]=sent.at(-1).longTerm.connections
  assert.equal(pair.before.skill,'追问')
  assert.equal(pair.before.provenance.overlapAfter,true)
  assert.equal(pair.before.evidence,c.evidence)
  assert.equal(pair.after.evidence,d.evidence)
  assert.equal(pair.after.support,'independent')
  assert.equal(pair.candidate,true)
  assert.equal(pair.material,'unsure')
  assert.equal(pair.outcome,'unclear')
  assert.equal(current().connections.length,1)
  db.reviseEvidence({language,revision:0,version:current().version,id:c.provenance.id})
  await start()
  assert(!JSON.stringify(sent.at(-1)).includes(c.evidence))
  assert.equal(sent.at(-1).longTerm.connections[0].before.skill,'道别')
})

test('T7/T10 重开后沿用实际帮助和交叠条件，不记录原句，撤回立即生效',async t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const thread=exchange()
  spoken(thread,'assistant','Not quite.',2400,3250)
  const sent=[]
  const teacher=createProvider({fetchImpl:async(_,o)=>{
    const request=JSON.parse(o.body)
    sent.push(request.session||request)
    if(request.session) return Response.json({transport:{sdp:'answer'}})
    let text='Oh, in April?'
    if(request.text?.format?.name==='avela_plan'){
      const {lesson}=JSON.parse(request.input[0].content)
      const ref=lesson.messages.find(m=>m.role==='user').ref
      text=JSON.stringify({decision:'revise',destination:'辨清时间变化',next:'',assessment:'',focus:'',
        adjustment:'',method:'',milestones:[],course:[],today:null,scene:null,
        profile:[{ref,basis:'observed',skill:'澄清',finding:'跟读了一个问题',support:'imitated',probe:'',
          evidence:'沿用句式',help:'给过完整的问句示范',context:'冬季绘画'}],
        revisit:{ref,question:'换件事能自己澄清吗？',reconsider:'先看对方怎样接。'}})
    }
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const previous=()=>lessonRecord(db,language,lesson)
  const call=(method,messages,prior=previous(),extra={})=>
    teacher[method]({...lesson,sdp:'offer',messages,...extra},'fixture',undefined,[],prior)
  const data=()=>{
    const raw=sent.at(-1).input[0].content
    const content=typeof raw==='string'?raw:raw[0].text
    return JSON.parse(content.slice(content.indexOf('{')))
  }
  const messages=thread.context(review)
  const {plan}=await call('plan',messages)
  assert.equal(data().lesson.messages[1].overlapAfter,true)
  assert.equal(plan.profile[0].provenance.overlapAfter,true)
  db.writePlan({language,revision:0,version:0,automatic:true,brief:'',plan})
  const id=messages[1].turnId
  assert.equal(db.history(language).items[0].provenance.overlapAfter,true)
  const repeat=[{role:'user',voice:true,text:'You used to'},{role:'user',voice:true,text:'paint in summer?'}]
  for (const method of ['chat','live']){
    await call(method,[],previous(),{opening:true})
    assert.equal(data().longTerm.revisit.basis.provenance.overlapAfter,true)
    assert(!JSON.stringify(data()).includes(id))
    assert.equal(data().longTerm.revisit.basis.help,'给过完整的问句示范')
    assert(!JSON.stringify(data()).includes('paint in summer'))
    await call(method,repeat,{...previous(),language:'日语'})
    assert(!data().longTerm)
    await call(method,repeat,previous(),{intent:'free'})
    assert(!data().longTerm)
  }
  db.reviseEvidence({language,revision:0,version:1,id})
  await call('live',repeat)
  assert(!JSON.stringify(data()).includes('overlapAfter'))
})
