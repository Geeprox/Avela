import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'

// Returning home can start another read. Only the new document's request
// proves what the learner gets after reloading.
export async function reloadPlan(page,origin) {
  const next=page.waitForEvent('framenavigated',frame=>frame===page.mainFrame())
    .then(()=>page.waitForRequest(origin+'/api/plan/read'))
  const [request]=await Promise.all([next,page.reload()])
  const response=await request.response()
  assert.equal(response?.status(),200)
  await page.locator('#studio[data-plan=loaded]').waitFor()
  return response.json()
}

async function hold(page,url,exercise) {
  const gate=Promise.withResolvers()
  const pending=[]
  const pause=route=>{
    const waiting=gate.promise.then(()=>route.continue())
    pending.push(waiting)
    return waiting
  }
  await page.route(url,pause)
  try {await exercise()} finally {
    gate.resolve()
    await Promise.all(pending)
    await page.unroute(url,pause)
  }
}

export async function arrivalClassroom({page,provider}) {
  const goal='我想学着跟来访的客户闲聊。'
  const first='I met a new neighbour in the lift.'
  const second='She showed me a photo of her garden.'
  const titles=new Map([[goal,'聊聊来访的客人'],[first,'说说偶遇'],[second,'从照片聊起']])
  const reviewed=[],sent=[]
  let warm=false,printed=0
  const teacher={...provider,
    async scenario(body,...args) {
      if(!warm)return provider.scenario(body,...args)
      assert(body.warmup && body.memoryRevision!==null && !body.messages.length)
      return {scenario:{title:'午后的展览',role:'同伴',place:'美术馆',situation:'决定去看哪一场临展。'}}
    },
    async visual(body,...args) {
      if(!warm || body.forecast)return provider.visual(body,...args)
      assert(body.situation.includes('美术馆'))
      printed++
      return {change:'show',material:{layout:'ticket',title:'Gallery pass',kicker:'West Wing',
        rows:[{label:'Clay works',detail:'Studio B',aside:'15:00'}]},opportunity:''}
    },
    async plan({messages},key,signal,context,prior) {
    const text=messages.find(m=>m.role==='user')?.text
    reviewed.push({text,previous:prior.plan?.today?.title})
    return {plan:{assessment:'记下了你想聊的内容。',focus:'试着接一句话',
      today:{title:titles.get(text),why:'接着你说的事聊。'}}}
  }}
  const app=await launch({memoryFile:':memory:',provider:teacher,vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const plan=app.origin+'/api/plan'
  const capture=request=>{
    if (request.url()!==plan) return
    const {messages,background,auto}=request.postDataJSON()
    sent.push({background,auto,words:messages.filter(m=>m.role==='user').map(m=>[m.text,m.voice])})
  }
  const act=(name,scope='')=>page.locator(scope+' [data-act="'+name+'"]:visible').first().click()
  const loaded=()=>page.locator('#studio[data-plan=loaded]').waitFor()
  const register=async name=>{
    await act('learners')
    await act('newLearner')
    await page.fill('#loginName',name)
    await act('enterLearner')
    await page.getByLabel('学习者 · '+name).waitFor()
    await loaded()
  }
  const reopen=()=>reloadPlan(page,app.origin)
  const begin=async text=>{
    await act('beginClass')
    assert(await page.isChecked('#reviewClass'))
    if (text) await page.fill('#firstWords',text)
  }
  const enter=async voice=>{
    const model=app.origin+(voice?'/api/live':'/api/chat')
    const [result]=await Promise.all([page.waitForResponse(r=>[model,plan+'/save'].includes(r.url()),{timeout:12000}),
      act(voice?'meetVoice':'meetText')])
    assert.equal(result.url(),model,'The first lesson should not require an empty plan')
    assert.equal(result.status(),200)
    if (voice) await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:12000})
    else await page.locator('#utility [data-act=finish]').waitFor()
  }
  const finish=async()=>{
    await act('finish')
    await page.locator('#inside [data-act=reset]').waitFor()
  }
  const home=async()=>{
    await act('reset','#inside')
    await page.locator('[data-act=beginClass]:visible').first().waitFor()
  }
  page.on('request',capture)
  try {
    await page.goto(app.url)
    await register('Pia')
    for (const voice of [false,true]) {
      await begin()
      await enter(voice)
      await finish()
      await home()
      assert.equal((await reopen()).plan,null)
      assert.equal(sent.length,0,'The teacher alone supplied no learner evidence')
    }
    await begin('这次别评估我')
    await enter(false)
    await finish()
    await home()
    assert.equal((await reopen()).plan,null)
    assert.equal(sent.length,0,'The learner declined assessment')

    await register('Dev')
    await begin(first)
    await page.uncheck('#reviewClass')
    await hold(page,plan+'/save',async()=>{
      await Promise.all([page.waitForRequest(r=>[plan+'/save',app.origin+'/api/chat'].includes(r.url())),act('meetText')])
      assert.equal(await page.locator('#reviewClass:visible:enabled').count(),0,'Pending consent still appears editable')
    })
    await page.locator('#utility [data-act=finish]').waitFor()
    await finish()
    await home()
    const declined=await reopen()
    assert.equal(declined.automatic,false)
    assert.equal(declined.plan,null)
    await act('beginClass')
    assert(!await page.isChecked('#reviewClass'),'Reopening silently enabled automatic review')
    await page.keyboard.press('Escape')
    assert.equal(sent.length,0)

    await register('Nico')
    await begin(goal)
    await enter(true)
    const [response]=await Promise.all([page.waitForResponse(plan),finish()])
    assert.equal(response.status(),200)
    await page.locator('#courseStatus .course-note h3').waitFor()
    await page.keyboard.press('Escape')
    await finish()
    await home()
    const saved=await reopen()
    assert.equal(saved.automatic,true)
    assert.equal(saved.plan.today.title,titles.get(goal))
    assert.deepEqual(sent,[{background:true,auto:true,words:[[goal,false]]}],'One typed goal, no spoken sample, one review')

    // Release lesson one only after lesson two has left its recap and cleared the transcript.
    await hold(page,plan,async()=>{
      await begin(first)
      await enter(false)
      await Promise.all([page.waitForRequest(plan),finish()])
      await home()
      await begin(second)
      await enter(false)
      await finish()
      await home()
    })
    await page.locator('#line').filter({hasText:titles.get(second)}).waitFor()
    const latest=await reopen()
    assert.equal(latest.plan.today.title,titles.get(second))
    assert.deepEqual(sent.slice(1),[first,second].map(text=>({background:true,auto:true,words:[[text,false]]})))
    assert.deepEqual(reviewed,[{text:goal,previous:undefined},{text:first,previous:titles.get(goal)},
      {text:second,previous:titles.get(first)}])
    // Enter before a preparation can finish. Choosing text must neither
    // open the microphone nor wait for, or later switch to, a proposed scene.
    const viewport=page.viewportSize()
    const timing={}
    await hold(page,app.origin+'/api/scenario',async()=>{
      const flight=page.waitForRequest(app.origin+'/api/scenario')
      await reopen()
      await flight
      for (const [width,height] of [[320,568],[390,844],[1440,900]]) {
        await page.setViewportSize({width,height})
        await page.evaluate(()=>document.fonts.ready)
        for (const action of ['resumeVoice','resumeText','beginClass','scene']) {
          const item=page.locator('#utility [data-act='+action+']')
          await item.waitFor({timeout:3500})
          assert(await item.evaluate(el=>{
            const r=el.getBoundingClientRect()
            return r.width>40 && r.height>=40 && r.left>=0 && r.right<=innerWidth &&
              el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
          }),action+' not reachable at '+width)
        }
      }
      await page.setViewportSize(viewport)
      await act('beginClass')
      assert(await page.locator('#privateLesson').isVisible())
      assert(!await page.locator('#comparison').count())
      await page.keyboard.press('Escape')
      const request=page.waitForRequest(app.origin+'/api/chat')
      const start=performance.now()
      await act('resumeText')
      const body=(await request).postDataJSON()
      assert(body.opening && body.canGuide && !body.comparison && body.scene==='free')
      assert.equal(body.memoryRevision!==null,true)
      assert(!body.lessonDirection && !body.messages.length)
      await page.locator('#utility [data-act=finish]').waitFor()
      assert(!await page.locator('#sheet').isVisible())
      timing.pendingSceneMs=Math.round(performance.now()-start)
    })
    await finish()
    // Reload from the recap. Returning home first starts a separate preparation
    // for the outgoing document and races the one we are measuring here.
    warm=true
    const readyAt=performance.now()
    const preview=page.waitForResponse(r=>r.url().endsWith('/api/visual'),{timeout:8000})
    await reopen()
    await preview
    await page.getByText('决定去看哪一场临展。',{exact:true}).waitFor()
    assert(!await page.getByText('Gallery pass').count())
    timing.previewMs=Math.round(performance.now()-readyAt)
    const chat=page.waitForRequest(r=>r.url().endsWith('/api/chat'))
    const start=performance.now()
    await act('resumeText')
    assert.equal((await chat).postDataJSON().desk.material.title,'Gallery pass')
    await page.getByText('Clay works',{exact:true}).waitFor()
    timing.visibleMs=Math.round(performance.now()-start)
    await page.locator('#utility [data-act=finish]').waitFor()
    timing.preparedSceneMs=Math.round(performance.now()-start)
    assert.equal(printed,1)
    return timing
  } finally {
    page.off('request',capture)
    await page.goto('about:blank').catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
