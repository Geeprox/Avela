import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {createMemory} from '../server/memory.mjs'
import {launch} from '../server/app.mjs'
import {playLesson} from './a14-lesson.mjs'
import {approved,method,words,simulation} from './a12-fixture.mjs'
import {reactions,responseToHint,suggestion} from './a13-cases.mjs'

export function interruptedUpgrade({dir,lock}) {
  const file=path.join(dir,'interrupted-upgrade.sqlite')
  assert(!fs.existsSync(file))
  const initial=new DatabaseSync(file)
  try {
    try {
      initial.exec("CREATE TABLE evidence(legacy TEXT); INSERT INTO evidence VALUES ('original')")
    } finally {initial.close()}
    assert.throws(()=>createMemory(file),{status:503})
    const after=new DatabaseSync(file,{readOnly:true})
    try {
      assert.equal(after.prepare('SELECT legacy FROM evidence').get().legacy,'original')
      assert.deepEqual(after.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name),['evidence'])
    } finally {after.close()}
  } finally {
    assert.equal(fs.readFileSync(lock,'utf8'),String(process.pid))
    fs.unlinkSync(file)
  }
}

export function upgradeSharedMethod({dir,lock}) {
  const file=path.join(dir,'method-upgrade.sqlite')
  assert(!fs.existsSync(file))
  let db=createMemory(file)
  try {
    const studyChange={proposal:{question:'听哪种示范？',methods:['慢速','常速'],check:'自己复述',burden:'多听一句'}}
    const proposal=db.writePlan({language:'日语',revision:0,version:0,brief:'',automatic:true,plan:{method:'自己组织'},studyChange})
    const before=db.changeStudy({language:'日语',id:proposal.study.id,action:'accept',version:1,revision:0})
    const [shared]=db.commit({revision:0,changes:[{op:'add',item:{language:'英语',kind:'strategy',text:approved,scope:'all'}}]}).items
    db.close()
    db=new DatabaseSync(file)
    db.exec(`
      DROP TRIGGER remember_before_sharing;
      DROP TRIGGER changed_since_sharing;
      DROP TRIGGER ended_since_sharing;
      DROP TRIGGER ended_sharing;
      DROP TABLE before_sharing;
    `)
    db.close()
    db=null
    db=createMemory(file)
    db.commit({revision:1,changes:[{op:'localize',id:shared.id}]})
    assert.deepEqual(db.plan('日语'),before)
  } finally {
    db?.close()
    assert.equal(fs.readFileSync(lock,'utf8'),String(process.pid))
    fs.unlinkSync(file)
  }
}

