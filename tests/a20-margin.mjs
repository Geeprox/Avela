import {asLearner} from './profiles.mjs'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'

const first='和别人闲聊经常说了句 OK 就没下文了。我更愿意分享自己的经历，不太想打听别人。'
const opening='I used to dread Mondays, but now they’re my favorite day of the week.'
const invitation='Now I get a warm croissant on my way to work every Monday morning. 不用追问我，顺着“周一早上”聊聊你自己的习惯就好。'
const anchor='every Monday morning'
const hint='说自己的习惯，可以用 On Monday mornings, I usually… 开个头。'
const attempt='I walk to a café with my sister on Mondays.'
const response='A Monday tradition! My sister and I used to share one pastry on the bus.'
const threadStart='Give me a start, please.'
const cue='What made you…'
const pause='Let me finish.'

export async function marginClass({page,provider,preview}) {
  const turns=[]
  const text=createProvider({fetchImpl:async(_,request)=>{
    const {input,tools}=JSON.parse(request.body)
    assert(tools.some(t=>t.name==='offer_hint'))
    const last=input.at(-1).content
    if(last===first) assert(tools.some(t=>t.name==='guide_lesson'))
    const item=last===threadStart || last===pause ? {type:'function_call',name:'leave_space',status:'completed',
      arguments:JSON.stringify({hint:last===pause?'':cue,guidance:{direction:'听她想问什么。',keep:true}})}:
      last==='OK.'?{type:'function_call',name:'offer_hint',status:'completed',
      arguments:JSON.stringify({text:invitation,anchor,hint,guidance:null})}:
      last===first?{type:'function_call',name:'guide_lesson',status:'completed',arguments:JSON.stringify({text:opening,keep:true,direction:'让她分享自己的经历。'})}:
      {type:'message',role:'assistant',content:[{type:'output_text',text:response}]}
    return Response.json({status:'completed',output:[item]})
  }})
  const teacher={...provider,async chat(body,...args) {
    turns.push(body)
    return text.chat(body,...args)
  }}
  const app=await launch({memoryFile:':memory:',provider:teacher,vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const act=name=>page.locator('[data-act="'+name+'"]:visible').first().click()
  const draft=page.locator('#draft')
  const mark=page.locator('#line').getByRole('button')
  const size=page.viewportSize()
  const line=text=>page.waitForFunction(s=>document.getElementById('line').textContent===s,text)
  async function begin() {
    await page.goto(app.url)
    await asLearner(page,'Kit')
    await act('beginClass')
    if(await page.locator('#reviewClass').isVisible()) await page.uncheck('#reviewClass')
    await page.fill('#firstWords',first)
    await act('meetText')
    await line(opening)
    assert.equal(await mark.count(),0)
    await draft.fill('OK.')
    await draft.press('Enter')
    await line(invitation)
    assert.equal(await mark.count(),1,'老师可留下提示，不把答案先说出来')
    assert.equal(await mark.textContent(),anchor)
    assert.equal(await mark.getAttribute('aria-pressed'),'false')
    assert(!(await page.locator('body').ariaSnapshot()).includes(hint))
    assert(!(await page.locator('body').textContent()).includes(hint))
    assert(turns.at(-1).canOfferHint)
    assert.equal(turns.at(-1).lessonDirection,'让她分享自己的经历。')
    assert(!await page.getByText(turns.at(-1).lessonDirection,{exact:true}).count())
    assert.deepEqual(turns.at(-1).messages.filter(m=>m.keepExchange).map(m=>m.text),[opening])
    assert(!(await page.locator('body').innerText()).includes('guide_lesson'))
    assert.equal(turns.at(-1).messages.at(-1).text,'OK.')
  }
  async function finish(opened) {
    await draft.fill(attempt)
    await draft.press('Enter')
    await line(response)
    assert.equal(await mark.count(),0)
    const {messages}=turns.at(-1)
    assert.equal(!!messages.at(-1).afterHint,opened)
    assert.equal(!!messages.at(-1).hintAvailable,!opened)
    assert.equal(messages.at(-2).text.includes(hint),opened)
    assert.deepEqual(messages.filter(m=>m.role==='user').map(m=>m.text),[first,'OK.',attempt])
    assert(!(await page.locator('body').innerText()).includes(hint))
  }
  try {
    await page.setViewportSize({width:1440,height:900})
    await page.emulateMedia({reducedMotion:'no-preference'})
    await begin()
    assert(await mark.evaluate(el=>getComputedStyle(el).animationName!=='none' && getComputedStyle(el).animationIterationCount==='1'))
    await finish(false)
    await page.goto('about:blank')
    await page.emulateMedia({reducedMotion:'reduce'})
    await begin()
    const before=turns.length
    await draft.fill('I walk')
    await mark.focus()
    await mark.press('Enter')
    await page.getByText(hint,{exact:true}).waitFor()
    assert.equal(await mark.getAttribute('aria-pressed'),'true')
    assert.equal(await draft.inputValue(),'I walk')
    assert(await mark.evaluate(el=>el===document.activeElement))
    assert.equal(await mark.evaluate(el=>getComputedStyle(el).animationName),'none')
    await mark.press('Space')
    assert.equal(await mark.getAttribute('aria-pressed'),'false')
    assert(!(await page.locator('body').ariaSnapshot()).includes(hint))
    await mark.click()
    await page.mouse.move(10,10)
    await mark.press('Escape')
    assert.equal(await mark.getAttribute('aria-pressed'),'false')
    await mark.click()
    await page.mouse.move(10,10)
    assert.equal(turns.length,before)
    await draft.focus()
    const controls=page.locator('#utility [data-act=finish]')
    assert(await controls.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }),'展开较长的提示后仍可回顾课堂')
    assert(await mark.evaluate(el=>{
      const range=document.createRange()
      range.setStart(el.nextSibling,0)
      range.setEnd(el.nextSibling,1)
      const last=el.getClientRects()[el.getClientRects().length-1]
      return range.getBoundingClientRect().y<last.bottom-1
    }),'原句结尾的句号不能落到下一行开头')
    if (preview) await page.screenshot({path:preview,quality:94,animations:'disabled'})
    for (const [width,height] of [[390,844],[320,568]]) {
      await page.setViewportSize({width,height})
      assert(await mark.evaluate(el=>el.getBoundingClientRect().width>0))
      assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth && document.querySelector('#content').scrollWidth<=document.querySelector('#content').clientWidth))
      await mark.click()
      await mark.click()
      assert.equal(await draft.inputValue(),'I walk')
    }
    await mark.click()
    assert.equal(await mark.getAttribute('aria-pressed'),'false')
    await finish(true)
    const pencil=page.locator('#spokenHint')
    const send=async text=>{
      await draft.fill(text)
      await draft.press('Enter')
    }
    for (const [width,height,request,open] of [[320,568,threadStart,true],[390,844,threadStart,false],[1440,900,pause,false]]) {
      await page.setViewportSize({width,height})
      await send(request)
      await page.getByPlaceholder('接着写…').waitFor({timeout:4000})
      assert(turns.at(-1).canLeaveSpace)
      assert(await draft.evaluate(el=>el===document.activeElement))
      assert.equal(await pencil.isVisible(),request===threadStart)
      assert(!(await page.locator('body').ariaSnapshot()).includes(cue))
      const n=turns.length
      if (open) {
        await draft.fill('What')
        await pencil.press('Enter')
        assert.equal(await pencil.innerText(),cue)
        assert.equal(await draft.inputValue(),'What')
        assert(await pencil.evaluate(el=>{
          const r=el.getBoundingClientRect()
          return el===document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
        }))
      }
      assert.equal(turns.length,n)
      await send('What made you choose Mondays?')
      await page.getByPlaceholder('接着写…').waitFor({state:'hidden'})
      await line(response)
      const [prev,reply]=turns.at(-1).messages.slice(-2)
      assert.equal(prev.text,request)
      assert(prev.leftSpace && prev.keepExchange && reply.afterSpace)
      assert.equal(turns.at(-1).lessonDirection,'听她想问什么。')
      assert.equal(!!reply.hintAvailable,request===threadStart && !open)
      assert.equal(reply.openedHint,open?cue:undefined)
      assert.equal(!!reply.afterHint,open)
      assert.equal(await pencil.isVisible(),false)
    }
    return {teacherReplies:turns.length,extraRequests:0}
  } finally {
    await page.goto('about:blank').catch(()=>{})
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.setViewportSize(size)
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
