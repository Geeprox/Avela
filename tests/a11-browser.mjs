import assert from 'node:assert/strict'
import path from 'node:path'
import {launch} from '../server/app.mjs'
import {offer,words,simulation} from './a11-fixture.mjs'

export async function comparisonClassroom(browser,root) {
  const opening='Hi Lin,\nI just signed up for calligraphy. I almost gave up on finding a weekend class.\nSee you Saturday!\nJo'
  const {provider,calls}=simulation({place:'读到新邻居的来信',partner:'Jo',skill:'接着对方的新爱好往下聊',
    opening,hint:'想想对方为什么喜欢它。'})
  const app=await launch({provider,vault:{get:async()=>'synthetic',status:async()=>'keychain'}})
  const context=await browser.newContext({viewport:{width:1440,height:940},reducedMotion:'reduce'})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.setDefaultTimeout(5000)
  const act=(name,scope=page)=>scope.locator('[data-act="'+name+'"]:visible').first().click()
  const wait=name=>page.locator('[data-act="'+name+'"]:visible').first().waitFor()
  const inside=page.locator('#inside')
  const study=inside.locator('#study')
  const shot=async name=>{
    if (process.argv.includes('--a11-preview')) await page.screenshot({path:path.join(root,'docs','a11-'+name+'.jpg'),quality:92})
  }
  const reload=async()=>{
    await page.reload()
    await page.locator('#studio[data-plan=loaded]').waitFor()
  }
  const open=async()=>{
    await act('plan',page.locator('nav'))
    await inside.locator('.j-link[data-value=study]').click()
  }
  const teach=async words=>{
    await act('plan',page.locator('nav'))
    await inside.locator('.j-link[data-value=course]').click()
    await inside.locator('[data-act=beginClass][data-value=methods]').click()
    await page.fill('#firstWords',words)
    assert(!await page.isChecked('#comparison'))
    await page.check('#comparison')
    await act('meetText')
    await wait('finish')
  }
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
    await teach('我想听听有什么合适的练法。')
    assert.equal((await review()).study.status,'proposed')
    await act('reviewStudy')
    await wait('acceptStudy')
    assert((await study.innerText()).includes(offer.question))
    await shot('proposal')
    await act('acceptStudy')
    await wait('pauseStudy')
    await reload()
    for(const [i,wordsForLesson] of words.entries()) {
      await teach(i===0?wordsForLesson:'你上次说最近有个新爱好？')
      if (i!==0) {
        const next=page.waitForResponse(r=>r.url().endsWith('/api/chat'))
        await page.fill('#draft',wordsForLesson)
        await page.click('#send')
        assert.equal((await next).status(),200)
        await wait('finish')
      }
      assert(JSON.stringify(calls.at(-1).input).includes(offer.question))
      const saved=await review()
      assert.equal(saved.study.trials.length,i+1)
      if (i!==0) assert(saved.study.trials.at(-1).windowMs>0)
      await page.locator('#courseStatus .course-note h3').waitFor()
      await act('reset',inside)
    }
    await reload()
    await open()
    assert.equal(await study.locator('[data-act=tryStudy]').count(),2)
    await act('tryStudy',study)
    const letter=inside.locator('.transfer-letter p')
    await letter.waitFor()
    assert.equal(await letter.textContent(),opening)
    for (const width of [390,1440]) {
      await page.setViewportSize({width,height:844})
      assert(await letter.evaluate(el=>getComputedStyle(el).whiteSpace==='pre-wrap' &&
        el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth))
    }
    await page.fill('#transferAnswer','How did you get into calligraphy?')
    const beforeReturn=calls.length
    await page.locator('#sheet .sheetHeader [data-act=close]').click()
    await open()
    await act('tryStudy',study)
    await page.locator('#transferAnswer').waitFor()
    assert.equal(calls.length,beforeReturn)
    assert.equal(await page.inputValue('#transferAnswer'),'How did you get into calligraphy?')
    await act('hintTransfer')
    await inside.locator('.transfer-help').waitFor()
    assert.equal(await page.inputValue('#transferAnswer'),'How did you get into calligraphy?')
    assert.equal(await page.inputValue('#transferSupport'),'prompted')
    await act('talkTransfer')
    assert.equal(await page.inputValue('#visitorText'),'How did you get into calligraphy?')
    await act('sendGuest')
    await wait('reviewGuest')
    const spoken=JSON.stringify(calls.at(-1))
    assert(!spoken.includes(offer.methods[0]) && !spoken.includes('为什么喜欢它'))
    await act('reviewGuest')
    await wait('saveStudyResult')
    assert.equal(await page.locator('[data-act=saveTransfer]').count(),0)
    await page.selectOption('#studyMaterial','new')
    const note='想先自己想一下，再听提示。'
    await page.fill('#studyNote',note)
    const count=calls.length
    await act('saveStudyResult')
    await page.locator('#sheet').waitFor({state:'hidden'})
    assert.equal(calls.length,count)
    await reload()
    await open()
    await study.locator('.j-followup').waitFor()
    assert((await study.innerText()).includes(note))
    assert((await study.innerText()).includes('提示后完成'))
    assert((await study.innerText()).includes('文字搭档'))
    assert((await study.innerText()).includes('对方听懂了'))
    assert((await study.innerText()).includes('新题 1 次'))
    assert(!(await study.innerText()).includes('How did you get into calligraphy?'))
    await shot('methods')
    await page.setViewportSize({width:390,height:844})
    assert(await page.locator('#sheet').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert(await study.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await act('pauseStudy',study)
    await wait('resumeStudy')
    assert.equal(await study.locator('[data-act=tryStudy]').count(),0)
    await act('resumeStudy')
    await wait('pauseStudy')
    await reload()
    const previous='刚才比较的内容不要带到后面的课。'
    await teach(previous)
    await open()
    await act('pauseStudy',study)
    await wait('resumeStudy')
    await page.locator('#sheet .sheetHeader [data-act=close]').click()
    assert.equal(await page.locator('[data-act=stopComparison]').count(),0)
    await page.fill('#draft','还想聊会儿。')
    const ordinary=page.waitForResponse(r=>r.url().endsWith('/api/chat'))
    await page.click('#send')
    assert.equal((await ordinary).status(),200)
    assert(!JSON.stringify(calls.at(-1).input).includes(previous))
    await reload()
    await open()
    await act('resumeStudy')
    await wait('pauseStudy')
    await reload()
    await teach('今晚又碰到了那位邻居。')
    const paused=page.waitForResponse(r=>r.url().endsWith('/api/plan/study'))
    await act('stopComparison')
    assert.equal((await paused).status(),200)
    await page.fill('#draft','今晚我想练别的。')
    const sent=page.waitForResponse(r=>r.url().endsWith('/api/chat'))
    await page.click('#send')
    assert.equal((await sent).status(),200)
    assert(!JSON.stringify(calls.at(-1).input).includes(note))
    await reload()
    await open()
    await wait('resumeStudy')
    await act('discardStudy')
    await act('confirmDiscardStudy')
    await study.waitFor({state:'detached'})
    await reload()
    await act('plan',page.locator('nav'))
    await page.locator('.j-link[data-value=today]').waitFor()
    assert.equal(await study.count(),0)
    await reload()
    await teach('想先看看可以怎么练。')
    const requested=Promise.withResolvers(),release=Promise.withResolvers()
    const generate=provider.plan
    provider.plan=async(...args)=>{
      const proposal=await generate(...args)
      requested.resolve()
      await release.promise
      return proposal
    }
    try {
      await act('finish',page.locator('#utility'))
      await wait('cancelPlan')
      await requested.promise
      await page.locator('#sheet .sheetHeader [data-act=close]').click()
      const cancel=page.waitForResponse(r=>r.url().endsWith('/api/plan/cancel'))
      await act('stopComparison')
      assert.equal((await cancel).status(),200)
    } finally {release.resolve()}
    await reload()
    await act('plan',page.locator('nav'))
    await page.locator('.j-link[data-value=today]').waitFor()
    assert.equal(await study.count(),0)
    assert.deepEqual(errors,[])
  } catch(err) {
    console.error('comparison UI',errors,(await inside.innerText({timeout:500}).catch(()=>'' )).slice(-300))
    throw err
  } finally {
    await context.close()
    app.server.closeAllConnections()
    await new Promise(resolve=>app.server.close(resolve))
  }
}
