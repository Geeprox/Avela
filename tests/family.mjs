import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {teach} from '../deploy/teaching.mjs'
import {exercise as studyExercise} from './a11-fixture.mjs'
import {exercise as continued} from './a12-fixture.mjs'
import {launch} from '../server/app.mjs'
import fs from 'node:fs'
import path from 'node:path'

export const scenario={title:'门廊下的来客',place:'Oxford',role:'邻居',situation:'一位陌生人带来了你丢失的伞。'}
export const samplePlan={
  destination:'把一次偶遇聊成一段故事',assessment:'尚需观察主动提问',focus:'接住一个细节往下聊',
  method:'试试留白，等你先提问。',adjustment:'先观察无提示时的表现。',next:'先聊一件意外的小事',
  milestones:[{goal:'主动追问',check:'换一位新朋友，仍能独立接话'}],scene:scenario
}
export function answer(payload) {
  const name=payload.text?.format?.name
  if (name==='avela_scenario') return JSON.stringify({...scenario,title:'失物招领处'})
  if (name!=='avela_plan') return payload.input?.at(-1)?.role==='developer'?'先试试接一句。I just missed my boat!':'What was the best part?'
  const {brief,previous,lesson}=JSON.parse(payload.input[0].content)
  const response=lesson.messages.findLast(m=>m.allowed?.includes('observed'))
  const item={skill:'回应与追问',finding:'能独立接住新话题',evidence:'在邻居分享爱好后问起缘由。',probe:'换一个话题再试一次。'}
  const today={title:'聊聊意外的收获',why:'你会接话了。下一步，让对方也了解你。',activity:'讲一件没想到的小事。',check:'换个话题能分享一个新细节。'}
  if (!response) return JSON.stringify({...samplePlan,destination:brief,decision:'revise',
    today:{...today,title:'从一次偶遇聊起',why:'先听听你会怎么接话。'},milestones:[],course:[],
    profile:[{...item,basis:'self',ref:'brief',finding:'想用英语展开交流',evidence:'来自你的目标'}]})
  return JSON.stringify({...samplePlan,destination:brief || samplePlan.destination,focus:'带着细节讲故事',assessment:item.finding,
    decision:'revise',today,scene:null,course:[{title:'和新朋友讲故事',goal:'让聊天有来有回',activity:today.activity,check:today.check}],
    profile:[{...item,basis:'observed',support:'independent',ref:response.ref},
      {skill:'听辨',finding:'还需要实际听一听',basis:'unknown',evidence:'',probe:'换一位说话者。',ref:''}]})
}

async function auditions({page,requests,viewport}) {
  const before=requests.length
  const mic=()=>page.evaluate(()=>window.micRequests||0)
  const previous=await mic()
  await page.evaluate(()=>{
    const original=window.fetch
    const slow=Promise.withResolvers()
    const probe=window.clipProbe={original,release:slow.resolve}
    window.fetch=async(input,options)=>{
      const path=String(input)
      if (path.includes('/voices/marin.mp3') && !probe.failed) {
        probe.failed=true
        return new Response('',{status:503})
      }
      const response=await original(input,options)
      if (path.includes('/voices/halo.mp3')) {
        probe.waiting=true
        await slow.promise
      }
      return response
    }
  })
  await page.click('#voiceId')
  const play=id=>'[data-act=audition][data-value='+id+']'
  const ready=id=>page.locator(play(id)+'[data-state=playing]').waitFor({timeout:10000})
  assert.equal(await page.locator('[data-act=useVoice]').count(),48)
  assert.equal(await page.locator('[data-act=audition]').count(),48)
  await viewport(390,844)
  await page.waitForFunction(()=>window.clipProbe.waiting && window.clipProbe.failed)
  await page.click(play('halo'))
  await page.locator(play('halo')+'[data-state=loading]').waitFor()
  await page.fill('#voiceSearch','compas')
  assert.deepEqual(await page.locator('[data-act=useVoice]:visible span').allTextContents(),['Compás'])
  await page.fill('#voiceSearch','普通话')
  assert.equal(await page.locator('[data-act=useVoice]:visible').count(),2)
  await page.click(play('bailin'))
  await ready('bailin')
  await page.evaluate(()=>{
    window.fetch=window.clipProbe.original
    window.clipProbe.release()
    delete window.clipProbe
  })
  assert.equal(await page.getAttribute(play('bailin'),'data-state'),'playing')
  await page.click(play('tanyang'))
  await ready('tanyang')
  assert.equal(await page.locator('[data-state=playing].listen').count(),1)
  assert.equal(await page.getAttribute('[data-act=useVoice][aria-pressed=true]','data-value'),'bailin')
  await page.click(play('tanyang'))
  assert.equal(await page.locator('.listen[data-state]').count(),0)
  assert.equal(requests.length,before)
  await page.fill('#voiceSearch','Marin')
  await page.click(play('marin'))
  await ready('marin')
  await page.locator(play('marin')+':not([data-state])').waitFor()
  const unexpected=[]
  const watch=r=>{if (r.url().includes('/voices/') || r.url().includes('/api/')) unexpected.push(r.method())}
  page.on('request',watch)
  await page.click(play('marin'))
  await ready('marin')
  await page.fill('#voiceSearch','女声 英国')
  assert.equal(await page.locator('[data-act=useVoice]:visible').count(),1)
  assert.equal(await page.locator('.listen[data-state]').count(),0)
  await page.click(play('halo'))
  await ready('halo')
  page.off('request',watch)
  assert.deepEqual(unexpected,[])
  assert.equal(requests.length,before)
  await page.keyboard.press('Escape')
  await page.locator('.listen[data-state]').waitFor({state:'detached'})
  assert.equal(await mic(),previous)
  await viewport(1440,900)
  await page.click('header [data-act=settings]')
  assert.equal(await page.getAttribute('#voiceId','data-voice'),'bailin')
}

