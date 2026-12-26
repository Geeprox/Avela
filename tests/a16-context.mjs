import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'

export async function sceneContinuity({page,provider,requests}) {
  const turns=[]
  const simulated={
    ...provider,
    async chat(body,...args) {
      turns.push(body)
      const result=await provider.chat(body,...args)
      return body.rolePlay && !body.opening ? {...result,text:'I can leave it here for your friend.'} : result
    },
    live(body,...args) {
      turns.push(body)
      return provider.live(body,...args)
    }
  }
  const app=await launch({memoryFile:':memory:',provider:simulated,vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const act=(name,scope='')=>page.locator(scope+' [data-act="'+name+'"]:visible').first().click()
  async function chat(action) {
    const response=page.waitForResponse(r=>r.url().endsWith('/api/chat'))
    await action()
    assert.equal((await response).status(),200)
    await page.locator('#utility [data-act=finish]').waitFor()
    return turns.at(-1)
  }
  async function first(text) {
    await act('beginClass')
    await page.uncheck('#reviewClass')
    await page.fill('#firstWords',text)
    return chat(()=>act('meetText'))
  }
  async function send(text) {
    await page.fill('#draft',text)
    return chat(()=>page.click('#send'))
  }
  async function scene(text) {
    await act('scene')
    await page.fill('#situation',text)
    await act('ownScene')
    await page.getByText(text,{exact:true}).waitFor()
  }
  try {
    await page.setViewportSize({width:1360,height:860})
    await page.goto(app.url)
    await act('beginClass')
    await act('newLearner')
    await page.fill('#loginName','Juniper')
    await page.fill('#loginPassword','Synthetic')
    await act('enterLearner')
    await page.locator('#studio[data-plan=loaded]').waitFor()
    const goal='我想用英语商量代取。'
    const initial=await first(goal)
    assert(Number.isInteger(initial.memoryRevision))
    await scene('在社区书展取回一本手稿。')
    await act('write')
    const opening=await chat(()=>act('startText'))
    assert.equal(opening.messages[0].text,goal)
    assert.equal(opening.messages.length,2)
    assert(opening.opening && opening.rolePlay)
    const privateTurn=await send('今天别记录。Can my friend pick it up?')
    assert.equal(privateTurn.memoryRevision,null)
    await act('scene')
    await act('clearScene')
    const resumed=await send('刚才那句里的 leave 是什么意思？')
    assert.equal(resumed.intent,'learn')
    assert.equal(resumed.memoryRevision,null)
    assert.equal(resumed.situation,undefined)
    assert.equal(resumed.messages.at(-2).text,'I can leave it here for your friend.')
    assert.equal(resumed.messages.at(-2).rolePlay,opening.rolePlay)
    assert.equal(resumed.messages.at(-1).rolePlay,undefined)
    assert.equal(requests.at(-1).input.at(-2).content,resumed.messages.at(-2).text)
    await act('write','#composer')
    await act('talk')
    assert(await page.isChecked('#privateLesson'))
    assert(await page.isDisabled('#privateLesson'))
    await act('start')
    await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:11000})
    assert.equal(turns.at(-1).memoryRevision,null)
    assert(requests.at(-1).session.input.some(m=>m.content[0].text===resumed.messages.at(-2).text))
    await act('write')
    await act('handoff')
    const text=await send('刚才语音那句呢？这次也别评估我。')
    assert.equal(text.messages.at(-2).voice,true)
    assert.equal(text.messages.at(-1).voice,false)
    assert.equal(await page.evaluate(()=>window.input.readyState),'ended')
    await scene('改到社区花圃换种子。')
    await act('write')
    const later=await send('Could we swap seeds?')
    assert.notEqual(later.rolePlay,opening.rolePlay)
    assert.equal(later.intent,'free')
    assert.equal(later.memoryRevision,null)
    await act('finish','#utility')
    await act('reset')
    const fresh=await first('我今天想谈谈夏天。')
    assert.equal(fresh.messages.length,1)
    assert.equal(fresh.intent,'learn')
    assert(Number.isInteger(fresh.memoryRevision))
    assert(!JSON.stringify(requests.at(-1)).includes('pick it up'))
  } finally {
    await page.goto(app.origin+'/icons.js').catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
