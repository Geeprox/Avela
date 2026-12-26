import test from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {request,guidance} from '../server/planning.mjs'

const user=text=>({role:'user',text})
const assistant=text=>({role:'assistant',text})
const lesson={language:'英语',intent:'learn',messages:[],memories:[]}
const draft={
  destination:'应对临时来访',focus:'了解客人的安排',assessment:'',method:'',adjustment:'来自你今天的需要',next:'先帮忙斟酌开场',
  course:[{title:'访客到达',goal:'打招呼',activity:'接待来宾',check:'能把安排说清楚'}],
  today:null,milestones:[],profile:[],scene:null,decision:'revise'
}
const finding={skill:'追问',finding:'借助开头提出了问题',basis:'observed',support:'prompted',ref:'message:1',evidence:'听到示范后补上了自己的细节',probe:'换个话题看看'}

test('T7 老师可留下有出处的待解问题，真实帮助与可能的反例进入下次文字和 Live。失去依据后不再出现',async()=>{
  const revisit={ref:'message:1',question:'困难在找开头，还是需要多一点时间？',reconsider:'如果多等片刻就能自己问，先试着少给提示。'}
  const material=prepare({messages:[assistant('Does it...'),user('Does it like visitors?')]})
  const plan=material.read({...draft,profile:[finding],revisit})
  const calls=[]
  const api=createProvider({fetchImpl:async(_,request)=>{
    const body=JSON.parse(request.body)
    calls.push(JSON.stringify((body.session || body).input))
    return Response.json(body.session ? {transport:{sdp:'answer'}} :
      {output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Morning!'}]}]})
  }})
  for(const [method,options] of [['chat',{opening:true}],['live',{sdp:'offer'}]]) {
    await api[method]({intent:'learn',...options},'stub',undefined,[],{plan})
    const input=calls.at(-1)
    assert(input.includes(revisit.question) && input.includes(revisit.reconsider))
    assert(input.includes('prompted') && !input.includes('message:1') && !input.includes(plan.profile[0].provenance.id))
    await api[method]({intent:'learn',...options},'stub',undefined,[],{plan:{...plan,profile:[]}})
    assert(!calls.at(-1).includes(revisit.question))
  }
  assert(!material.read({...draft,profile:[finding],revisit:{...revisit,ref:'message:0'}}).revisit)
  assert(!material.read({...draft,profile:[finding],revisit:null}).revisit)
})
function prepare(input={},prior) {
  const {payload,read}=request('plan','test','teacher',{...lesson,...input},prior)
  return {input:JSON.parse(payload.input[0].content),schema:payload.text.format.schema,read:value=>read(JSON.stringify(value))}
}
test('T1 / T7 无需定级或先做任务，临时需求也能产生暂定课程，允许暂不调整',()=>{
  const {schema,read}=prepare({goal:'明天就要用英语接客户'})
  assert(!('stage' in schema.properties))
  const plan=read(draft)
  assert.deepEqual(plan.course,draft.course)
  assert.equal(plan.today,null)
  assert(!plan.profile.length)
  assert(!('stage' in guidance({plan})))
  assert.deepEqual(prepare({}, {plan}).read({...draft,decision:'keep'}),plan)
  assert.throws(()=>read({...draft,profile:[{...finding,ref:'goal'}]}),{status:502})
})
test('T1 / T4 两种媒介都能由老师发起，用户先说则直接回应，互动无须指定地点',async()=>{
  const calls=[]
  const api=createProvider({fetchImpl:async(_,options)=>{
    const body=JSON.parse(options.body)
    calls.push(body.session||body)
    return Response.json(body.session ? {transport:{sdp:'answer'}} : {output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'你好'}]}]})
  }})
  for (const messages of [[],[user('明天有客人来')],[assistant('今天真开心'),user('先帮我写短信')]]) {
    for (const method of ['chat','live']) {
      await api[method]({intent:'learn',messages,sdp:'offer',opening:!messages.length},'test')
      const {input}=calls.at(-1)
      assert.equal(input.filter(x=>x.role==='developer').length,messages.length ? 0 : 1)
      assert.deepEqual(input.slice(1).filter(x=>x.role!=='developer').map(x=>x.role),messages.map(x=>x.role))
      assert(!JSON.stringify(input).includes('摸底'))
    }
  }
})
test('T6 / T7 帮助条件和来源随复访保留，旧证据不可变成新的独立表现',()=>{
  const messages=[assistant('Does the…'),user('Does the rabbit live here?')]
  const plan=prepare({messages}).read({...draft,profile:[finding]})
  const first=plan.profile[0]
  assert.equal(first.support,'prompted')
  assert(first.provenance.id)
  const review=prepare({}, {plan})
  assert(!JSON.stringify(review.input).includes(first.provenance.id))
  const updated=review.read({...draft,profile:[{...finding,ref:'previous:0',support:'independent'}]})
  assert.equal(updated.profile[0].support,'prompted')
  assert.deepEqual(updated.profile[0].provenance,first.provenance)
  assert(!JSON.stringify(guidance({plan})).includes(first.provenance.id))
})

test('T9 旧版比较摘要没有可核对的来源，不能成为新比较的依据。退出后仍可继续上课',()=>{
  const comparison={question:'哪种方式更合适',methods:'句首提示或等待',burden:'今天有点累',observations:'材料不同，暂时无法判断',check:'找新话题'}
  const candidate={...draft,comparison}
  const yes=prepare({comparison:true},{plan:candidate})
  assert(!yes.schema.properties.comparison)
  assert(!JSON.stringify(yes.input).includes(comparison.methods))
  const plan=yes.read(candidate)
  assert(!plan.comparison)
  const no=prepare({}, {plan})
  assert(!no.schema.properties.comparison)
  assert(!JSON.stringify(no.input).includes(comparison.methods))
  assert(!no.read(candidate).comparison)
  assert(!guidance({plan}).comparison)
  assert(!guidance({plan:candidate},true).comparison)
  assert.equal(no.read(candidate).focus,draft.focus)
})
test('T6 模型不能把已见示范的原样复述提升为独立使用',()=>{
  const {read}=prepare({messages:[assistant('可以说 “How did it go?”'),user('How did it go?')]})
  assert.throws(()=>read({...draft,profile:[{...finding,support:'independent'}]}),{status:502})
  assert.equal(read({...draft,profile:[{...finding,support:'imitated'}]}).profile[0].support,'imitated')
})