export async function family({page,peer,act,close,viewport,snap,requests}) {
  await viewport(1440,900)
  const enter=async (name,from='learners')=>{
    await act(from)
    await act('newLearner')
    await page.fill('#loginName',name)
    await act('enterLearner')
    await page.getByLabel('学习者 · '+name).waitFor()
    await page.locator('#studio[data-memory=ready]').waitFor()
    await page.waitForFunction(()=>document.querySelector('#connection')?.textContent==='密钥已配置')
  }
  async function sound(value) {
    const saved=page.waitForResponse(r=>r.url().endsWith('/api/learners/voice') && r.ok())
    await page.click('#voiceId')
    await page.click('[data-act=useVoice][data-value='+value+']')
    await saved
    await page.locator('[aria-pressed=true][data-value='+value+']').waitFor()
    await page.click('.voice-back')
    assert.equal(await page.getAttribute('#voiceId','data-voice'),value)
  }
  const original='和邻居自然聊天'
  await enter('Lin')
  await act('plan','nav')
  await page.locator('.j-link[data-value=course]').click()
  await page.fill('#brief',original)
  await page.check('#adapt')
  await act('designPlan')
  await page.locator('.destination').waitFor()
  assert.equal(await page.innerText('.destination'),original)
  await snap('plan')
  await act('planScene')
  assert.match(await page.innerText('#line'),/门廊/)
  await act('settings','header')
  assert.equal(await page.getAttribute('#voiceId','data-voice'),'bailin')
  await auditions({page,requests,viewport})
  await sound('tanyang')
  await close()
  await act('talk')
  await act('start')
  await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:12000})
  assert.match(JSON.stringify(requests.at(-1).session.input),/接住一个细节/)
  assert.match(JSON.stringify(requests.at(-1).session.input),/门廊/)
  assert.equal(requests.at(-1).session.audio.output.voice,'tanyang')
  const connected=requests.length
  await act('settings','header')
  await page.getByText('音色 · 下次通话',{exact:false}).waitFor()
  assert.equal(await page.locator('[data-act=audition]').count(),0)
  await sound('bailin')
  await close()
  assert.equal(requests.length,connected)
  assert.equal(requests.at(-1).session.audio.output.voice,'tanyang')
  await peer.evaluate(()=>window.send({type:'session.input_transcript.delta',delta:'How did you get into it?',start_ms:1020,end_ms:1600}))
  await page.getByText('How did you get into it?',{exact:true}).waitFor()
  const response=page.waitForResponse(r=>r.url().endsWith('/api/plan'))
  await act('finish')
  assert.equal((await response).status(),200)
  await close()
  await act('plan','nav')
  await page.locator('.j-link[data-value=course]').click()
  await page.getByText('带着细节讲故事',{exact:true}).waitFor()
  const planned=JSON.parse(requests.at(-1).input[0].content)
  assert.equal(planned.previous.destination,original)
  assert(planned.lesson.messages.some(m=>m.voice && m.role==='user'))
  await close()
  await act('scene')
  await act('inventScene')
  await act('acceptScene')
  assert.match(await page.innerText('#line'),/失物招领/)
  await act('settings','header')
  assert.equal(await page.getAttribute('#voiceId','data-voice'),'bailin')
  await sound('tanyang')
  await act('notes','#inside')
  await page.fill('#memo','private-note-1')
  await act('saveMemo')
  await close()
  await enter('Kai')
  await act('plan','nav')
  await page.locator('.j-link[data-value=course]').click()
  assert.equal(await page.inputValue('#brief'),'')
  assert.equal(await page.isChecked('#adapt'),false)
  await page.fill('#brief','产品演示与答疑')
  await act('designPlan')
  assert.equal(await page.innerText('.destination'),'产品演示与答疑')
  assert(!JSON.stringify(requests.at(-1)).includes(original))
  await close()
  await act('settings','header')
  assert.equal(await page.getAttribute('#voiceId','data-voice'),'bailin')
  await act('notes','#inside')
  assert(!(await page.innerText('#inside')).includes('private-note-1'))
  await close()
  await act('scene')
  await act('free','#inside')
  await act('scene')
  await page.fill('#situation','<img src=x> 开放日')
  await act('ownScene')
  assert.equal(await page.innerText('#translation'),'<img src=x> 开放日')
  assert.equal(await page.locator('#translation img').count(),0)
  assert.equal(await page.locator('[data-act=picturePrompt]').count(),0)
  await page.locator('#generated').waitFor()
  await act('scene')
  await act('clearScene')
  assert.equal(await page.locator('#generated').count(),0)
  await act('learners')
  await page.locator('[data-act=pickLearner][data-value=Lin]').click()
  await page.getByLabel('学习者 · Lin').waitFor()
  await page.locator('#studio[data-memory=ready]').waitFor()
  await act('plan','nav')
  await page.locator('.j-link[data-value=course]').click()
  assert.equal(await page.inputValue('#brief'),original)
  await close()
  await act('settings','header')
  assert.equal(await page.getAttribute('#voiceId','data-voice'),'tanyang')
  await act('notes','#inside')
  assert((await page.innerText('#inside')).includes('private-note-1'))
  await close()
  await page.reload()
  await page.getByLabel('学习者 · Lin',{exact:true}).waitFor()
  await act('settings','header')
  assert.equal(await page.getAttribute('#voiceId','data-voice'),'tanyang')
  await close()
  assert(!await page.locator('input[type=password],[data-act=guest]').count())

  // First meeting without writing a brief or picking a scene, then a new Live lesson.
  const counter=requests.length
  await enter('Jo')
  await page.locator('#studio[data-plan=loaded]').waitFor()
  await act('beginClass')
  assert.doesNotMatch(await page.innerText('#inside'),/摸底|先选情境/)
  assert(await page.isChecked('#reviewClass'))
  const field=await page.locator('#firstWords').boundingBox()
  assert(field.width>300 && field.height>=40)
  assert.equal(await page.locator('#comparison').count(),0)
  await snap('first-meeting')
  await act('meetText')
  await page.locator('#utility [data-act=finish]').waitFor()
  assert.match(await page.innerText('#line'),/missed my boat/)
  assert.equal(requests.length,counter+1)
  assert.equal(requests.at(-1).input.at(-1).role,'developer')
  assert.equal(await page.locator('.past.me').count(),0)
  await snap('diagnostic')
  const reply=async text=>{
    const sent=page.waitForResponse(r=>r.url().endsWith('/api/chat'))
    await page.fill('#draft',text)
    await page.click('#send')
    assert.equal((await sent).status(),200)
    await page.locator('#utility [data-act=finish]').waitFor()
  }
  await reply('我点菜没问题，遇到邻居却不知道用英语聊什么。')
  assert.match(JSON.stringify(requests.at(-1).input),/learn/)
  assert(!JSON.stringify(requests.at(-1).input).includes('门廊'))
  await reply('I loved the class! How did you get into pottery?')
  assert.equal(requests.length,counter+3)
  const plannedNext=page.waitForResponse(r=>r.url().endsWith('/api/plan'))
  await act('finish','#utility')
  const result=await plannedNext
  assert.equal(result.status(),200)
  const {record}=await result.json()
  assert.equal(record.plan.profile[0].provenance.source,'text')
  assert.equal(record.plan.scene,null)
  assert.equal(record.brief,'')
  assert.equal(JSON.parse(requests.at(-1).input[0].content).lesson.intent,'learn')
  await page.locator('#courseStatus .course-note h3').waitFor()
  assert.match(await page.innerText('#courseStatus'),/能独立接住新话题/)
  assert.match(await page.innerText('#courseStatus'),/讲一件没想到的小事/)
  assert(!/tokens|按用量|定价/.test(await page.innerText('#inside')))
  await snap('result')
  await act('profile','#courseStatus')
  await page.getByText('课堂表现',{exact:true}).waitFor()
  assert.match(await page.innerText('#inside'),/还不了解/)
  await snap('abilities')
  await act('plan','#inside')
  await page.locator('.j-link[data-value=course]').click()
  assert.match(await page.innerText('#inside'),/换个话题能分享一个新细节/)
  await snap('journey')
  await close()
  await act('finish','#utility')
  await act('reset')
  assert.equal(requests.length,counter+4)
  await page.reload()
  await page.locator('#studio[data-plan=loaded]').waitFor()
  await page.getByText('聊聊意外的收获',{exact:true}).first().waitFor()
  await snap('today')
  assert.equal(await page.locator('[data-act=reassess]').count(),0)
  await act('resumeVoice')
  assert(!await page.locator('#sheet').isVisible())
  await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:12000})
  const session=requests.at(-1).session
  assert.match(JSON.stringify(session.input),/聊聊意外的收获/)
  assert.match(JSON.stringify(session.input),/和新朋友讲故事/)
  assert.match(JSON.stringify(session.input),/邻居分享爱好/)
  assert.equal(session.delegation.responses.tools[0].name,'recall_learning')
  await peer.evaluate(()=>{
    const id='lookup-1'
    const emit=event=>window.send({type:'response.event',delegation_id:'backend',event})
    emit({type:'response.created',response:{id}})
    emit({type:'response.output_item.done',response_id:id,item:{type:'function_call',
      name:'recall_learning',arguments:JSON.stringify({query:'邻居 爱好'}),call_id:'lookup_clue'}})
    emit({type:'response.completed',response:{id,output:[]}})
  })
  await peer.waitForFunction(()=>window.actions.includes('response.create'),null,{timeout:7000})
  const recalled=await peer.evaluate(()=>window.lastLookup)
  assert.match(recalled,/邻居分享爱好/)
  assert(!recalled.includes('Lin') && !recalled.includes('pottery?'))
  await act('finish')
  await page.click('[data-act=readUsage]')
  await page.getByText('语音 · 服务端已结束').waitFor()
  await act('recap')
  await act('reset')
  await act('language')
  await page.locator('[data-value="日语"]').click()
  await page.locator('#studio[data-plan=loaded]').waitFor()
  assert.match(await page.innerText('#line'),/很高兴认识你/)
  assert.equal(requests.length,counter+5)
  await act('beginClass')
  await page.uncheck('#reviewClass')
  await act('meetText')
  await page.locator('#utility [data-act=finish]').waitFor()
  await reply('我想能看懂日语菜单。')
  await act('finish','#utility')
  await act('reset')
  await page.reload()
  await page.locator('#studio[data-plan=loaded]').waitFor()
  await act('beginClass')
  assert(!await page.isChecked('#reviewClass'))
  await close()
  await act('language')
  await page.locator('[data-value="英语"]').click()
  await page.locator('#studio[data-plan=loaded]').waitFor()
  await act('scene')
  await act('free','#inside')
  await act('write')
  await page.fill('#draft','Just chatting.')
  await page.locator('#send').click()
  await act('consent')
  await page.locator('#utility [data-act=finish]').waitFor()
  assert(!JSON.stringify(requests.at(-1)).includes('聊聊意外的收获'))
  await act('finish','#utility')
  await act('reset')
  await page.getByText('聊聊意外的收获',{exact:true}).first().waitFor()
  assert.equal(requests.length,counter+8)
  await act('scene')
  await page.fill('#situation','图书漂流活动中，借书人拿错了手稿。')
  await act('ownScene')
  await act('settings','header')
  await page.selectOption('#artwork','airport')
  await close()
  await act('write')
  await act('startText')
  await page.locator('#utility [data-act=finish]').waitFor()
  const {input}=requests.at(-1)
  assert.equal(input.at(-1).role,'developer')
  assert(input[0].content.includes('手稿'))
  assert(!input[0].content.includes('机场'))
  await act('finish','#utility')
  assert.equal(await page.innerText('#courseStatus'),'')
  await act('reset')
  assert.equal(requests.length,counter+9)

  await act('beginClass')
  await page.fill('#firstWords','明天要接客户，先帮我改一句话。')
  await act('meetText')
  await page.locator('#utility [data-act=finish]').waitFor()
  const direct=requests.at(-1).input
  assert.equal(direct.at(-1).role,'user')
  assert(!direct.some(m=>m.role==='developer'))
  await reply('这次别评估我')
  assert(!JSON.stringify(requests.at(-1).input).includes('聊聊意外的收获'))
  await act('finish','#utility')
  assert.equal(await page.locator('#courseStatus').count(),0)
  await act('reset')
  assert.equal(requests.length,counter+11)
  await act('beginClass')
  await act('meetVoice')
  await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:12000})
  await peer.evaluate(()=>{
    window.send({type:'session.input_transcript.delta',delta:'这段话不要写进',start_ms:900,end_ms:1450})
    window.send({type:'session.input_transcript.delta',delta:'我的学习档案',start_ms:3560,end_ms:4100})
  })
  await page.locator('#finish:not(.hangup)').waitFor()
  assert.equal(requests.length,counter+12)
  await act('talk')
  assert(await page.locator('#privateLesson').isChecked())
  await act('start')
  await page.locator('#finish.hangup').waitFor()
  await page.waitForFunction(()=>document.querySelector('#talk').getAttribute('aria-label')==='静音')
  const resumed=requests.at(-1).session
  assert(!resumed.delegation.responses.tools)
  assert(!JSON.stringify(resumed.input).includes('邻居分享爱好'))
  await act('finish')
  await page.locator('[data-act=reset]').waitFor()
  assert.equal(await page.locator('#courseStatus').count(),0)
  await act('reset')
  await page.getByText('聊聊意外的收获',{exact:true}).first().waitFor()
  assert.equal(requests.length,counter+13)
  await act('beginClass')
  await page.check('#privateLesson')
  await page.fill('#firstWords','Can I try another idea?')
  await act('meetText')
  await page.locator('#utility [data-act=finish]').waitFor()
  assert(!JSON.stringify(requests.at(-1).input).includes('聊聊意外的收获'))
  await act('finish','#utility')
  assert.equal(await page.locator('#courseStatus').count(),0)
  await act('reset')
  await page.reload()
  await page.locator('#studio[data-plan=loaded]').waitFor()
  await act('plan','nav')
  await act('profile','#inside')
  await act('retract')
  await act('confirmRetract')
  await page.locator('.j-welcome').waitFor()
  await close()
  await page.reload()
  await page.locator('#studio[data-plan=loaded]').waitFor()
  assert(!((await page.innerText('#line')).includes('聊聊意外的收获')))
  assert.equal(requests.length,counter+14)
}

