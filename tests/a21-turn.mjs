import {asLearner} from './profiles.mjs'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'

export async function liveTurn({page,peer,provider,preview,replyPreview}) {
  const app=await launch({memoryFile:':memory:',provider,vault:{status:async()=>'keychain',get:async()=>'fixture'}})
  const act=name=>page.locator('[data-act="'+name+'"]:visible').first().click()
  const line=text=>page.waitForFunction(t=>document.querySelector('#line').textContent===t,text)
  const send=(role,delta,start_ms,end_ms)=>peer.evaluate(e=>window.send(e),
    {type:'session.'+role+'_transcript.delta',delta,start_ms,end_ms})
  const size=page.viewportSize()
  const teacher='The first cup I made was so small, even my espresso wouldn’t fit.'
  const start='Oh, what did you end up'
  const lead=page.getByText(teacher,{exact:true})
  const live=app.origin+'/api/live'
  let attempts=0,mutedAtOffer=false
  try {
    await page.setViewportSize({width:1440,height:900})
    await page.route(live,async route=>{
      attempts++
      mutedAtOffer=await page.evaluate(()=>window.input?.enabled===false)
      await route.fulfill({json:{sdp:'incomplete media description'}})
    })
    await page.goto(app.url)
    await asLearner(page,'Kit')
    await act('beginClass')
    if(await page.locator('#reviewClass').isVisible()) await page.uncheck('#reviewClass')
    await act('meetVoice')
    await page.locator('#toast.show').filter({hasText:'语音会话已创建'}).waitFor()
    assert(mutedAtOffer)
    assert.equal(attempts,1)
    assert(await page.evaluate(()=>window.input.readyState==='ended'))
    assert.equal(await page.locator('#elapsed').textContent(),'')
    await page.unroute(live)
    await page.goto('about:blank')
    await page.goto(app.url)
    await asLearner(page,'Kit')
    await act('beginClass')
    if(await page.locator('#reviewClass').isVisible()) await page.uncheck('#reviewClass')
    await act('meetVoice')
    await line('I tried pottery.')
    assert(await page.evaluate(()=>window.input.enabled))
    assert(!(await page.getByRole('status').allTextContents()).some(text=>/\d+:\d+/.test(text)))
    await send('output',teacher,2600,6700)
    await line(teacher)
    await send('input',start,6500,7800)
    await line(start)
    assert.equal(await lead.count(),0,'电影字幕只保留当前一句')
    assert.equal(await page.locator('#speaker').textContent(),'我')
    assert.equal(await page.locator('#role').textContent(),'语音转写')
    await send('input','using it for?',9650,10550)
    await line('using it for?')
    assert.equal(await lead.count(),0)
    if (preview) await page.screenshot({path:preview,quality:94,animations:'disabled'})
    await act('captions')
    assert(!(await page.locator('body').ariaSnapshot()).includes(teacher))
    assert(!(await page.locator('body').innerText()).includes(teacher))
    assert(!(await page.locator('body').innerText()).includes('using it for?'))
    await act('text')
    assert((await page.locator('#history').innerText()).includes(teacher))
    await line('using it for?')
    assert.equal((await page.locator('#content').innerText()).split(teacher).length,2)
    assert((await page.locator('#history').innerText()).includes(start))
    await act('film')
    await line('using it for?')
    assert.equal(await lead.count(),0)
    for (const [width,height] of [[390,844],[320,568]]) {
      await page.setViewportSize({width,height})
      assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth && document.querySelector('#content').scrollWidth<=document.querySelector('#content').clientWidth))
      assert(await page.locator('#finish').evaluate(el=>{
        const r=el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      }))
    }
    const next='My sister put a tiny cactus in it.'
    await send('output',next,11000,13300)
    await line(next)
    assert.equal(await lead.count(),0)
    const correction='Wait, I meant the blue one.'
    await send('input',correction,12600,14800)
    await line(correction)
    assert.equal(await page.getByText(next,{exact:true}).count(),0)
    const clarified='Oh, that one’s on my sister’s windowsill.'
    await send('output',clarified,14500,16600)
    await line(clarified)
    await peer.waitForFunction(()=>window.desk.some(x=>x.includes('"overlapAfter":true')),null,{timeout:4000})
    await act('text')
    const reply=page.locator('.past.me').filter({hasText:correction})
    assert(await reply.isVisible())
    assert((await page.locator('#history').innerText()).includes(next))
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth))
    await act('captions')
    assert(!(await page.locator('body').ariaSnapshot()).includes(correction))
    await act('text')
    assert(await reply.isVisible())
    await page.setViewportSize({width:1440,height:900})
    if (replyPreview) await page.screenshot({path:replyPreview,quality:94,animations:'disabled'})
    await send('input','Does she like it?',16900,18700)
    await line('Does she like it?')
    assert((await page.locator('#history').innerText()).includes(clarified))
    await page.click('#talk')
    assert.equal(await page.evaluate(()=>window.input.enabled),false)
    await page.click('#finish')
    await page.waitForFunction(()=>window.input.readyState==='ended')
    await page.locator('#sheet[data-panel=recap]').waitFor()
    return {pause:true,overlap:true,hidden:true,ended:true,mutedAtOffer,failedMediaRequests:attempts}
  } finally {
    await page.unroute(live)
    await page.goto('about:blank').catch(()=>{})
    await page.setViewportSize(size)
    await peer.evaluate(()=>window.pc?.close()).catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
