import assert from 'node:assert/strict'
import {asLearner} from './profiles.mjs'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'
import {clip,forecast,take} from './a31-fixture.mjs'

export async function recordingClass({page,provider}) {
  let clips=0
  const turns=[],screen=[],requests=[]
  const teacher=createProvider({fetchImpl:async(url,options)=>{
    const data=JSON.parse(options.body)
    if(url.endsWith('completions')) {
      clips++
      return Response.json(take())
    }
    if(data.text?.format?.name==='avela_visual') {
      screen.push(JSON.parse(data.input))
      const plan={...forecast,sound:screen.length===1?clip:'keep'}
      return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(plan)}]}]})
    }
    requests.push(data)
    const text=turns.length===1?'Which train do you want?':turns.length===2?'Listen to the announcement.':'Let’s take the bus.'
    const item=turns.length===2 ? {type:'function_call',name:'offer_recording',status:'completed',
      arguments:JSON.stringify({...clip,text})}:{type:'message',role:'assistant',content:[{type:'output_text',text}]}
    return Response.json({output:[item]})
  }})
  const app=await launch({memoryFile:':memory:',provider:{...provider,clip:teacher.clip,visual:teacher.visual,
    chat(body,...args){turns.push(body);return teacher.chat(body,...args)}},
    vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const act=name=>page.locator('[data-act="'+name+'"]:visible').first().click()
  const draft=page.locator('#draft'),button=page.locator('#recording')
  async function answer(text) {await draft.fill(text);await draft.press('Enter')}
  try {
    await page.goto(app.url)
    await asLearner(page,'Sky')
    await act('beginClass')
    if(await page.locator('#reviewClass').isVisible())await page.uncheck('#reviewClass')
    await page.fill('#firstWords','我想练习听懂车站的广播。')
    const ready=page.waitForResponse(r=>r.url().endsWith('/api/clip'),{timeout:7000})
    await act('meetText')
    assert.equal((await ready).status(),200)
    await page.getByText('Which train do you want?').waitFor()
    assert(await button.isHidden())
    await answer('The next one.')
    // A 200 response and a visible speaker can both precede decoding.
    // Exercise the actual ready action even when the first paint says preparing.
    await page.getByRole('button',{name:'播放 · 站台广播',exact:true}).waitFor()
    assert(await button.isEnabled())
    assert(turns[1].canOfferClip)
    assert.deepEqual(turns[1].reserveSound,clip)
    assert(requests[1].tools.some(t=>t.name==='offer_recording'))
    assert.equal(await button.getAttribute('aria-label'),'播放 · 站台广播')
    assert(!(await page.locator('body').textContent()).includes(clip.line))
    const box=await button.boundingBox(),size=page.viewportSize()
    assert(box.x>=0 && box.y>=0 && box.x+box.width<=size.width && box.y+box.height<=size.height && box.height>=44)
    await button.click()
    await page.getByRole('button',{name:'重听 · 站台广播'}).waitFor({timeout:11000})
    await button.press('Enter')
    await page.getByRole('button',{name:'重听 · 站台广播'}).waitFor({timeout:11000})
    await answer('I’ll take the bus instead.')
    await page.getByText('Let’s take the bus.').waitFor()
    assert(await button.isHidden())
    assert.equal(clips,1)
    assert.deepEqual(turns.at(-1).messages.at(-1).recording,{...clip,plays:2,state:'ended'})
    assert(requests.at(-1).input[0].content.includes(clip.line))
    assert(!requests.at(-1).instructions.includes(clip.line))
    return {width:size.width,clips,plays:2,prepared:true}
  } finally {
    await page.goto('about:blank').catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
