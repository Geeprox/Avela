import test from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {createCoach} from '../web/coach.js'
import {setImmediate as flush} from 'node:timers/promises'

const text='如果她打算讲自己的事，可以先等她把话讲完。'
const answer=ideas=>Response.json({output:[{type:'message',role:'assistant',content:[
  {type:'output_text',text:JSON.stringify({ideas})}]}]})
const turns=()=>[{role:'assistant',text:'I kept my ticket.',voice:true},
  {role:'user',text:'I was going to…',voice:true,cue:{audio:'signal',text:'hidden'}}]

test('T2/T6 独立备课只看当前线索，声音与提示只代表条件，文字和 Live 可以不用建议',async()=>{
  const calls=[]
  const p=createProvider({fetchImpl:async(url,{body})=>{
    const input=JSON.parse(body)
    calls.push(input)
    return input.session?Response.json({transport:{sdp:'answer'}}):answer([text])
  }})
  const messages=turns()
  const data={intent:'learn',memoryRevision:null,language:'英语',messages}
  const {ideas}=await p.coach({...data,desk:{private:'预备图'},history:['旧档案']},'fixture')
  assert.deepEqual(ideas,[text])
  const ctx=JSON.parse(calls[0].input)
  assert(!/预备图|旧档案/.test(calls[0].input))
  assert.deepEqual(ctx.recent[1].cue,messages[1].cue)
  assert(!calls[0].tools && !calls[0].store)
  const lesson={...data,memoryRevision:1,sdp:'offer',canGuide:true}
  await p.live({...lesson,ideas},'fixture')
  await p.live(lesson,'fixture')
  assert(JSON.stringify(calls[1].session.input).includes(text))
  assert(!JSON.stringify(calls[2].session.input).includes(text))
  for(const opts of [{intent:'free'},{comparison:true},{memoryRevision:1}])
    await assert.rejects(p.coach({...data,...opts},'fixture'),{status:403})
  assert.equal(calls.length,3)
})
test('T2/T8 学员改口时旧建议不能到场，重新开始也不能借用，失败不影响正常对话',async t=>{
  const messages=turns(),seen=[],ready=Promise.withResolvers(),done=Promise.withResolvers()
  let active=true
  const coach=createCoach({allowed:()=>active,focus:()=>'',receipt(){},current:()=>({messages,language:'英语'}),
    update:x=>seen.push(x),recentSpeakers:()=>messages.filter(x=>x.role==='user'),
    api:(path,body)=>{assert.equal(path,'coach');assert.equal(body.memoryRevision,null);ready.resolve();return done.promise}})
  t.after(coach.stop)
  coach.consider(true)
  await ready.promise
  messages[1].text+=' talk about my sister.'
  done.resolve({ideas:[text]})
  await flush()
  assert.equal(coach.ideas(),undefined)
  assert.deepEqual(seen,[])
  coach.reset()
  active=false
  coach.consider(true)
  assert.equal(coach.ideas(),undefined)
})
