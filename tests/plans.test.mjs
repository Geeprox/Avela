import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'
import {library} from '../server/recall.mjs'

function open(t, factory = createMemory) {
  const store = factory(':memory:')
  t.after(()=>store.close())
  return store
}

const initial = {language:'英语',version:0,brief:'',automatic:false,plan:null,updatedAt:null}
const course = {
  language:'英语',version:0,revision:0,brief:'希望和陌生人自然交谈',automatic:true,
  plan:{goal:'让话题延续下去',steps:[{activity:'聊一次旅行'}]}
}
const add = (text,scope = 'language') => ({op:'add',item:{language:'英语',kind:'goal',text,scope}})

test('plans round-trip independently per learner and language without changing memory snapshots', t => {
  const first = open(t,library)
  const second = open(t,library)
  assert.deepEqual(first.plan(' 英语 '),initial)
  const saved = first.writePlan(course)
  assert.equal(new Date(saved.updatedAt).toISOString(),saved.updatedAt)
  const {revision,...fields} = course
  assert.deepEqual(saved,{...fields,version:1,updatedAt:saved.updatedAt})
  const japanese = first.writePlan({...course,language:'日语',brief:'看懂菜单',automatic:false,plan:null})
  assert.deepEqual(japanese,{...initial,language:'日语',version:1,brief:'看懂菜单'})
  assert.deepEqual(second.plan('英语'),initial)
  const other = second.writePlan({...course,brief:'介绍工作',plan:{goal:'做一次演讲'}})
  const copy = first.plan('英语')
  copy.plan.steps[0].activity = '未保存的修改'
  assert.deepEqual(first.plan('英语'),saved)
  const next = first.writePlan({...course,version:1,plan:{goal:'主动追问'}})
  assert.equal(next.version,2)
  assert.deepEqual(first.plan('英语').plan,{goal:'主动追问'})
  assert.deepEqual(first.plan('日语'),japanese)
  assert.deepEqual(second.plan('英语'),other)
  assert.deepEqual(first.current(0),{revision:0,items:[]})
  assert.deepEqual(first.forgetPlan({language:'英语',version:2,revision:0}),{...initial,version:3})
  assert.deepEqual(first.plan('日语'),japanese)
  assert.deepEqual(second.plan('英语'),other)
})

test('both revision and version protect every write, including late responses after forgetting', t => {
  const db = open(t)
  const saved = db.writePlan(course)
  const state = db.commit({revision:0,changes:[add('喜欢旅行')]})
  for (const [version,revision] of [[0,1],[1,0]]) {
    assert.throws(()=>db.writePlan({...course,version,revision}),{status:409})
    assert.throws(()=>db.forgetPlan({language:'英语',version,revision}),{status:409})
    assert.deepEqual(db.plan('英语'),saved)
  }
  assert.deepEqual(db.forgetPlan({language:'英语',version:1,revision:1}),{...initial,version:2})
  for (const version of [0,1]) assert.throws(()=>db.writePlan({...course,version,revision:1}),{status:409})
  assert.deepEqual(db.plan('英语'),{...initial,version:2})
  assert.equal(db.writePlan({...course,version:2,revision:1}).version,3)
  assert.deepEqual(db.snapshot(),state)
})

test('removing or revising evidence invalidates only affected plans, once per batch using the original scope', t => {
  const db = open(t)
  const {items:[shared,goal,other]} = db.commit({revision:0,changes:[
    add('交朋友'),add('谈周末'),add('想先听示范','all')
  ]})
  const english = db.writePlan({...course,revision:1})
  const japanese = db.writePlan({...course,revision:1,language:'日语',brief:'看电影',automatic:false})
  const changes = [{op:'delete',id:goal.id},{op:'correct',id:other.id,text:'参加读书会'}]
  assert.throws(()=>db.commit({revision:1,changes:[...changes,add('参加读书会')]}),{status:409})
  assert.deepEqual(db.plan('英语'),english)
  db.commit({revision:1,changes})
  assert.deepEqual(db.plan('英语'),{...english,version:2,plan:null,updatedAt:null})
  assert.deepEqual(db.plan('日语'),japanese)
  const next = db.writePlan({...course,revision:2,version:2})
  db.commit({revision:2,changes:[{op:'replace',id:shared.id,item:add('听一句示范').item}]})
  assert.deepEqual(db.plan('英语'),{...next,version:4,plan:null,updatedAt:null})
  assert.deepEqual(db.plan('日语'),{...japanese,version:2,plan:null,updatedAt:null})
  assert.throws(()=>db.writePlan({...course,revision:3,version:1,language:'日语'}),{status:409})
})

test('invalid requests leave stored plans unchanged', t => {
  const db = open(t)
  const saved = db.writePlan({...course,brief:'好'.repeat(2000)})
  for (const extra of [
    {brief:'a'.repeat(2001)},{brief:'a\0b'},{brief:null},{automatic:1},{language:' '},
    {version:'1'},{revision:-1},{private:true},{plan:[]},{plan:'text'},{plan:undefined},
    {plan:{score:NaN}},{plan:{next:undefined}},{plan:{toJSON:()=>42}}
  ]) assert.throws(()=>db.writePlan({...course,version:1,...extra}),{status:400})
  assert.throws(()=>db.forgetPlan({...course,version:1}),{status:400})
  assert.throws(()=>db.plan(''),{status:400})
  assert.deepEqual(db.plan('英语'),saved)
})

test('a correction or deletion alone retracts a plan, including when it uses a shared preference', t => {
  for (const scope of ['language','all']) {
    const db = open(t)
    const {items:[{id}]} = db.commit({revision:0,changes:[add('偏好先听示范',scope)]})
    const language = scope === 'all' ? '日语' : '英语'
    const first = db.writePlan({...course,language,revision:1})
    db.commit({revision:1,changes:[{op:'correct',id,text:'自己先尝试'}]})
    assert.deepEqual(db.plan(language),{...first,version:2,plan:null,updatedAt:null})
    const second = db.writePlan({...course,language,revision:2,version:2})
    db.commit({revision:2,changes:[{op:'delete',id}]})
    assert.deepEqual(db.plan(language),{...second,version:4,plan:null,updatedAt:null})
  }
})
