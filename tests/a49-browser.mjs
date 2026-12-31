import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {asLearner} from './profiles.mjs'

export async function quietClass({page,provider,requests}) {
  const plan='从自己误坐的车说起。留意她想自己说什么。'
  const suggestion='她也许想知道后来怎么回去的。'
  const opens=[],chat=[],coaching=[]
  const teacher={...provider,
    async coach({messages}) {
      coaching.push(messages.map(x=>x.role))
      return {ideas:[suggestion]}
    },
    async chat(body) {
      chat.push(body)
      return body.opening ? {text:'I got on the wrong bus this morning.',guidance:{direction:plan,keep:false}} :
        {text:'It went straight to the beach.'}
    },
    async live(body,...args) {
      opens.push(body)
      return provider.live(body,...args)
    }
  }
  const app=await launch({memoryFile:':memory:',provider:teacher,vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const act=key=>page.locator('[data-act='+key+']:visible').first().click()
  try {
    await page.goto(app.url)
    await asLearner(page,'Rin')
    await act('beginClass')
    await page.uncheck('#reviewClass')
    const sent=page.waitForResponse(app.origin+'/api/coach')
    await act('meetText')
    assert.equal((await sent).status(),200)
    assert.deepEqual(coaching,[['assistant']])
    await page.fill('#draft','Oh!')
    await page.click('#send')
    await page.getByText('It went straight to the beach.',{exact:true}).first().waitFor()
    assert.deepEqual(chat[0].messages,[])
    assert.equal(chat[1].lessonDirection,plan)
    assert.deepEqual(chat[1].ideas,[suggestion])
    assert(![plan,suggestion].some(text=>chat[1].messages.some(m=>m.text.includes(text))))
    await page.getByRole('button',{name:'收起键盘'}).click()
    await act('talk')
    await act('start')
    await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:16000})
    assert.equal(opens.length,1)
    assert(!opens[0].ideas?.includes(suggestion))
    const sentLive=requests.findLast(x=>x.session).session.input.map(x=>x.content[0].text)
    assert(sentLive[0].includes(plan))
    assert.deepEqual(sentLive.slice(1),['I got on the wrong bus this morning.','Oh!','It went straight to the beach.'])
    const visible=await page.locator('body').innerText()
    assert(!visible.includes(plan) && !visible.includes(suggestion))
    await page.locator('#finish.hangup').click()
    await page.locator('[data-act=reset]').waitFor()
    assert.equal(await page.evaluate(()=>window.input.readyState),'ended')
    return 'Opening, suggestion, short reply and speech handoff with the original intention'
  } finally {
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
