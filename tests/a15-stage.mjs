import assert from 'node:assert/strict'
import path from 'node:path'

export async function seascape(browser,school,root) {
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(7500)
  const settings=async()=>{
    await page.locator('header [data-act=settings]').click()
    await page.click('#appearance summary')
  }
  const choose=async name=>{
    await settings()
    await page.selectOption('#artwork',name)
    await page.keyboard.press('Escape')
  }
  await page.addInitScript(()=>{
    window.framesDrawn=[]
    const paint=CanvasRenderingContext2D.prototype.clearRect
    CanvasRenderingContext2D.prototype.clearRect=function(...args) {
      if(this.canvas.closest('#coast')) window.framesDrawn.push(performance.now())
      return paint.apply(this,args)
    }
    navigator.mediaDevices.getUserMedia=()=>{window.openedMic=true;throw new Error('no devices')}
  })
  try {
    await page.goto(school.url)
    await page.locator('#coast.on').waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await page.waitForFunction(()=>window.framesDrawn.length>=26)
    const stats=await page.evaluate(()=>{
      const frames=window.framesDrawn.slice(-24)
      const gaps=frames.slice(1).map((v,i)=>Math.round(v-frames[i])).sort((a,b)=>a-b)
      const c=document.querySelector('#coast canvas')
      return {width:c.width,height:c.height,drawGaps:gaps}
    })
    const shot=async name=>{
      if(process.argv.includes('--a15-preview')) await page.screenshot({path:path.join(root,'docs','a15-'+name+'.jpg'),quality:95})
    }
    await shot('train')
    const stamp=()=>page.evaluate(()=>window.framesDrawn.length)
    const signature=()=>page.evaluate(()=>{
      const c=document.querySelector('#coast canvas')
      const pixels=c.getContext('2d').getImageData(c.width*.63,c.height*.23,c.width*.2,c.height*.38)
      return pixels.data.reduce((a,b)=>Math.imul(a^b,16777619),1)
    })
    const before=await signature()
    await page.waitForTimeout(480)
    assert.notEqual(before,await signature())
    const paused=async()=>{
      await page.waitForTimeout(150)
      const frame=await stamp()
      await page.waitForTimeout(260)
      assert.equal(await stamp(),frame)
    }
    await page.emulateMedia({reducedMotion:'reduce'})
    await paused()
    for(const [width,height] of [[320,568],[390,844],[800,600],[1024,768],[1280,720],[1680,1050],[1440,900]]) {
      await page.setViewportSize({width,height})
      await page.click('#openBook')
      const [visible,measure]=await page.locator('#folio').evaluate(el=>{
        const {left,right,top,bottom}=el.getBoundingClientRect()
        const close=document.querySelector('#putAway').getBoundingClientRect()
        return [left>=0 && right<=innerWidth && top>=0 && bottom<=innerHeight &&
          (close.top>=bottom || close.right<=left),[left,right,top,bottom,close.top,close.right]]
      })
      assert(visible,'pages at '+width+'x'+height+' '+measure)
      await page.click('#putAway')
    }
    await page.emulateMedia({reducedMotion:'no-preference'})
    await page.waitForFunction(n=>window.framesDrawn.length>n+3,await stamp())
    await page.click('#openBook')
    await page.locator('#worktop').waitFor()
    assert(await page.locator('#openBook').isHidden())
    await paused()
    assert((await page.locator('#folio').innerText()).includes('很高兴认识你'))
    await page.waitForTimeout(280)
    await shot('desk')
    await page.keyboard.press('Escape')
    await page.locator('#worktop').waitFor({state:'hidden'})
    await settings()
    await page.check('#still')
    await page.keyboard.press('Escape')
    await paused()
    await page.reload()
    await page.locator('#coast.on').waitFor()
    await paused()
    await choose('harbour')
    await page.reload()
    await page.locator('#harbour.on').waitFor()
    await paused()
    await choose('coast')
    await settings()
    await page.uncheck('#still')
    await page.keyboard.press('Escape')
    await page.setViewportSize({width:390,height:844})
    await page.waitForFunction(n=>window.framesDrawn.length>n+9,await stamp())
    await page.reload()
    await page.waitForFunction(()=>window.framesDrawn.length>30)
    await shot('narrow')
    await page.click('#openBook')
    await page.waitForTimeout(600)
    await shot('paper')
    await page.click('#putAway')
    await choose('tide')
    await page.locator('#tide.on').waitFor()
    await paused()
    await page.route('**/scenes/desk.webp',route=>route.abort())
    await page.reload()
    await page.click('#openBook')
    assert(!await page.locator('#worktop.painted').count())
    assert((await page.locator('.paper p').last().innerText()).includes('很高兴认识你'))
    assert.notEqual(await page.locator('#folio').evaluate(el=>getComputedStyle(el).backgroundImage),'none')
    await page.click('#putAway')
    assert(!await page.evaluate(()=>window.openedMic))
    assert.deepEqual(errors,[])
    return stats
  } finally {await context.close()}
}
