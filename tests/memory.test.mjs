import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'

function open(t) {
  const db = createMemory(':memory:')
  t.after(()=>db.close())
  return db
}

const goal = {language:'英语',kind:'goal',text:'学会礼貌追问'}
const guess = {language:'英语',kind:'hypothesis',text:'可能没听清邀请',source:'voice',
  evidence:'Oh, nice.',next:'下次试试复述邀请'}
const add = item => ({op:'add',item})

test('a snapshot contains only current items in most recently changed order', t => {
  const db = open(t)
  assert.deepEqual(db.snapshot(),{revision:0,items:[]})
  const state = db.commit({revision:0,changes:[add(goal),add(guess)]})
  assert.equal(state.revision,1)
  assert.deepEqual(state.items.map(x=>x.kind),['hypothesis','goal'])
  const {id,createdAt,updatedAt,...fields} = state.items[1]
  assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.equal(new Date(createdAt).toISOString(),createdAt)
  assert.equal(createdAt,updatedAt)
  assert.deepEqual(fields,{...goal,evidence:'',support:'unknown',source:'manual',scope:'language',next:''})
  state.items[0].text = '浏览器里的未保存草稿'
  assert.equal(db.snapshot().items[0].text,guess.text)
  const item = {...goal,text:'多给自己一点时间'}
  const next = db.commit({revision:1,changes:[{op:'replace',id,item}]})
  assert.equal(next.items[0].id,id)
  assert.equal(next.items[0].createdAt,createdAt)
  assert.deepEqual(next.items.map(x=>x.text),[item.text,guess.text])
})

test('a learner correction removes old evidence and plans and blocks stale or automated replacements', t => {
  const db = open(t)
  const {items:[{id}]} = db.commit({revision:0,changes:[add(guess)]})
  const replace = {op:'replace',id,item:guess}
  const text = '我听懂了，只是担心问得太私人。'
  const current = db.commit({revision:1,changes:[{op:'correct',id,text}]})
  for (const revision of [1,2]) assert.throws(()=>db.commit({revision,changes:[replace]}),{status:409})
  assert.deepEqual(db.snapshot(),current)
  const {createdAt,updatedAt,...fields} = db.snapshot().items[0]
  assert.deepEqual(fields,{id,language:'英语',text,kind:'correction',source:'manual',
    evidence:'',next:'',support:'unknown',scope:'language'})
  db.commit({revision:2,changes:[{op:'correct',id,text:'今天想自由聊天'}]})
  assert.equal(db.snapshot().items[0].text,'今天想自由聊天')
  db.commit({revision:3,changes:[{op:'delete',id}]})
  assert.throws(()=>db.commit({revision:3,changes:[add(guess)]}),{status:409})
  assert.throws(()=>db.commit({revision:4,changes:[replace]}),{status:409})
  assert.deepEqual(db.snapshot(),{revision:4,items:[]})
})

test('a rejected batch rolls back deletions, insertions and the revision together', t => {
  const db=open(t)
  const initial=db.commit({revision:0,changes:[add(goal)]})
  const id=initial.items[0].id
  const conflict = {op:'delete',id:'unknown'}
  const remove = {op:'delete',id}
  assert.throws(()=>db.commit({revision:1,changes:[remove,add(guess),conflict]}),{status:409})
  assert.throws(()=>db.commit({revision:1,changes:[remove,remove]}),{status:400})
  assert.throws(()=>db.commit({revision:1,changes:[add(guess),add(guess)]}),{status:409})
  assert.deepEqual(db.snapshot(),initial)
  const changes=[remove,add(guess)]
  const applied=db.commit({revision:1,changes})
  assert.throws(()=>db.commit({revision:1,changes}),{status:409})
  assert.deepEqual(db.snapshot(),applied)
  assert.equal(applied.items.length,1)
})

test('replacement cannot widen consent or mix languages, corrections preserve explicit sharing', t => {
  const db=open(t)
  const {items:[{id}]}=db.commit({revision:0,changes:[add(goal)]})
  for (const item of [{...goal,language:'日语'},{...goal,scope:'all'}]) {
    assert.throws(()=>db.commit({revision:1,changes:[{op:'replace',id,item}]}),{status:409})
  }
  const shared={language:'英语',scope:'all',kind:'strategy',text:'喜欢自己先试'}
  const sharedId=db.commit({revision:1,changes:[add(shared)]}).items[0].id
  const state=db.commit({revision:2,changes:[{op:'correct',id:sharedId,text:'先听一句示范'}]})
  assert.deepEqual(state.items.map(i=>i.scope),['all','language'])
})

test('support levels remain distinct, original Unicode is preserved, equivalent duplicates are rejected', t => {
  const db=open(t)
  const kinds=['independent','prompted','imitated']
  const changes=kinds.map(support=>add({language:'英语',kind:'observation',text:support,
    support,source:'text',evidence:'How was it?'}))
  const state=db.commit({revision:0,changes})
  assert.deepEqual(state.items.map(x=>x.support),kinds.reverse())
  const text='Cafe\u0301 ☕️，今日は？\n👩🏾‍🎨'
  const item=add({...goal,text})
  const other=add({...goal,language:'日语',text})
  db.commit({revision:1,changes:[item,other]})
  assert.throws(()=>db.commit({revision:2,changes:[add({...goal,text:text.normalize()})]}),{status:409})
  assert.equal(db.snapshot().items[0].text,text)
})

test('malformed input cannot forge fields, retain unapproved content or promote uncertain evidence', t => {
  const db=open(t)
  const bad = [
    {id:'private'},{createdAt:'fake'},{debug:'private'},{source:'voice'},{source:'text',evidence:'  '},
    {source:'unknown'},{kind:'correction'},{kind:'hypothesis',scope:'all'},{kind:'observation',scope:'all'},
    {support:'independent'},{scope:'public'},{kind:'observation',support:'magic'},{text:' \n'},
    {language:''},{evidence:null},{kind:42},{text:'a\0b'},{text:'bad\ud800'},
    {language:'a'.repeat(101)},{text:'a'.repeat(601)},{evidence:'a'.repeat(241)},{next:'a'.repeat(401)}
  ]
  for (const extra of bad) {
    assert.throws(()=>db.commit({revision:0,changes:[add({...goal,...extra})]}),{status:400})
  }
  for (const request of [null,{}, {revision:'0',changes:[add(goal)]},{revision:0,changes:[]},
    {revision:0,changes:[{op:'toString'}]}, {revision:0,changes:[add(goal)],private:true},
    {revision:0,changes:[{...add(goal),id:'forged'}]}]) {
    assert.throws(()=>db.commit(request),{status:400})
  }
  assert.deepEqual(db.snapshot(),{revision:0,items:[]})
})