// Exercise named profiles after a real disk reopen in the existing managed test workspace.
export async function restartFamily({dir,lock}) {
  const base=path.join(dir,'family')
  fs.mkdirSync(base,{mode:0o700})
  let app,account
  async function run(paired=false) {
    // Simulate a verified peer after TLS.
    const edge=paired?{data:base,release:'test',host:'paired.test',listen:(options,handler)=>
      createServer(options,(req,res)=>{
        req.socket.authorized=true
        req.headers.host='paired.test'
        return handler(req,res)
      })}:undefined
    app=await launch({edge,memoryFile:path.join(base,'teacher.sqlite'),vault:{}})
  }
  async function stop() {
    if (!app) return
    app.server.closeAllConnections()
    await new Promise(resolve=>app.server.close(resolve))
    await app.drained
    app=null
  }
  const send=async(route,fields,status=200)=>{
    const res=await fetch(app.origin+'/api/'+route,{method:'POST',headers:{origin:app.origin,
      authorization:'Bearer '+app.url.split('#')[1],'content-type':'application/json'},body:JSON.stringify(fields)})
    assert.equal(res.status,status,route)
    return res.json()
  }
  try {
    await run()
    const input={name:'测试用户'}
    account=await send('learners/enter',{...input,mode:'create'})
    const shared={learnerSession:account.token,language:'英语'}
    await send('plan/save',{...shared,memoryRevision:0,version:0,brief:'旅途聊天',automatic:true})
    await stop()
    await run()
    await send('plan/read',shared,401)
    const again=await send('learners/enter',{...input,mode:'select'})
    assert.equal(again.id,account.id)
    assert.equal((await send('plan/read',{...shared,learnerSession:again.token})).brief,'旅途聊天')
    await stop()
    await run(true)
    const headers={origin:'http://paired.test',authorization:'Bearer '+'1'.repeat(64),'content-type':'application/json'}
    const post=async (path,body,phase,status=200)=>{
      const resp=await fetch(app.origin+path,{method:'POST',headers:{...headers,...(phase && {'x-avela-classroom':phase})},body:JSON.stringify(body)})
      assert.equal(resp.status,status,path)
      return resp.json()
    }
    const identity=await post('/api/learners/enter',{...input,mode:'select'})
    const ctx={...shared,learnerSession:identity.token,memoryRevision:0,version:1}
    await post('/api/plan',ctx,null,403)
    const invoke=(path,lesson,provider)=>teach({
      path,input:lesson,signal:new AbortController().signal,vault:{get:async()=>'fake-mac-key'},
      exchange:(phase,body)=>{
        assert(!JSON.stringify(body).includes('fake-mac-key'))
        return post(path,body,phase)
      },provider
    })
    await assert.rejects(invoke('/api/audition',ctx,{}))
    await post('/api/audition',ctx,'prepare',404)
    const first={...ctx,language:'日语',version:0,intent:'learn',auto:true,background:true,firstReview:true,
      operation:crypto.randomUUID(),messages:[{role:'user',voice:false,text:'我想听懂邻居的问候。'}]}
    const firstResult=await invoke('/api/plan',first,{plan:async()=>{
      const other=await post('/api/learners/enter',{...input,mode:'select'})
      const mismatched={...first,learnerSession:other.token,plan:{focus:'过期请求'}}
      await post('/api/plan',mismatched,'finish',409)
      const before=await post('/api/plan/read',first)
      assert.equal(before.version,0)
      assert.equal(before.review.operation,first.operation)
      return {plan:{focus:'听懂问候'}}
    }})
    assert.equal(firstResult.record.automatic,true)
    assert.equal(firstResult.record.version,1)
    assert.equal((await post('/api/plan/read',first)).plan.focus,'听懂问候')
    const result=await invoke('/api/plan',{...ctx,plan:{focus:'untrusted'}},{plan:async(lesson,key,signal,history,prior)=>{
      assert.equal(prior.brief,'旅途聊天')
      assert(!lesson.learnerSession)
      assert.equal(key,'fake-mac-key')
      return {plan:samplePlan}
    }})
    assert.equal(result.record.version,2)
    assert.deepEqual((await post('/api/plan/read',ctx)).plan,samplePlan)
    const live=await invoke('/api/live',ctx,{live:async(lesson,key,signal,history,prior)=>{
      assert.equal(prior.plan.focus,samplePlan.focus)
      return {sdp:'test'}
    }})
    assert.equal(live.sdp,'test')
    const background={...ctx,version:2,intent:'learn',auto:true,background:true,
      operation:crypto.randomUUID(),messages:[{role:'user',text:'I had a good time.'}]}
    const held=Promise.withResolvers()
    const started=Promise.withResolvers()
    const resultLater=teach({path:'/api/plan',input:background,signal:new AbortController().signal,
      vault:{get:async()=>'key'},provider:{plan:async()=>{started.resolve();return held.promise}},
      exchange:async(phase,body)=>{
        if (phase!=='finish') return post('/api/plan',body,phase)
        const refusal=await post('/api/plan',body,phase,409)
        throw {status:409,safeMessage:refusal.error}
      }})
    await started.promise
    assert.equal((await post('/api/plan/read',ctx)).review.operation,background.operation)
    const scoped={...ctx,version:2,operation:background.operation}
    const status=async (operation=scoped.operation)=> (await post('/api/plan/read',{...scoped,operation})).review
    assert.deepEqual(await status(),{operation:background.operation,state:'working'})
    assert.equal(await status(crypto.randomUUID()),undefined)
    await post('/api/plan',{...scoped,operation:crypto.randomUUID(),intent:'learn',messages:background.messages},'prepare',409)
    await post('/api/plan/cancel',{...ctx,operation:background.operation})
    held.resolve({plan:{focus:'不应写回'}})
    await assert.rejects(resultLater,{status:409})
    assert.equal((await post('/api/plan/read',ctx)).version,2)
    assert.deepEqual(await status(),{operation:background.operation,state:'cancelled'})
    const skipped=crypto.randomUUID()
    await invoke('/api/plan',{...background,operation:skipped},{plan:async()=>({unchanged:true})})
    assert.deepEqual(await status(skipped),{operation:skipped,state:'unchanged'})
    const unsuccessful=crypto.randomUUID()
    await assert.rejects(invoke('/api/plan',{...background,operation:unsuccessful},
      {plan:async()=>{throw Object.assign(new Error('暂时无法联系老师。'),{status:503})}}),{status:503})
    assert.deepEqual(await status(unsuccessful),{operation:unsuccessful,state:'failed'})
    assert.equal((await post('/api/plan/read',ctx)).version,2)
    const id=crypto.randomUUID()
    const archived={skill:'分享经历',basis:'observed',support:'prompted',finding:'在句首帮助下分享了观星经历',
      evidence:'描述夜空的颜色',help:'先给出形容词',provenance:{source:'text',id,at:new Date().toISOString()}}
    const completed=await invoke('/api/plan',{...background,operation:crypto.randomUUID()},
      {plan:async()=>({plan:{focus:'再次来访',profile:[archived]}})})
    assert.equal(completed.record.version,3)
    const newPlan=await invoke('/api/plan',{...ctx,version:3},{plan:async()=>({plan:{focus:'切换话题'}})})
    assert.equal(newPlan.record.version,4)
    await stop()
    await run(true)
    const returning=await post('/api/learners/enter',{...input,mode:'select'})
    const back={...ctx,learnerSession:returning.token,version:4,intent:'learn'}
    const restored=await post('/api/plan/read',back)
    assert.equal(restored.plan.focus,'切换话题')
    assert.deepEqual((await post('/api/plan/history',back)).items,[archived])
    assert.equal((await post('/api/lesson/recall',{...back,query:'观星'})).clues[0].help,archived.help)
    await invoke('/api/live',back,{live:async(lesson,key,signal,history,prior)=>{
      assert.deepEqual(prior.history,[archived])
      return {sdp:'test'}
    }})
    const correction='其实有一张词汇表。'
    await post('/api/plan/correct',{...back,evidenceId:id,correction})
    await post('/api/plan/history',back,null,409)
    await stop()
    await run(true)
    const fresh={...back,version:5,learnerSession:(await post('/api/learners/enter',{...input,mode:'select'})).token}
    const page=await post('/api/plan/history',fresh)
    assert.deepEqual(page.items.map(f=>f.finding),[correction])
    assert.equal((await post('/api/lesson/recall',{...fresh,query:'观星'})).clues.length,0)
    await post('/api/plan/retract',{...fresh,evidenceId:page.items[0].provenance.id})
    await stop()
    await run(true)
    const verify={...fresh,version:6,learnerSession:(await post('/api/learners/enter',{...input,mode:'select'})).token}
    assert.deepEqual((await post('/api/plan/history',verify)).items,[])
    assert.equal((await post('/api/plan/read',verify)).plan,null)
    const restore=async()=>{
      await stop()
      await run(true)
      return (await post('/api/learners/enter',{...input,mode:'select'})).token
    }
    await studyExercise({post,invoke,who:verify,restore})
    const who={language:'英语',learnerSession:await restore()}
    const {revision}=await post('/api/memory',who)
    const previous=await post('/api/plan/read',who)
    const blank=await post('/api/plan/forget',{...who,memoryRevision:revision,version:previous.version})
    await continued({post,invoke,who:{...who,memoryRevision:revision,version:blank.version},restore})
  } finally {
    await stop()
    assert.equal(fs.readFileSync(lock,'utf8'),String(process.pid))
    if (account) {
      const user=path.join(base,'learners',account.id)
      const file=path.join(user,'teacher.sqlite')
      if (fs.existsSync(file)) fs.unlinkSync(file)
      if (fs.existsSync(user)) fs.rmdirSync(user)
      if (fs.existsSync(path.dirname(user))) fs.rmdirSync(path.dirname(user))
    }
    const registry=path.join(base,'learners.sqlite')
    if(fs.existsSync(registry)) fs.unlinkSync(registry)
    fs.rmdirSync(base)
  }
}
