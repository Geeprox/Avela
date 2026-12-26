import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMemory} from '../server/memory.mjs'
import {recall} from '../server/recall.mjs'

const method='讲故事时先让我说完，停顿时等等我。'
const approved='讲故事时，请先让我说完。'
const share={op:'adopt',language:'英语',version:1,text:approved}
test('收回后明确同意同一条教法能再次分享，更正仍是可收回的教法且不进入只聊天',t=>{
  const db=current()
  t.after(()=>db.close())
  save(db)
  const change=operation=>db.commit({revision:db.snapshot().revision,changes:[operation]}).items
  const [first]=change(share)
  change({op:'localize',id:first.id})
  const lesson=save(db,'日语',0,2)
  const again=change(share)
  assert.equal(again.length,1)
  assert.equal(again[0].id,first.id)
  assert.equal(recall(again,{language:'日语'})[0].text,approved)
  const revised=change({op:'correct',id:first.id,text:'让我说完再提问。'})
  assert.equal(revised[0].kind,'strategy')
  assert.equal(recall(revised,{language:'日语',intent:'free'}).length,0)
  assert.equal(recall(revised,{language:'日语'})[0].text,'让我说完再提问。')
  change({op:'localize',id:first.id})
  assert.deepEqual(db.plan('日语'),lesson)
})
const current=()=>createMemory(':memory:')
test('收回不靠时钟猜课程依赖。保留分享前已同意的比较，移除分享后新拟的提案',t=>{
  const db=current()
  t.after(()=>db.close())
  save(db)
  const studyChange={proposal:{question:'听哪种示范？',methods:['慢速','常速'],check:'自己复述',burden:'多听一句'}}
  const write=(language,revision,plan,extra={})=>db.writePlan({language,revision,version:db.plan(language).version,
    brief:'',plan,automatic:true,...extra})
  const prior=write('日语',0,{method:'日语自己的建议'},{studyChange})
  const active=db.changeStudy({language:'日语',id:prior.study.id,action:'accept',version:prior.version,revision:0})
  const saved=write('意大利语',0,{method:'当地问候语'})
  const [granted]=db.commit({revision:0,changes:[share]}).items
  const changed=write('日语',1,{method:approved},{studyId:active.study.id})
  db.changeStudy({language:'日语',id:active.study.id,action:'pause',version:changed.version,revision:1})
  write('法语',1,null,{studyChange})
  assert(db.plan('法语').study)
  db.commit({revision:1,changes:[{op:'localize',id:granted.id}]})
  assert.equal(db.plan('日语').plan,null)
  assert.equal(db.plan('日语').study?.status,'paused')
  assert.deepEqual(db.plan('意大利语'),saved)
  assert(!db.plan('法语').study)
})
const save=(db,language='英语',version=0,revision=0)=>db.writePlan({language,version,revision,automatic:true,brief:'私有目标',
  plan:{method,profile:[{basis:'observed',skill:'讲经历',feedback:'',finding:'向同伴解释为什么喜欢花艺',support:'prompted',
    evidence:'在老师给出的开头之后',provenance:{source:'text',id:crypto.randomUUID(),at:new Date().toISOString()}}]}})
test('跨语言建议必须本人确认，接受时计划仍有效，无法指定原课证据或扩大旧记录范围',t=>{
  const db=current()
  t.after(()=>db.close())
  const accept=changes=>db.commit({revision:0,changes})
  assert.throws(()=>accept([share]),{status:409})
  save(db)
  for (const input of [{...share,version:0},{...share,language:'日语'}])
    assert.throws(()=>accept([input]),{status:409})
  for (const extra of [{evidence:'引用'},{text:''},{scope:'all'},{version:-1}])
    assert.throws(()=>accept([{...share,...extra}]),{status:400})
  assert.deepEqual(db.snapshot(),{revision:0,items:[]})
  const result=accept([share])
  const other=recall(result.items,{language:'日语'})
  assert.equal(other.length,1)
  assert.equal(other[0].text,approved)
  assert.equal(other[0].kind,'strategy')
  for(const content of ['私有目标','花艺',method,'开头之后']) assert(!JSON.stringify(result).includes(content))
  assert.throws(()=>accept([share]),{status:409})
})
test('收回跨语言参考仍保留出处语种的教法和证据，其他语种保留独立观察，过期课程写不回',t=>{
  const db=current()
  t.after(()=>db.close())
  const english=save(db)
  const [item]=db.commit({revision:0,changes:[share]}).items
  const japanese=save(db,'日语',0,1)
  const withdrawal={op:'localize',id:item.id}
  const scope=db.commit({revision:1,changes:[withdrawal]})
  assert.equal(recall(scope.items,{language:'日语'}).length,0)
  assert.equal(recall(scope.items,{language:'英语'})[0].text,approved)
  assert.deepEqual(db.plan('英语'),english)
  assert.equal(db.plan('日语').plan,null)
  assert.equal(db.history('日语').items[0].provenance.id,japanese.plan.profile[0].provenance.id)
  assert.throws(()=>save(db,'日语',1,1),{status:409})
  assert.throws(()=>db.commit({revision:2,changes:[withdrawal]}),{status:409})
})
