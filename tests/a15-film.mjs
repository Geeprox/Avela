import {once} from 'node:events'
import {spawn} from 'node:child_process'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {simulation} from './a12-fixture.mjs'
import {playLesson} from './a14-lesson.mjs'

export async function film(browser,filename) {
  const school=await launch({memoryFile:':memory:',provider:simulation().provider,
    vault:{get:async()=>'synthetic',status:async()=>'keychain'}})
  const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  let process,exited
  const rate=24
  try {
    await page.clock.install()
    await page.goto(school.url)
    await page.locator('[data-act=beginClass]:visible').first().click()
    await page.click('[data-act=newLearner]')
    await page.fill('#loginName','Lin')
    await page.fill('#loginPassword','Synthetic')
    await page.click('[data-act=enterLearner]')
    await page.locator('#studio[data-plan=loaded]').waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await playLesson(page)
    await page.click('#film')
    await page.waitForFunction(()=>document.querySelector('#line')?.textContent?.includes('window'))
    await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now()+700)))
    await page.evaluate(()=>{
      document.querySelector('#film').blur()
    })
    await page.mouse.move(7,2)
    await page.waitForTimeout(700)
    process=spawn('ffmpeg',['-hide_banner','-v','error','-n','-f','image2pipe','-framerate',String(rate),'-vcodec','mjpeg',
      '-i','pipe:0','-an','-vcodec','libx264','-threads','4','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',filename],
      {stdio:['pipe','ignore','inherit']})
    process.stdin.on('error',e=>errors.push(e.message))
    exited=once(process,'exit')
    let elapsed=0
    for(let frame=0;frame<rate*13;frame++) {
      const next=Math.round((frame+1)*1000/rate)
      if ([66,112,181,246].includes(frame)) {
        const element=({66:'openBook',112:'earlier',181:'earlier',246:'putAway'})[frame]
        await page.locator('#'+element).click({timeout:3000})
        await page.mouse.move(7,2)
      }
      await page.clock.runFor(next-elapsed)
      elapsed=next
      await page.evaluate(time=>{
        for(const a of document.getAnimations()) {
          if(a.playState==='finished') continue
          if(a.began===undefined) {a.began=time;a.pause()}
          a.currentTime=time-a.began
          if(a.currentTime>=a.effect.getComputedTiming().endTime) a.finish()
        }
      },next)
      const buffer=await page.screenshot({type:'jpeg',quality:96})
      if(errors.length) throw new Error(errors[0])
      if(!process.stdin.write(buffer)) await once(process.stdin,'drain')
    }
    process.stdin.end()
    const [code]=await exited
    assert.equal(code,0)
    assert.deepEqual(errors,[])
    return {file:filename,frames:rate*13,rate,fixture:'playLesson',silent:true}
  } finally {
    process?.stdin.end()
    if (exited) await exited
    await ctx.close()
    school.server.closeAllConnections()
    await new Promise(r=>school.server.close(r))
  }
}
