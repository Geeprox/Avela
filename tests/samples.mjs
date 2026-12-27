import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {liveVoices} from '../web/live-voices.js'
import {asLearner} from './profiles.mjs'

// Exercise the real picker in its own context. Fail even if a request would
// have returned a valid session. The speaker itself is outside this test.
export async function offlineSamples(browser,mobile=false) {
  let keys=0
  const app=await launch({vault:{get:async()=>{keys++;return ''},status:async()=>'missing'}})
  const context=await browser.newContext({reducedMotion:'reduce',...(mobile && {
    viewport:{width:390,height:844},isMobile:true,hasTouch:true
  })})
  try {
    const page=await context.newPage()
    const failed=[]
    page.on('pageerror',error=>failed.push(error.name))
    await page.goto(app.url)
    await asLearner(page,'Lee')
    await page.evaluate(()=>{
      function deny() {window.forbidden=true;throw Error('Unexpected media access')}
      navigator.mediaDevices.getUserMedia=deny
      window.RTCPeerConnection=deny
      const request=window.fetch
      window.readyClips=new Set()
      window.fetch=async (input,options)=>{
        const response=await request(input,options)
        if (response.ok && response.url.includes('/voices/')) {
          const read=response.arrayBuffer.bind(response)
          response.arrayBuffer=async()=>{
            const bytes=await read()
            window.readyClips.add(response.url)
            return bytes
          }
        }
        return response
      }
    })
    page.on('request',r=>{if(r.method()!=='GET')failed.push(r.method())})
    await page.click('header [data-act=settings]')
    await page.click('#voiceId')
    await page.waitForFunction(n=>window.readyClips.size===n,liveVoices.length,{timeout:15000})
    await context.setOffline(true)
    page.on('request',r=>{
      // Full Chrome can fetch the tab icon after the page has finished loading.
      if (r.resourceType()==='other' && r.url()===app.origin+'/favicon.svg') return
      failed.push('offline '+r.resourceType()+' '+new URL(r.url()).pathname)
    })
    const results=await page.evaluate(async()=>{
      const samples=[]
      const connect=AudioBufferSourceNode.prototype.connect
      let meter
      AudioBufferSourceNode.prototype.connect=function(target,...args) {
        if (target===this.context.destination) {
          meter=this.context.createAnalyser()
          connect.call(this,meter)
        }
        return connect.call(this,target,...args)
      }
      const signal=new Float32Array(2048)
      for (const row of document.querySelectorAll('[data-act=audition]')) {
        meter=null
        const start=performance.now()
        row.click()
        while (performance.now()-start<2500) {
          await new Promise(resolve=>setTimeout(resolve,5))
          if (!meter) continue
          meter.getFloatTimeDomainData(signal)
          if (signal.some(x=>Math.abs(x)>.01)) break
        }
        if (!meter || !signal.some(x=>Math.abs(x)>.01) || row.dataset.state!=='playing')
          throw Error('Missing signal for '+row.dataset.value)
        samples.push({id:row.dataset.value,ms:Math.round(performance.now()-start)})
      }
      if (window.forbidden) throw Error('Unexpected microphone or peer')
      return samples
    })
    assert.deepEqual(results.map(v=>v.id),liveVoices.map(v=>v.id))
    assert.equal(await page.getAttribute('[data-act=useVoice][aria-pressed=true]','data-value'),'bailin')
    await page.keyboard.press('Escape')
    assert.deepEqual(failed,[])
    assert.equal(keys,0)
    const times=results.map(v=>v.ms).sort((a,b)=>a-b)
    const count=times.length
    const medianMs=(times[Math.floor((count-1)/2)]+times[Math.floor(count/2)])/2
    return {count,medianMs,p95Ms:times[Math.ceil(count*.95)-1],maxMs:times.at(-1)}
  } finally {
    await context.close()
    app.server.closeAllConnections()
    await new Promise(resolve=>app.server.close(resolve))
  }
}
