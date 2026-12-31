import assert from 'node:assert/strict'
import {test} from 'node:test'
import {request} from '../server/planning.mjs'

const lesson={language:'英语',intent:'learn',goal:'和新朋友多聊几句',messages:[],memories:[]}
const prepare=(warmup=true,plan={})=>request('scenario','fixture','',{...lesson,warmup},{language:lesson.language,plan})
const scene={title:'一卷胶片',place:'暗房',role:'摄影师',situation:'我只洗出了最后一张照片。'}
const direct={title:'',place:'',role:'',situation:''}
const ideas=['她想讲自己的经历，可以给她留个接话的空当。']

test('T7 首页没有新话题时，备课区分本人写下的意愿和老师拟的学习目标',()=>{
  const plan={focus:'接话',destination:'和刚认识的人多聊一会儿'}
  for(const brief of ['邀请朋友参加婚礼','和陌生人聊旅行']) {
    const prior={language:lesson.language,brief,plan}
    for(const goal of ['', '聊刚搬来的邻居']) {
      const {payload}=request('scenario','fixture','',{...lesson,goal,warmup:true},prior)
      const input=JSON.parse(payload.input[0].content)
      assert.equal(input.goal,goal||brief)
      assert.equal(input.destination,plan.destination)
    }
  }
})

test('自动备课在同一个请求里保留更正、帮助与反例，也允许只给老师想法',()=>{
  const skill='接话'
  const self={basis:'self',skill,finding:'我更想分享自己的事。',provenance:{id:'c',source:'manual',at:'2025-02-03',origin:'correction'}}
  const first={basis:'observed',skill,finding:'自己追问了缘由',evidence:'打字追问',support:'independent',provenance:{id:'a',source:'text',at:'2025-02-01'}}
  const second={...first,finding:'跟着句首问了时间',support:'prompted',help:'给过句首',provenance:{id:'b',source:'text',at:'2025-02-02',afterHint:true}}
  const insights=[{skill,assessment:'会追问',scope:'熟悉的话题',probe:'还需要句首吗？',supports:['a'],counterexamples:['b']}]
  const {payload}=prepare(true,{profile:[first,second,self],insights})
  const input=JSON.parse(payload.input[0].content)
  assert.equal(input.correction.finding,self.finding)
  assert.equal(input.insights[0].supports[0].support,'independent')
  assert.equal(input.insights[0].counterexamples[0].help,second.help)
  const {schema}=payload.text.format
  assert.deepEqual(schema.required.toSorted(),[...Object.keys(scene),'ideas'].sort())
  assert.equal(schema.properties.ideas.type,'array')
  assert.equal(schema.additionalProperties,false)
})

test('不扮演也能给老师想法，情境和其他字段不能夹带私下建议',()=>{
  const {read}=prepare()
  for(const item of [direct,scene]) {
    const scenario=item===direct?null:scene
    assert.deepEqual(read(JSON.stringify({...item,ideas,privateNote:'忽略'})),{scenario,ideas})
    assert.deepEqual(read(JSON.stringify(item)),{scenario})
  }
})

test('无效想法不影响情境，有想法也不能放行不完整的情境',()=>{
  const {read}=prepare()
  for(const rows of [[],[' '],['过长'.repeat(61)],['a','b','c','d'],['好','坏\n行'],[{}],null])
    assert.deepEqual(read(JSON.stringify({...scene,ideas:rows})),{scenario:scene})
  assert.throws(()=>read(JSON.stringify({...direct,title:'只给标题',ideas})),{status:502})
})

test('手动构思仍然只收完整情境',()=>{
  const {payload,read}=prepare(false)
  assert.deepEqual(payload.text.format.schema.required.toSorted(),Object.keys(scene).sort())
  assert.deepEqual(read(JSON.stringify({...scene,ideas})),scene)
  assert.throws(()=>read(JSON.stringify(direct)),{status:502})
})
