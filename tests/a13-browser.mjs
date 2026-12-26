import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {reactions,resume,suggestion} from './a13-cases.mjs'

export async function switchToVoice({page,provider,requests}) {
  const {body,prior}=resume()
  const messages=[...body.messages,{role:'assistant',text:'好，我们接着用语音练。'}]
  const speech={...provider,
    chat:async({messages:seen})=>{
      const i=seen.length
      assert.equal(seen.at(-1).text,messages[i-1].text)
      return {text:messages[i].text}
    },
    live:(body,key,signal,items)=>{
      assert.deepEqual(body.messages.map(({role,text})=>[role,text]),messages.map(({role,text})=>[role,text]))
      return provider.live(body,key,signal,items,prior)
    }}
  const app=await launch({memoryFile:':memory:',provider:speech,vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const act=name=>page.locator('[data-act="'+name+'"]:visible').first().click()
  const start=requests.length
  try {
    await page.goto(app.url)
    await act('beginClass')
    await act('newLearner')
    await page.fill('#loginName','Finch')
    await page.fill('#loginPassword','Synthetic')
    await act('enterLearner')
    await page.locator('#studio[data-plan=loaded]').waitFor()
    await act('beginClass')
    await page.uncheck('#reviewClass')
    for(const [i,{text}] of messages.entries()) {
      if (i%2) continue
      const sent=page.waitForResponse(r=>r.url().endsWith('/api/chat'))
      await page.fill(i?'#draft':'#firstWords',text)
      if (i) await page.click('#send')
      else await act('meetText')
      assert.equal((await sent).status(),200)
      await page.locator('#utility [data-act=finish]').waitFor()
    }
    await page.getByRole('button',{name:'收起键盘'}).click()
    await act('talk')
    await act('start')
    await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:11000})
    assert.equal(requests.length,start+1)
    const lines=requests.at(-1).session.input.slice(1).map(x=>x.content[0].text)
    const hint=lines.findIndex(line=>line.endsWith(suggestion))
    assert(hint>=0 && lines[hint+1]===reactions.boundary)
    assert.deepEqual(lines.slice(-2),messages.slice(-2).map(m=>m.text))
    await page.locator('#finish.hangup').click()
    await page.locator('[data-act=reset]').waitFor()
    assert.equal(await page.evaluate(()=>window.input.readyState),'ended')
  } finally {
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
