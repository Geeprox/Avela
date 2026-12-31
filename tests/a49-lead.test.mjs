import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {createCoach} from '../web/coach.js'
import {createMemory} from '../server/memory.mjs'
import {randomUUID} from 'node:crypto'

const language='英语'
function room(t,speaking) {
  const messages=[],updates=[]
  const asked=Promise.withResolvers(),result=Promise.withResolvers()
  const options={language,messages}
  const coach=createCoach({allowed:()=>true,speaking,current:()=>options,receipt(){},focus:()=>options.focus,
    recentSpeakers:()=>messages.filter(m=>m.role==='user').slice(-2),
    update:info=>updates.push(info),api:(path,input)=>{
      assert.equal(path,'coach')
      asked.resolve(input)
      return result.promise
    }})
  t.after(coach.stop)
  return {coach,messages,updates,options,asked:asked.promise,result}
}

test('T1 Live 说话时合并零散转写，安静后备课看到完整一句',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let active=true
  const {coach,messages,asked,result}=room(t,()=>active)
  messages.push({role:'assistant',text:'I just missed',voice:true})
  coach.consider(true)
  t.mock.timers.tick(1)
  messages[0].text+=' my train.'
  active=false
  t.mock.timers.tick(1000)
  assert.deepEqual((await asked).messages,messages)
  result.resolve({ideas:[]})
})

test('T1/T2 只有老师开口时，为下一次接话准备。空白开场没有学员表现',async t=>{
  const {coach,messages,updates,options,asked,result}=room(t)
  messages.push({role:'assistant',text:'My flight landed without me.'})
  coach.consider(true)
  const sent=await asked
  assert.deepEqual(sent.messages,messages)
  assert.equal(sent.memoryRevision,null)
  const ideas=['她可以聊自己的经历，也许想知道究竟怎么回事。']
  result.resolve({ideas})
  await flush()
  assert.deepEqual(updates,[{ideas}])
  assert.deepEqual(coach.ideas(),ideas)
  messages.push({role:'user',text:'Oh!'})
  assert.deepEqual(coach.ideas(),ideas)
  options.language='法语'
  assert.equal(coach.ideas(),undefined)
  options.language=language
  messages.at(-1).leftSpace=true
  assert.equal(coach.ideas(),undefined)
  delete messages.at(-1).leftSpace
  options.focus='换个话题'
  assert.equal(coach.ideas(),undefined)
  delete options.focus
  messages.push({role:'assistant',text:'It was my very first flight.'})
  assert.equal(coach.ideas(),undefined)
})

test('T1/T8 先开口、重写转写、换情境或退出均丢弃尚未到达的开场建议',async t=>{
  for(const change of [
    ({messages})=>messages.push({role:'user',text:'Can we talk about work?'}),
    ({messages})=>messages[0].text+=' after all.',
    ({options})=>options.rolePlay=2,
    ({coach})=>coach.stop()
  ]) {
    const run=room(t)
    run.messages.push({role:'assistant',text:'My bike went missing',voice:true})
    run.coach.consider(true)
    await run.asked
    change(run)
    run.result.resolve({ideas:['一段已经过时的打算']})
    await flush()
    assert.deepEqual(run.updates,[])
    assert.equal(run.coach.ideas(),undefined)
  }
})

test('T2/T8 迟到的情境不打扰已留给学员的表达空间',t=>{
  const {coach,messages}=room(t)
  coach.suggest({title:'聊聊球票',situation:'临时多出一张票。'})
  assert(coach.ideas()?.length)
  messages.push({role:'user',text:'我想自己说件事。',leftSpace:true})
  assert.equal(coach.ideas(),undefined)
})

test('打开过计划、改过偏好都不足以点亮随堂本，撤回最后一笔后恢复空白',t=>{
  const db=createMemory(':memory:')
  t.after(()=>db.close())
  const scope=()=>({language,revision:db.snapshot().revision,version:db.plan(language).version})
  const save=plan=>db.writePlan({...scope(),automatic:true,brief:'',plan})
  save({destination:'能和邻居聊几句'})
  assert(!db.plan(language).hasHistory)
  const id=randomUUID()
  save({profile:[{basis:'observed',skill:'延续话题',finding:'主动追问了航班',support:'independent',
    evidence:'What happened?',provenance:{source:'text',at:new Date().toISOString(),id}}]})
  assert(db.plan(language).hasHistory)
  assert(!db.plan('法语').hasHistory)
  db.reviseEvidence({...scope(),id})
  assert(!db.plan(language).hasHistory)
})
