import assert from 'node:assert/strict'
import path from 'node:path'
import {asLearner} from './profiles.mjs'

export async function seascape(browser,school,root) {
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(7500)
  const settings=async()=>{
    await page.locator('header [data-act=settings]').click()
  }
  const choose=async name=>{
    await settings()
    await page.selectOption('#artwork',name)
    await page.keyboard.press('Escape')
  }
  const saveNote=async text=>{
    await page.fill('#memo',text)
    await page.click('[data-act=saveMemo]')
    await page.waitForFunction(()=>document.querySelector('#memo')?.value==='')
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
    assert(await page.locator('#openBook').isHidden())
    await page.getByRole('button',{name:'和 Elena 见面'}).click()
    await page.fill('#loginName','Book-reader')
    await page.locator('#loginName').press('Enter')
    await page.getByLabel('学习者 · Book-reader').waitFor()
    await page.locator('#sheet[data-panel=settings]').getByRole('button',{name:'检查连接'}).waitFor()
    assert(!await page.evaluate(()=>window.openedMic))
    assert(await page.locator('#openBook').isHidden())
    const first='第一笔 · Keep the table.'
    await page.click('[data-act=notes]')
    await saveNote(first)
    await page.keyboard.press('Escape')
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
    assert((await page.locator('#folio').innerText()).includes(first))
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
    assert.equal(await page.locator('.paper p').last().innerText(),first)
    assert.notEqual(await page.locator('#folio').evaluate(el=>getComputedStyle(el).backgroundImage),'none')
    await page.click('#putAway')
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.unroute('**/scenes/desk.webp')
    await settings()
    assert.equal(await page.locator('#sheet details,#sheet summary').count(),0)
    await page.click('[data-act=notes]')
    const last='最后一笔 · Could we order later?'
    const middle=('主菜还要等，先上什么？ How about the starters? 👩🏽‍🍳\n').repeat(32)
    await saveNote(middle)
    await saveNote(last)
    await page.keyboard.press('Escape')
    await page.reload()
    await page.getByLabel('学习者 · Book-reader').waitFor()
    for(const [width,height] of [[390,844],[320,568],[844,390],[1440,900]]) {
      await page.setViewportSize({width,height})
      await page.click('#openBook')
      await page.waitForFunction(()=>document.querySelector('#folio').innerText.includes('最后一笔'))
      let text=''
      for(let i=0;i<130;i++) {
        const leaf=await page.locator('#folio>.paper p').evaluateAll(nodes=>nodes.map(p=>({
          value:p.textContent,fit:p.scrollHeight<=p.clientHeight && p.scrollWidth<=p.clientWidth
        })))
        assert(leaf.every(p=>p.fit),'text must fit on '+width)
        text=leaf.map(p=>p.value).join('')+text
        if(await page.isDisabled('#earlier'))break
        await page.keyboard.press('ArrowLeft')
      }
      assert.equal(text,first+middle+last)
      await page.keyboard.press('ArrowRight')
      await page.click('#putAway')
      assert.equal((await page.textContent('#folio')).trim(),'')
    }
    await page.emulateMedia({reducedMotion:'no-preference'})
    await page.click('#openBook')
    await page.click('#earlier')
    assert(await page.locator('#folio .leaf').evaluate(el=>el.getAnimations().length>0))
    await page.keyboard.press('Escape')
    await asLearner(page,'Other-reader')
    assert(await page.locator('#openBook').isHidden())
    await settings()
    await page.click('[data-act=notes]')
    await saveNote('另一人的笔记')
    await page.keyboard.press('Escape')
    await page.click('#openBook')
    assert((await page.innerText('#folio')).includes('另一人的笔记'))
    assert(!(await page.innerText('#folio')).includes('最后一笔'))
    await page.click('#putAway')
    await settings()
    await page.click('[data-act=notes]')
    await page.click('[data-act=erase]')
    await page.keyboard.press('Escape')
    assert(await page.locator('#openBook').isHidden())
    assert(!await page.evaluate(()=>window.openedMic))
    assert.deepEqual(errors,[])
    return stats
  } finally {await context.close()}
}