export async function ordinaryClassroom(browser,root) {
  const {provider,calls}=simulation()
  const app=await launch({provider,vault:{get:async()=>'synthetic',status:async()=>'keychain'}})
  const context=await browser.newContext({viewport:{width:1440,height:940},reducedMotion:'reduce'})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.setDefaultTimeout(5000)
  const act=(name,scope=page)=>scope.locator('[data-act="'+name+'"]:visible').first().click()
  const wait=name=>page.locator('[data-act="'+name+'"]:visible').first().waitFor()
  const inside=page.locator('#inside')
  const shot=async name=>{
    if (process.argv.includes('--a12-preview')) await page.screenshot({path:path.join(root,'docs','a12-'+name+'.jpg'),quality:92})
  }
  const reload=async()=>{
    await page.reload()
    await page.locator('#studio[data-plan=loaded]').waitFor()
  }
  const close=()=>page.keyboard.press('Escape')
  const journey=()=>act('plan',page.locator('nav'))
  const profile=async()=>{
    await journey()
    await act('profile',inside)
    await inside.locator('.j-byline').waitFor()
  }
  const language=async value=>{
    await act('language')
    await page.locator('[data-value="'+value+'"]').click()
    await page.locator('#studio[data-plan=loaded]').waitFor()
  }
  const pair=inside.locator('.j-connections > li')
  const review=async()=>{
    const plan=page.waitForResponse(r=>r.url().endsWith('/api/plan'))
    await act('finish',page.locator('#utility'))
    const res=await plan
    const data=await res.json()
    assert.equal(res.status(),200,data.error)
    return data.record
  }
  try {
    await page.goto(app.url)
    await act('beginClass')
    await act('newLearner')
    await page.fill('#loginName','Lin')
    await act('enterLearner')
    await page.locator('#studio[data-plan=loaded]').waitFor()
    for(const text of words) {
      await act('beginClass')
      await page.fill('#firstWords',text)
      assert.equal(await page.locator('#comparison').count(),0)
      await act('meetText')
      await wait('finish')
      assert(!(await review()).study)
      await page.locator('#courseStatus .course-note h3').waitFor()
      await act('reset',inside)
    }
    await act('beginClass')
    await page.fill('#firstWords','Oh, nice.')
    await act('meetText')
    await wait('finish')
    assert((await page.locator('body').innerText()).includes(suggestion))
    await page.fill('#draft',reactions.boundary)
    await page.click('#send')
    await wait('finish')
    const changed=await review()
    assert.equal(changed.plan.method,method)
    assert.equal(changed.plan.revisit?.question,responseToHint.question)
    await page.locator('#courseStatus .course-note h3').waitFor()
    const summary=await page.locator('#courseStatus').innerText()
    assert(summary.includes('你告诉我的') && summary.includes(responseToHint.finding) && summary.includes(responseToHint.question))
    if (process.argv.includes('--a13-preview'))
      await page.screenshot({path:path.join(root,'docs','a13-recap.jpg'),quality:92})
    await act('reset',inside)
    await reload()
    await profile()
    assert((await inside.locator('.j-findings').innerText()).includes(responseToHint.finding))
    assert.equal(await pair.count(),1)
    await pair.locator('.j-caption').first().waitFor()
    const earlier=pair.getByRole('group',{name:'前一次'})
    const later=pair.getByRole('group',{name:'后一次'})
    assert.match(await earlier.innerText(),/种菜/)
    assert.match(await later.innerText(),/合唱团/)
    await shot('use')
    await page.setViewportSize({width:390,height:844})
    for(const box of [page.locator('#sheet'),earlier,later]) {
      const bounds=await box.boundingBox()
      assert(bounds && bounds.x>=0 && bounds.x+bounds.width<=391)
    }
    await page.setViewportSize({width:1440,height:940})
    await close()
    await journey()
    await inside.locator('.j-link[data-value=course]').click()
    const reasoning=await inside.locator('.j-reason').innerText()
    assert(reasoning.includes('你告诉我的') && Object.values(responseToHint).every(x=>reasoning.includes(x)))
    if (process.argv.includes('--a13-preview')) {
      await inside.locator('.j-reason').scrollIntoViewIfNeeded()
      await page.screenshot({path:path.join(root,'docs','a13-revisit.jpg'),quality:92})
    }
    await act('borrowMethod',inside)
    assert.equal(await page.inputValue('#sharedMethod'),method)
    await page.fill('#sharedMethod',approved)
    await shot('share')
    const count=calls.length
    await act('approveMethod')
    await inside.locator('.journal-message').waitFor()
    await close()
    await language('日语')
    await act('beginClass')
    await page.uncheck('#reviewClass')
    await act('meetText')
    await wait('finish')
    assert.equal(calls.length,count+1)
    const body=JSON.stringify(calls.at(-1).input)
    assert(body.includes(approved) && !body.includes(method) && !body.includes('合唱团'))
    assert(Object.values(responseToHint).every(x=>!body.includes(x)))
    await act('finish',page.locator('#utility'))
    await act('reset',inside)
    await act('settings',page.locator('header'))
    await act('journal',inside)
    await act('skipMethod',inside)
    await act('confirmSkipMethod',inside)
    await wait('restoreMethod')
    await reload()
    await act('beginClass')
    await page.uncheck('#reviewClass')
    await act('meetText')
    await wait('finish')
    assert.equal(calls.length,count+2)
    assert(!JSON.stringify(calls.at(-1).input).includes(approved))
    await act('finish',page.locator('#utility'))
    await act('reset',inside)
    await act('settings',page.locator('header'))
    await act('journal',inside)
    await act('restoreMethod',inside)
    await wait('skipMethod')
    await inside.locator('[data-act=filterMemory][data-value=all]').click()
    await act('localMethod')
    await act('confirmLocalMethod')
    await inside.locator('.journal-message').waitFor()
    assert(!((await inside.innerText()).includes(approved)))
    await close()
    await language('英语')
    await profile()
    await pair.locator('.j-caption').first().waitFor()
    await act('retract',earlier)
    const removed=page.waitForResponse(r=>r.url().endsWith('/api/plan/retract'))
    await act('confirmRetract')
    assert.equal((await removed).status(),200)
    await pair.waitFor({state:'detached'})
    await reload()
    await profile()
    assert.equal(await pair.count(),0)
    assert.match(await inside.innerText(),/合唱团/)
    await act('retract',inside.locator('.j-findings li').filter({hasText:responseToHint.finding}))
    const withdrawn=page.waitForResponse(r=>r.url().endsWith('/api/plan/retract'))
    await act('confirmRetract')
    assert.equal((await withdrawn).status(),200)
    await reload()
    await journey()
    await inside.locator('.j-link[data-value=course]').click()
    const final=await inside.innerText()
    assert(Object.values(responseToHint).every(x=>!final.includes(x)))
    assert.equal(calls.length,count+2)
    await close()
    await playLesson(page)
    const {ordinary}=await import('./a14-lesson.mjs')
    const {messages}=ordinary()
    const position=await page.locator('#content').evaluate(e=>e.scrollTop)
    await page.click('#openBook')
    assert(await page.locator('#openBook').isHidden())
    await page.click('#earlier')
    assert.deepEqual(await page.locator('.paper p').allTextContents(),messages.slice(-2).map(m=>m.text))
    if (process.argv.includes('--a15-preview'))
      await page.screenshot({path:path.join(root,'docs','a15-reply.jpg'),quality:95})
    await page.keyboard.press('ArrowLeft')
    assert.deepEqual(await page.locator('.paper p').allTextContents(),messages.slice(3,5).map(m=>m.text))
    await page.keyboard.press('ArrowRight')
    await page.click('#putAway')
    assert.equal((await page.locator('#folio').textContent()).trim(),'')
    assert(Math.abs(await page.locator('#content').evaluate(e=>e.scrollTop)-position)<1)
    const noted=await review()
    assert(noted.connections[0].sameLesson)
    await page.locator('#courseStatus .course-note h3').waitFor()
    const attempts=await page.locator('#courseStatus .course-note p').allInnerTexts()
    assert.deepEqual(attempts,[noted.connections[0].before.finding,noted.connections[0].after.finding])
    if (process.argv.includes('--a14-preview'))
      await page.screenshot({path:path.join(root,'docs','a14-recap.jpg'),quality:92})
    await act('reset',inside)
    await reload()
    await profile()
    const row=pair.filter({hasText:'同一堂课'})
    await row.locator('.j-caption').first().waitFor()
    const details=await row.innerText()
    assert.equal(await row.locator('time').count(),1)
    for (const part of ['跟读或模仿','独立表达','换了材料','探戈','搬出来']) assert(details.includes(part))
    assert(!details.includes('记录相隔'))
    await row.scrollIntoViewIfNeeded()
    if (process.argv.includes('--a14-preview'))
      await page.screenshot({path:path.join(root,'docs','a14-lesson.jpg'),quality:92})
    await close()
    const {brief,explanation}=await import('./a15-cases.mjs')
    const {initialPlan,practice}=await import('./a15-service.mjs')
    for (const text of [brief,explanation.share]) {
      await act('beginClass')
      await page.fill('#firstWords',text)
      await page.check('#reviewClass')
      await act('meetText')
      await wait('finish')
      const record=await review()
      assert.equal(record.plan.destination,initialPlan.destination)
      await page.locator('#courseStatus .course-note h3').waitFor()
      await act('reset',inside)
      await reload()
    }
    assert.equal(await page.locator('#line').textContent(),practice.today.title)
    if (process.argv.includes('--a15-preview'))
      await page.screenshot({path:path.join(root,'docs','a15-next.jpg'),quality:94})
    await journey()
    await inside.locator('.j-link[data-value=course]').click()
    const reasons=await inside.innerText()
    for(const text of [initialPlan.destination,practice.today.activity,practice.adjustment,practice.revisit.reconsider])
      assert(reasons.includes(text),text)
    assert.deepEqual(errors,[])
  } catch(err) {
    console.error('ordinary UI',errors,(await inside.innerText({timeout:500}).catch(()=>'' )).slice(-300))
    throw err
  } finally {
    await context.close()
    app.server.closeAllConnections()
    await new Promise(resolve=>app.server.close(resolve))
  }
}
