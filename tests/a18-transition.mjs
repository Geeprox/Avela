import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'

const question='这次带我练听力，我想先听一句，不看字幕。'
const invitation='朋友刚学了样新本事。听完你想问他什么？'
const example='I tried pottery.'
const draft='我想先自己试试。'

function assistant(offer) {
  if (offer) return {type:'function_call',name:'offer_listening',status:'completed',
    call_id:'mock-listening',arguments:JSON.stringify({text:invitation})}
  return {type:'message',role:'assistant',content:[{type:'output_text',text:invitation}]}
}

async function watch(page) {
  await page.evaluate(()=>{
    window.firstLook?.disconnect()
    window.revealed=false
    const one=selector=>document.querySelector(selector)
    window.firstLook=new MutationObserver(()=>{
      if (/I tried|pottery/.test(document.body.innerText) || !one('#openBook').hidden && /pottery/.test(one('#line').textContent)) {
        window.revealed=true
      }
    })
    window.firstLook.observe(one('#studio'),{childList:true,subtree:true,attributes:true,characterData:true})
  })
}

export async function speechTransition({page,peer,provider,requests,preview}) {
  let offer=false,decline=false
  const calls=[],chats=[]
  const text=createProvider({fetchImpl:async(_,request)=>{
    const payload=JSON.parse(request.body)
    chats.push(payload)
    return Response.json({status:'completed',output:[assistant(offer)]})
  }})
  const teacher={...provider,chat:text.chat,live(body,...args) {
    calls.push(body)
    if (decline) throw Object.assign(new Error('语音连接未接通。'),{status:503})
    return provider.live(body,...args)
  }}
  const app=await launch({memoryFile:':memory:',provider:teacher,vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const act=(name,scope='')=>page.locator(scope+' [data-act="'+name+'"]:visible').first().click()
  const option=page.locator('#inside #listenFirst')
  const shortcut=page.locator('#utility [data-act=listenFirst]')
  const noMic=()=>page.evaluate(()=>!window.input || window.input.readyState==='ended')
  async function restored() {
    assert(await page.locator('#draft').isVisible())
    assert.equal(await page.inputValue('#draft'),draft)
    assert(await noMic())
    assert.equal(await shortcut.count(),1)
    assert(await page.locator('#draft').evaluate(el=>el===document.activeElement),'取消或失败后可以直接续写')
  }
  const readLive=()=>{
    const input=requests.at(-1).session.input
    const value=input[0].content[0].text
    return {settings:JSON.parse(value.slice(value.indexOf('{'))),words:input.slice(1).map(m=>m.content[0].text)}
  }
  async function begin() {
    await act('beginClass')
    await page.uncheck('#reviewClass')
    assert.equal(await option.count(),0)
    await page.fill('#firstWords',question)
  }
  async function writing(invited) {
    offer=invited
    await begin()
    const before=calls.length
    await act('meetText')
    await page.getByText(invitation,{exact:true}).waitFor()
    assert.equal(calls.length,before)
    assert(await noMic())
    assert(chats.at(-1).tools.some(t=>t.name==='offer_listening'))
    assert.equal(await shortcut.count(),invited?1:0)
  }
  async function unheard() {
    await page.waitForFunction(text=>document.querySelector('#line').textContent===text,example,{timeout:12000})
    assert.equal(await page.evaluate(()=>window.revealed),false)
    assert(await page.locator('#openBook').isHidden())
    assert(await page.locator('#line').isHidden())
    assert(!/I tried|pottery/.test(await page.locator('body').ariaSnapshot()))
    assert.equal(await page.locator('[data-act=captions]:visible').count(),1)
    assert.equal(await shortcut.count(),0)
    assert.equal(readLive().settings.listenFirst,true)
  }
  async function finish() {
    await page.click('#finish')
    await page.waitForFunction(()=>window.input?.readyState==='ended')
    await act('reset')
  }

  try {
    await page.goto(app.url)
    await act('beginClass')
    await act('newLearner')
    await page.fill('#loginName','Perry')
    await page.fill('#loginPassword','Synthetic')
    await act('enterLearner')
    await page.locator('#studio[data-plan=loaded]').waitFor()

    await writing(false)
    await act('write','#composer')
    await act('captions')
    await act('talk')
    assert.equal(await option.count(),0)
    await watch(page)
    await act('start')
    await unheard()
    assert.deepEqual(readLive().words,[question,invitation])
    await page.click('#text')
    assert(await page.getByText(example,{exact:true}).isVisible())
    await act('captions')
    assert(await page.locator('#line').isHidden())
    await act('film')
    assert(await page.locator('#film').evaluate(el=>el===document.activeElement))
    assert(await page.getByText(example,{exact:true}).isVisible())
    assert(await page.locator('#openBook').isVisible())
    await finish()

    await writing(true)
    const size=page.viewportSize()
    if (preview) {
      await page.setViewportSize({width:1440,height:900})
      await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({path:preview,quality:92,animations:'disabled'})
    }
    await page.setViewportSize({width:390,height:844})
    await shortcut.click({trial:true})
    await page.fill('#draft',draft)
    await shortcut.click()
    assert.equal(await option.count(),0)
    assert(await noMic())
    await page.locator('#inside [data-act=start]').click({trial:true})
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.keyboard.press('Escape')
    await page.setViewportSize(size)
    assert.equal(await page.inputValue('#draft'),draft)
    assert(await noMic())
    const count=calls.length
    await page.evaluate(()=>{
      window.capture=navigator.mediaDevices.getUserMedia
      navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Permission','NotAllowedError')}
    })
    await shortcut.click()
    await act('start')
    await page.getByText(/麦克风权限未开启/).waitFor()
    await restored()
    assert.equal(calls.length,count)
    await page.evaluate(()=>{
      navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{window.grant=async()=>{
        const media=await window.capture({audio:true})
        resolve(media)
        return media
      }})
    })
    await shortcut.click()
    await act('start')
    await page.getByRole('button',{name:'取消连接'}).click()
    await page.evaluate(async()=>{
      navigator.mediaDevices.getUserMedia=window.capture
      await window.grant()
    })
    await page.waitForFunction(()=>window.input?.readyState==='ended')
    await restored()
    assert.equal(calls.length,count)
    decline=true
    await shortcut.click()
    await act('start')
    await page.getByText('语音连接未接通。',{exact:true}).waitFor()
    await restored()
    assert.equal(calls.length,count+1)
    decline=false
    await shortcut.click()
    assert.equal(await option.count(),0)
    await watch(page)
    await act('start')
    await unheard()
    assert.deepEqual(readLive().words,[question,invitation])
    assert.equal(calls.length,count+2)
    await peer.evaluate(()=>window.channel.close())
    await page.waitForFunction(()=>window.input?.readyState==='ended')
    await unheard()
    await act('write','.actions')
    assert.equal(await page.inputValue('#draft'),draft)
    assert(!/pottery/.test(await page.locator('body').innerText()))
    await act('text')
    assert(await page.getByText(example,{exact:true}).isVisible())
    offer=false
    await page.click('#send')
    await page.locator('#utility [data-act=finish]').waitFor()
    assert.equal(chats.at(-1).input.at(-1).content,draft)
    assert.equal(await shortcut.count(),0)
    await act('finish','#utility')
    await act('reset')

    await writing(true)
    const previous=calls.length
    offer=false
    await page.fill('#draft','先不听，今天只打字。')
    await page.click('#send')
    await page.locator('#utility [data-act=finish]').waitFor()
    assert.equal(await shortcut.count(),0)
    assert.equal(calls.length,previous)
    assert(await noMic())
    await act('finish','#utility')
    await act('reset')

    await writing(true)
    await shortcut.click()
    await page.keyboard.press('Escape')
    await act('film')
    await act('write','#composer')
    await act('talk')
    await act('start')
    await page.getByText(example,{exact:true}).waitFor({timeout:12000})
    assert.equal(readLive().settings.listenFirst,undefined)
    await finish()

    offer=false
    await begin()
    assert.equal(await option.count(),0)
    await act('meetText')
    await page.getByText(invitation,{exact:true}).waitFor()
    assert.equal(await shortcut.count(),0)
    await act('captions')
    await act('write','#composer')
    await act('talk')
    assert.equal(await option.count(),0)
    await page.keyboard.press('Escape')
    await act('finish')
    await act('reset')

    await begin()
    assert.equal(await option.count(),0)
    await watch(page)
    await act('meetVoice')
    await unheard()
    assert.deepEqual(readLive().words,[question])
    await finish()

    await writing(true)
    await shortcut.click()
    await page.check('#privateLesson')
    await act('start')
    await page.waitForFunction(text=>document.querySelector('#line').textContent===text,example,{timeout:12000})
    assert.equal(calls.at(-1).memoryRevision,null)
    assert(!JSON.stringify(requests.at(-1).session.input).includes(invitation))
    assert(!JSON.stringify(requests.at(-1).session.input).includes(question))
    await finish()
    return {manual:true,invitation:true,declined:true,permissionDenied:true,cancelled:true,connectionRecovery:true,liveClosed:true,
      captionsOverride:true,arrival:true,historyWithdrawn:true,attempts:calls.length}
  } finally {
    await page.goto('about:blank').catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
