import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createProvider} from '../server/provider.mjs'
import {createMemory} from '../server/memory.mjs'
import {learningClues,lessonRecord} from '../server/recall.mjs'
import {guidance} from '../server/planning.mjs'

const language='英语'
const teacher={role:'assistant',text:'We missed the last bus home.',voice:true}
const situation={language,intent:'learn',memoryRevision:0,sdp:'offer'}
const clear={text:'hidden',audio:'signal'}
const mixed={text:'available',audio:'blocked',overlap:true}

function reply(cue) {
  return {role:'user',voice:true,text:'How did you get back?',turnId:randomUUID(),cue}
}

function classroom(t,basis='observed') {
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const sent=[]
  const provider=createProvider({fetchImpl:async(_,options)=>{
    const data=JSON.parse(options.body)
    sent.push(data.session||data)
    if (data.session) return Response.json({transport:{sdp:'answer'}})
    let text='Shall we try?'
    if (data.text?.format?.name==='avela_plan') {
      const {lesson}=JSON.parse(data.input[0].content)
      const line=lesson.messages.at(-1)
      const profile=[{basis,ref:line.ref,skill:'追问',finding:'追问回家的办法',support:'independent',
        probe:'',evidence:'询问交通方式',cue:mixed,provenance:{cue:mixed}}]
      text=JSON.stringify({decision:'revise',destination:'自然聊天',next:'',assessment:'',focus:'',adjustment:'',
        method:'',milestones:[],course:[],scene:null,today:null,profile,
        revisit:{ref:line.ref,question:'换个话题也能自己问吗？',reconsider:'看下一次是否有不同的需要。'}})
    }
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const record=()=>lessonRecord(db,language,situation)
  const save=plan=>db.writePlan({language,revision:0,version:db.plan(language).version,automatic:true,brief:'',plan})
  const call=(method,messages,extra={})=>provider[method]({...situation,messages,...extra},'fixture',undefined,[],record())
  return {db,record,save,call,sent}
}
const numbered=payload=>JSON.parse(payload.instructions.split('\n').find(line=>line.startsWith('{"typed":')))
const context=payload=>{
  const content=payload.input[0].content
  const value=typeof content==='string'?content:content[0].text
  return JSON.parse(value.slice(value.indexOf('{')))
}

test('T6/T7 课后保留的是作答时的实际呈现条件，老师不能换掉它，回访仍能追溯',async t=>{
  const {db,record,save,call,sent}=classroom(t)
  const response=reply(clear)
  const {plan}=await call('plan',[teacher,response])
  const input=context(sent.at(-1)).lesson.messages
  assert.deepEqual(input[1].cue,clear)
  assert.equal(input[0].cue,undefined)
  assert(!JSON.stringify(input).includes(response.turnId))
  save(plan)
  const fact=db.history(language).items[0]
  assert.equal(fact.support,'independent')
  assert.deepEqual(fact.provenance.cue,clear)
  assert.deepEqual(learningClues('追问',record(),[]).clues[0].provenance.cue,clear)
  for (const method of ['chat','live']) {
    await call(method,[],{opening:true})
    const settings=context(sent.at(-1))
    assert.deepEqual(settings.longTerm.revisit.basis.provenance.cue,clear)
    assert(!JSON.stringify(settings).includes(response.turnId))
  }
  const next=await call('plan',[teacher,reply(mixed)])
  assert.deepEqual(context(sent.at(-1)).previous.profile[0].provenance.cue,clear)
  save(next.plan)
  const prior=record()
  assert.deepEqual(prior.history[0].provenance.cue,clear)
  assert.deepEqual(prior.plan.profile[0].provenance.cue,mixed)
  db.reviseEvidence({language,revision:0,version:prior.version,id:response.turnId})
  const advice=guidance(record())
  assert(!JSON.stringify(advice).includes('hidden'))
  assert(JSON.stringify(advice).includes('blocked'))
})

test('T6 文字自述、口头自述和旧版转写不附上教师猜测的听力条件',async t=>{
  const {save,call}=classroom(t,'self')
  for (const messages of [[teacher,reply(clear)],[teacher,reply()],[{role:'user',text:'我想练习讲故事。'}]]) {
    const {plan}=await call('plan',messages)
    const saved=save(plan)
    assert.equal(saved.plan.profile[0].provenance.cue,undefined)
  }
})

test('T3/T6 不转发越权或来源错配的条件，损坏的数据不能被解释为播放成功',async t=>{
  const {call,sent}=classroom(t)
  for (const cue of [{...clear,text:'read'},{...clear,audio:'heard'},{...clear,overlap:'no'},'secret',null]) {
    await assert.rejects(call('chat',[teacher,reply(cue)]),{status:400})
  }
  assert.equal(sent.length,0)
  for (const turns of [[reply(clear)],[teacher,{...reply(clear),voice:false}],
    [{...teacher,voice:false},reply(clear)],[teacher,{...reply(clear),gapBefore:true}],[teacher,{...reply(clear),contextOnly:true}],
    [{...teacher,rolePlay:3},reply(clear)],[{...teacher,cue:clear},reply()]]) {
    await call('chat',turns)
    assert.equal(numbered(sent.at(-1)).cues,undefined)
  }
  for (const extra of [{intent:'free'},{memoryRevision:null}]) {
    await call('live',[teacher,reply(clear)],extra)
    assert.equal(numbered(sent.at(-1)).cues,undefined)
  }
})

for (const method of ['chat','live']) test('T6 '+method+' 压缩长对话后仍按当前接续的发言编号关联，不带多余字段',async t=>{
  const {call,sent}=classroom(t)
  const hub=Array.from({length:60},()=>[teacher,{...reply(clear),text:'What happened? '.repeat(160)}]).flat()
  await call(method,[...hub,teacher,reply({...mixed,raw:'never-forward-this'})])
  const data=sent.at(-1)
  assert(!JSON.stringify(data).includes('never-forward-this'))
  const index=numbered(data), n=data.input.length-1
  assert(n<hub.length+2)
  assert.deepEqual(index.cues[n],mixed)
  for (const key of Object.keys(index.cues)) {
    assert.equal(data.input[Number(key)].role,'user')
    assert.equal(data.input[Number(key)-1].role,'assistant')
  }
  assert.equal(index.cues[1],undefined)
})

function encounter(day,cue,skill='追问周末的经历') {
  const at=new Date(Date.UTC(2026,0,day)).toISOString()
  return {basis:'observed',skill,finding:'问了同行的人',evidence:'追问同行者',support:'independent',
    provenance:{id:randomUUID(),source:'voice',at,...cue && {cue}}}
}

test('T7 省略早期摘要后仍可按接话条件找回原记录，且不能读回撤销的条件',t=>{
  const {db,save}=classroom(t)
  const prompts=['没开字幕','captions off','声音播放受阻','发言重叠']
  const first=encounter(1,{...clear,audio:'blocked',overlap:true})
  save({profile:[first]})
  for (let n=2;n<34;n++) save({profile:[encounter(n,{text:'available',audio:'signal'},'问路')]})
  const clues=query=>learningClues(query,lessonRecord(db,language,{...situation,query}),[]).clues
  assert(!db.history(language).items.some(x=>x.provenance.id===first.provenance.id))
  assert.deepEqual(clues('I went out on Sunday'),[])
  assert.deepEqual(clues('I got off the bus'),[])
  for (const query of prompts) {
    const clue=clues(query)[0]
    assert.deepEqual(clue?.provenance?.cue,first.provenance.cue,query)
    assert(!JSON.stringify(clue).includes(first.provenance.id))
  }
  db.reviseEvidence({language,revision:0,version:db.plan(language).version,id:first.provenance.id})
  for (const query of prompts) assert(!JSON.stringify(clues(query)).includes('blocked'))
})

test('T10 两次表达得到同样的帮助，字幕可用性不同时只可作为待核对线索',t=>{
  const {db,save,record}=classroom(t)
  const a=encounter(1,clear)
  save({profile:[a]})
  for (const cue of [undefined,{text:'unknown',audio:'blocked'},clear]) {
    save({profile:[encounter(2,cue)]})
    assert(!record().connections?.length)
  }
  const b=encounter(4,{text:'available',audio:'signal'})
  save({profile:[b]})
  const link=record().connections?.[0]
  assert.deepEqual(link?.before.provenance.cue,clear)
  assert.deepEqual(link.after,b)
  assert.equal(link.candidate,true)
  assert.equal(link.material,'unsure')
  assert.equal(link.outcome,'unclear')
  assert(!db.plan(language).connections?.length)
  assert(!lessonRecord(db,language,{intent:'free'}).connections)
  assert(!lessonRecord(db,'日语',situation).connections)
})
