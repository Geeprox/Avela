import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {reloadPlan} from './a16-arrival.mjs'

export async function listeningClassroom({page,peer,provider,requests,silent}) {
  const app=await launch({memoryFile:':memory:',provider,vault:{status:async()=>'keychain',get:async()=>'fixture'}})
  const act=name=>page.locator('[data-act="'+name+'"]:visible').first().click()
  const question='Our cabin door was too narrow for the canoe.'
  const reply='Did you get it through the window?'
  const send=(role,delta,start_ms,end_ms)=>peer.evaluate(event=>window.send(event),
    {type:'session.'+role+'_transcript.delta',delta,start_ms,end_ms})
  const line=page.locator('#line')
  const actual=[]
  const cases=[
    {name:'Nell',hidden:false,overlap:false},
    {name:'Bess',hidden:true,overlap:false},
    {name:'Milo',hidden:true,overlap:true},
    {name:'Iris',hidden:true,reveal:true},
    {name:'Emmy',hidden:true,blocked:true},
    {name:'Rowan',book:'earlier'},
    {name:'Arlo',book:'current'},
    {name:'Malin',settings:true},
    ...silent ? [{name:'Rory',hidden:true,signal:true}]:[]
  ]
  try {
    await page.goto(app.url)
    for (const {name,hidden,overlap,reveal,blocked,signal,book,settings} of cases) {
      await act('learners')
      await act('newLearner')
      await page.fill('#loginName',name)
      await act('enterLearner')
      await page.getByLabel('学习者 · '+name).waitFor()
      await page.locator('#studio[data-plan=loaded]').waitFor()
      await act('beginClass')
      await page.check('#reviewClass')
      if (blocked) await page.evaluate(()=>{
        document.querySelector('#audio').play=()=>Promise.reject(new DOMException('test','NotAllowedError'))
      })
      if (signal) await page.evaluate(()=>{
        const read=RTCPeerConnection.prototype.getStats
        RTCPeerConnection.prototype.getStats=async function(...args) {
          const report=await read.apply(this,args)
          const output=document.querySelector('#audio')
          for (const stat of report.values()) {
            if (stat.type==='inbound-rtp' && stat.kind==='audio' && stat.audioLevel>.04 && !output.paused)
              window.signalReceived=true
          }
          return report
        }
      })
      await act('meetVoice')
      await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:11000}).catch(async error=>{
        console.error('Synthetic call',name,await page.locator('#studio').getAttribute('data-subtitles'),await page.locator('#toast').innerText(),await page.locator('#statusText').textContent())
        throw error
      })
      if (blocked) await page.locator('#resume').waitFor()
      await send('input','What else did you make?',1100,2180)
      await page.getByText('What else did you make?',{exact:true}).waitFor()
      if (hidden) await act('captions')
      if (settings) {
        await act('settings')
        await page.locator('#sheet[open]').waitFor()
      }
      if (book) {
        await send('output','A canoe!',2300,2480)
        await send('input','Really?',2500,2730)
        await page.getByText('Really?',{exact:true}).waitFor()
        await page.click('#openBook')
        await page.click('#earlier')
      }
      await send('output',question,3000,5100)
      await page.waitForFunction(text=>document.querySelector('#line').textContent===text,question)
      assert.equal(await line.isVisible(),!hidden && !book)
      if (book) {
        const text=()=>page.locator('#worktop .paper p').allTextContents()
        assert(!(await text()).includes(question))
        if (book==='current') {
          await page.keyboard.press('ArrowRight')
          await page.click('#later')
          assert((await text()).includes(question))
        }
      }
      if (signal) {
        await peer.evaluate(()=>{window.testTeacherSignal=true})
        await page.waitForFunction(()=>window.signalReceived)
        await peer.evaluate(()=>{window.testTeacherSignal=false})
      }
      if (reveal) {
        await act('film')
        assert(await line.isVisible())
        await act('captions')
      }
      const before=await peer.evaluate(()=>window.desk.length)
      await send('input',reply,overlap?4600:5300,6500)
      await page.waitForFunction(text=>document.querySelector('#line').textContent===text,reply)
      await peer.waitForFunction(i=>window.desk.slice(i).some(x=>x.includes('"replyCue"')),before,{timeout:4000})
      const facts=await peer.evaluate(i=>window.desk.slice(i).filter(x=>x.includes('"replyCue"')),before)
      assert.equal(facts.length,1)
      const observed=JSON.parse(facts[0].slice(facts[0].indexOf('{')))
      if (book) await page.click('#putAway')
      if (settings) await page.keyboard.press('Escape')
      if (hidden) await act('film')
      const [response]=await Promise.all([page.waitForResponse(app.origin+'/api/plan'),act('finish')])
      assert.equal(response.status(),200)
      const data=JSON.parse(requests.at(-1).input[0].content)
      const responseLine=data.lesson.messages.at(-1)
      assert.deepEqual(observed,{replyCue:responseLine.cue})
      assert.equal(responseLine.text,reply)
      assert.equal(responseLine.voice,true)
      await page.locator('#inside [data-act=reset]').waitFor()
      await act('reset')
      const record=await reloadPlan(page,app.origin)
      const fact=record.plan.profile.find(item=>item.basis==='observed')
      assert.equal(fact.provenance.source,'voice')
      const cue={text:settings || book==='earlier'?'unknown':hidden && !reveal?'hidden':'available',...overlap && {overlap:true}}
      if (silent || blocked) cue.audio=signal?'signal':blocked?'blocked':'unknown'
      for (const observation of [responseLine.cue,fact.provenance.cue]) {
        if (!silent && !blocked) assert(['unknown','signal'].includes(observation?.audio))
        assert.deepEqual(observation,{audio:observation?.audio,...cue})
      }
      actual.push(responseLine.cue)
      await page.locator('nav [data-act=plan]').click()
      await act('profile')
      const conditions=page.locator('.j-findings .j-detail').filter({hasText:'接话前'})
      if (cue.text==='unknown') {
        await page.locator('.j-findings').waitFor()
        assert.equal(await conditions.count(),0)
      } else {
        await conditions.waitFor()
        const words=await conditions.innerText()
        assert(words.includes(cue.text==='hidden'?'字幕关闭':'文字曾显示'))
        assert.equal(words.includes('重叠'),!!overlap)
        assert.equal(words.includes('受阻'),!!blocked)
      }
      await page.keyboard.press('Escape')
      await act('beginClass')
      const [opening]=await Promise.all([page.waitForResponse(app.origin+'/api/chat'),act('meetText')])
      assert.equal(opening.status(),200)
      const first=requests.at(-1).input[0].content
      const {longTerm}=JSON.parse(first.slice(first.indexOf('{')))
      assert.deepEqual(longTerm.profile.find(p=>p.basis==='observed').provenance.cue,responseLine.cue)
      await page.locator('#utility [data-act=finish]').click()
      await act('reset')
    }
    return actual
  } finally {
    await peer.evaluate(()=>{window.testTeacherSignal=false})
    await page.goto('about:blank').catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}
