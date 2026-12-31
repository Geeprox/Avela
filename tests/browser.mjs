import {keepVisual,emptyPreparation} from './visual-fixture.mjs'
import {sameTable} from './a44-browser.mjs'
import {quietClass} from './a49-browser.mjs'
import {independentConversation} from './a35-browser.mjs'
import {asLearner,profiles} from './profiles.mjs'
import {offlineSamples} from './samples.mjs'
import {recordingClass} from './a31-recording.mjs'
import {studioClass} from './a23-stage.mjs'
// Exercise the shipped classroom with two Chromium peers, no provider access.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'
import {answer as syntheticReply,family,restartFamily} from './family.mjs'
import {secondVisit} from './second-visit.mjs'
import {historyClassroom} from './a10-browser.mjs'
import {comparisonClassroom} from './a11-browser.mjs'
import {ordinaryClassroom,upgradeSharedMethod,interruptedUpgrade} from './a12-browser.mjs'
import {switchToVoice} from './a13-browser.mjs'
import {seascape} from './a15-stage.mjs'
import {sceneContinuity} from './a16-context.mjs'
import {arrivalClassroom} from './a16-arrival.mjs'
import {listeningClassroom} from './a17-listening.mjs'
import {speechTransition} from './a18-transition.mjs'
import {marginClass} from './a20-margin.mjs'
import {liveTurn} from './a21-turn.mjs'
import {recoverReview} from './a19-recovery.mjs'

const home = os.homedir(), root = fs.realpathSync(fileURLToPath(new URL('..',import.meta.url)))
const hash = createHash('sha256').update(root).digest('hex').slice(0,12)
const platform=process.platform==='darwin'?'macos':process.platform
// Full Chrome creates a Unix socket below TMPDIR. Keep its path short on
// disposable Linux runners, while retaining a distinct locked test directory.
const runner=platform==='linux' && process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_TEMP
const parent = runner ? path.join(runner,'avela-'+hash) :
  path.join(home,'Library/Caches/CodexBuilds.noindex',path.basename(root)+'-'+hash,'playwright-'+platform,'check')
fs.mkdirSync(parent,{recursive:true})
const dir = fs.mkdtempSync(path.join(parent,'classroom-'))
const lock = path.join(dir,'active.lock')
const listeningOnly=process.argv.includes('--listening-only')
const transitionOnly=process.argv.includes('--transition-only')
const recoveryOnly=process.argv.includes('--recovery-only')
const marginOnly=process.argv.includes('--margin-only')
const turnOnly=process.argv.includes('--turn-only')
const mobileOnly=process.argv.includes('--mobile-only')
const studioOnly=mobileOnly || process.argv.includes('--studio-only')
const guestOnly=process.argv.includes('--partner-only')
const quietOnly=process.argv.includes('--quiet-only')
const welcomeOnly=process.argv.includes('--welcome-only')
const arrivalOnly=welcomeOnly || quietOnly || guestOnly || studioOnly || turnOnly || marginOnly || recoveryOnly || transitionOnly || listeningOnly || process.argv.includes('--arrival-only')
const data = {root,tool:'Playwright Chromium '+platform,purpose:'Classroom arrival, continuity, consent, correction and WebRTC',
  reproduce:'node tests/browser.mjs '+process.argv.slice(2).join(' '),created:new Date().toISOString(),status:'running',
  retain:'manifest only; release screenshots in docs',artifacts:'ephemeral Chromium profile, synthetic teacher-fixture.sqlite removed after server close'}
const record = () => fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(data,null,2))
fs.writeFileSync(lock,String(process.pid),{flag:'wx'})
record()
process.env.TMPDIR = dir
let browser, server, peer, page
async function reviewAfterClose(browser,provider,vault) {
  const holding=Promise.withResolvers()
  let count=0
  const school=await launch({vault,provider:{...provider,async plan(body,key,signal) {
    count++
    assert(body.background && body.auto)
    await holding.promise
    assert(!signal.aborted)
    return {plan:{focus:'练习把故事讲完',today:{title:'小小的意外',why:'上次说到一半，今天接着说。'}}}
  }}})
  const context=await browser.newContext({reducedMotion:'reduce'})
  const login=async create=>{
    const student=await context.newPage()
    student.setDefaultTimeout(8000)
    student.on('pageerror',err=>errors.push(err.message))
    await student.goto(school.url)
    if (create) await asLearner(student,'Mo')
    else await student.getByLabel('学习者 · Mo',{exact:true}).waitFor()
    await student.locator('#studio[data-plan=loaded]').waitFor()
    return student
  }
  try {
    const student=await login(true)
    await student.locator('[data-act=beginClass]:visible').first().click()
    await student.fill('#firstWords','I was on my way to the market when…')
    await student.locator('[data-act=meetText]').click()
    await student.locator('#utility [data-act=finish]').click()
    await student.close()
    const next=await login(false)
    await next.locator('nav [data-act=plan]').click()
    await next.getByText('停止整理',{exact:true}).waitFor()
    await next.keyboard.press('Escape')
    holding.resolve()
    await next.getByText('小小的意外',{exact:true}).first().waitFor()
    assert.equal(count,1)
  } finally {
    holding.resolve()
    await context.close()
    school.server.closeAllConnections()
    await new Promise(resolve=>school.server.close(resolve))
  }
}
const requests = [], errors = []
let key = 'missing'
const vault = {
  status:async()=>key, get:async()=>key === 'keychain' ? 'local-test' : '',
  configure:async()=>{key='keychain';return true}, remove:async()=>{key='missing';return true}
}
function localOnly(sdp) {
  const lines = sdp.split('\r\n')
  const retained = lines.filter(l => !l.startsWith('a=candidate:') || l.includes(' 127.0.0.1 '))
  assert(retained.some(l=>l.startsWith('a=candidate:')))
  return retained.join('\r\n')
}
const provider = createProvider({fetchImpl:async (url,request) => {
  const body = JSON.parse(request.body)
  if (url.endsWith('/images/generations')) {
    assert.equal(body.output_format,'webp')
    assert(body.prompt && !body.image)
    return Response.json({data:[{b64_json:fs.readFileSync(path.join(root,'web/scenes/coast.webp')).toString('base64')}]})
  }
  const prepared=emptyPreparation(body)
  if(prepared)return prepared
  if(body.text?.format?.name==='avela_visual') return keepVisual(body)
  requests.push(body)
  if (url.endsWith('/responses')) return Response.json({output:[{type:'message',role:'assistant',
    content:[{type:'output_text',text:syntheticReply(body)}]}],usage:{input_tokens:20,output_tokens:8}})
  assert.equal(body.transport.type,'webrtc')
  const answer = await peer.evaluate(async ({sdp,sample,ferry})=>{
    const pc = window.pc = new RTCPeerConnection()
    window.actions = []
    window.desk = []
    pc.ondatachannel = ({channel}) => {
      window.channel = channel
      window.send = event => channel.send(JSON.stringify(event))
      channel.onmessage = ({data})=>{
        const event = JSON.parse(data)
        window.actions.push(event.type)
        if(event.type==='session.thinking.append') {
          window.desk.push(event.content)
          window.send({type:'session.thinking.appended',client_event_id:event.event_id})
        }
        if (event.type==='response.item.create') window.lastLookup=event.item.output
        if (event.type === 'session.close') {
          window.send({type:'session.closed',usage:{seconds:20}})
        } else if (event.type.startsWith('session.input_audio.')) {
          window.send({type:event.type+'d',client_event_id:event.event_id})
        }
      }
      const begin = ()=>{
        window.send({type:'session.started'})
        if (sample) {
          window.signalUntil=performance.now()+850
          if (ferry) window.send({type:'session.output_transcript.delta',delta:'Are you taking the morning ferry?',start_ms:50,end_ms:790})
          return
        }
        window.send({type:'session.output_transcript.delta',delta:'I tried',start_ms:50,end_ms:260})
        window.send({type:'session.output_transcript.delta',delta:' pottery.',start_ms:280,end_ms:680})
      }
      if(channel.readyState === 'open') begin()
      else channel.onopen = begin
    }
    if (sample) {
      const track=new MediaStreamTrackGenerator({kind:'audio'})
      const writer=track.writable.getWriter()
      const timer=setInterval(async()=>{
        const data=new Float32Array(960)
        if (performance.now()<window.signalUntil) for (let i=0;i<data.length;i++) data[i]=Math.sin(i*Math.PI/48)*.18
        const packet=new AudioData({format:'f32',sampleRate:48000,numberOfFrames:960,numberOfChannels:1,
          timestamp:Math.round(performance.now()*1000),data})
        try {await writer.write(packet)} catch {clearInterval(timer)} finally {packet.close()}
      },20)
      const release=()=>{clearInterval(timer);track.stop();pc.close()}
      pc.addEventListener('datachannel',({channel})=>channel.addEventListener('close',release))
      setTimeout(release,12000)
      pc.addTrack(track,new MediaStream([track]))
    } else {
      const source = await navigator.mediaDevices.getUserMedia({audio:true})
      pc.addTrack(source.getAudioTracks()[0],source)
    }
    await pc.setRemoteDescription({type:'offer',sdp})
    await pc.setLocalDescription(await pc.createAnswer())
    if(pc.iceGatheringState !== 'complete') await new Promise(resolve=>{
      pc.onicegatheringstatechange=()=>{ if(pc.iceGatheringState === 'complete') resolve() }
    })
    return pc.localDescription.sdp
  },{sdp:localOnly(body.transport.sdp),sample:!body.session.delegation,ferry:JSON.stringify(body.session.input).includes('Harbour Line')})
  return Response.json({transport:{sdp:localOnly(answer)}})
}})
try {
  const require = createRequire(import.meta.url)
  const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright')
  const classroom = await launch({vault,provider,memoryFile:':memory:'})
  server = classroom.server
  const env = {...process.env,TMPDIR:dir}
  delete env.OPENAI_API_KEY
  const silent = process.argv.includes('--silent-device')
  browser = await chromium.launch({headless:true,env,
    args:[...(silent ? ['--disable-audio-output'] : []),'--disable-features=WebRtcHideLocalIpsWithMdns','--allow-loopback-in-peer-connection','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],
    executablePath: process.env.CHROMIUM_PATH || undefined})
  data.profile = fs.readdirSync(dir).some(name=>name.includes('profile'))
  assert(data.profile,'isolated profile missing')
  if(process.argv.includes('--profiles-only')) {
    data.profiles=await profiles({browser,dir,lock,preview:process.argv.includes('--profiles-preview') && path.join(root,'docs','a23-profiles.jpg')})
    data.status='passed'
  } else {
  const visualOnly=process.argv.includes('--stage-only')
  if (!arrivalOnly && !process.argv.includes('--transfer-only')) data.scene=await seascape(browser,classroom,root)
  if (process.argv.includes('--film')) {
    const {film}=await import('./a15-film.mjs')
    data.video=await film(browser,process.argv[process.argv.indexOf('--film')+1])
  }
  if (!arrivalOnly && !visualOnly && !process.argv.includes('--transfer-only')) {
    interruptedUpgrade({dir,lock})
    upgradeSharedMethod({dir,lock})
    await ordinaryClassroom(browser,root)
    data.ordinary='Three everyday classes, changed help, learner response and its basis, consent, Japanese class, revoke, retract, reopen'
    await comparisonClassroom(browser,root)
    data.comparison='Proposal, consent, two lessons, blinded new task, confirmed hint, read back, pause, resume, continue and discard'
    await historyClassroom(browser,root)
    data.archive='Three lessons, reopen, linked counterexample, correct, reopen, retract without paid generation'
  }
  async function voiceClassroom() {
    const context = await browser.newContext({reducedMotion:'reduce', permissions:['microphone'],
      ...mobileOnly && {viewport:{width:390,height:844},hasTouch:true,isMobile:true}})
    // 当系统音频设备不可用时，两端仅传递静音帧，仍由浏览器完成 WebRTC 协商与解码。
    if (silent) {
      data.microphone = 'Silent learner track, isolated teacher test signal, no system devices'
      await context.addInitScript(()=>{
        if (location.protocol==='about:') return
        navigator.mediaDevices.getUserMedia = async () => {
          const track = new MediaStreamTrackGenerator({kind:'audio'})
          const writer = track.writable.getWriter()
          const timer = setInterval(async()=>{
            if(track.readyState==='ended') {clearInterval(timer);return}
            const data=new Float32Array(960)
            if (window.testTeacherSignal) for (let i=0;i<data.length;i++) data[i]=(Math.random()-.5)*.4
            const packet = new AudioData({format:'f32',sampleRate:48000,numberOfFrames:960,numberOfChannels:1,
              timestamp:Math.round(performance.now()*1000),data})
            try {await writer.write(packet)} catch {clearInterval(timer)} finally {packet.close()}
          },20)
          return new MediaStream([track])
        }
      })
    }
    peer = await context.newPage()
    // Load the local origin for mic permission in the second peer.
    await peer.goto(classroom.origin+'/icons.js')
    page = await context.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',e=>{
      if (e.type()!=='error' || e.text().includes('503')) return
      const url=e.location().url
      const resource=url?.startsWith('http://127.0.0.1:')?new URL(url).pathname:''
      errors.push([resource,e.text()].filter(Boolean).join(' '))
    })
    page.setDefaultTimeout(6500)
    await page.addInitScript(()=>{
      if (location.protocol==='about:') return
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async constraints=>{
        window.micRequests=(window.micRequests||0)+1
        const media = await capture(constraints)
        window.input = media.getAudioTracks()[0]
        return media
      }
    })
    const act = (a,scope='')=>page.locator(scope+' [data-act="'+a+'"]:visible').first().click()
    const close = ()=>page.keyboard.press('Escape')
    async function meet() {
      if(welcomeOnly) {
        data.arrivalFixture=await arrivalClassroom({page,peer,provider})
        return
      }
      if(quietOnly || !arrivalOnly)data.quiet=await quietClass({page,provider,requests})
      if(quietOnly)return
      if(guestOnly || !arrivalOnly) data.partner=await independentConversation({page,peer,provider,requests})
      if(guestOnly || !arrivalOnly)data.table=await sameTable({page,peer,provider,requests})
      if(guestOnly) return
      if(studioOnly || !(turnOnly || marginOnly || recoveryOnly || transitionOnly || listeningOnly))
        data.studio=await studioClass({page,peer,provider,mobile:mobileOnly && {dir,lock,shots:process.argv.includes('--mobile-preview') && path.join(root,'docs')},preview:process.argv.includes('--a25-preview') && path.join(root,'docs','a25-table.jpg')})
      if(studioOnly || !(turnOnly || marginOnly || recoveryOnly || transitionOnly || listeningOnly))
        data.recording=await recordingClass({page,provider})
      if(studioOnly) return
      if (!listeningOnly && !transitionOnly && !recoveryOnly && !marginOnly) data.turn=await liveTurn({page,peer,provider,
        replyPreview:process.argv.includes('--a22-preview') && path.join(root,'docs','a22-reply.jpg'),
        preview:process.argv.includes('--a21-preview') && path.join(root,'docs','a21-turn.jpg')})
      if (turnOnly) return
      if (!listeningOnly && !transitionOnly && !recoveryOnly) data.margin=await marginClass({page,provider,
        preview:process.argv.includes('--a20-preview') && path.join(root,'docs','a20-margin.jpg')})
      if (marginOnly) return
      if (!listeningOnly && !transitionOnly) data.recovery=await recoverReview({page,provider})
      if (recoveryOnly) return
      if (!listeningOnly) data.transition=await speechTransition({page,peer,provider,requests,
        preview:process.argv.includes('--a18-preview') && path.join(root,'docs','a18-invitation.jpg')})
      if (transitionOnly) return
      data.listening=await listeningClassroom({page,peer,provider,requests,silent})
      if (listeningOnly) return
      await sceneContinuity({page,provider,requests})
      data.context='Class and disclosure preferences retained across role play, voice and text. New class isolated.'
      data.arrivalFixture=await arrivalClassroom({page,peer,provider})
      data.arrival='First class, no empty save, opt out, text goal then voice, two reviews after reset.'
    }
    if (arrivalOnly) return meet()
    const viewport = (width,height)=>page.setViewportSize({width,height})
    const snap = async name=>{
      await page.evaluate(()=>document.fonts.ready)
      if (process.argv.includes('--a8-preview') && ['desktop','first-meeting','today','result'].includes(name)) await page.screenshot({path:path.join(root,'docs','a8-'+name+'.jpg'),quality:92})
      if (process.argv.includes('--previews')) await page.screenshot({path:path.join(root,'docs',name+'.jpg'),quality:92})
    }
    await page.goto(classroom.url)
    await page.getByText('连接 OpenAI',{exact:true}).waitFor()
    assert(!page.url().includes('#'))
    await page.evaluate(()=>Promise.all([...document.querySelectorAll('.shot')].map(el=>{
      const img=new Image()
      img.src=getComputedStyle(el).backgroundImage.split('"')[1]
      return img.decode()
    })))
    for (const [w,h] of [[320,568],[375,667],[390,844],[768,1024],[1280,720],[1440,900]]) {
      await viewport(w,h)
      const clipped = await page.evaluate(()=>[...document.querySelectorAll('button,h1,header,footer,.utility')].filter(el=>{
        const b=el.getBoundingClientRect()
        return b.width && (b.left < -1 || b.right > innerWidth + 1 || b.top < -1 || b.bottom > innerHeight+1)
      }).map(el=>el.id||el.textContent))
      const occluded=await page.evaluate(()=>[...document.querySelectorAll('button')].filter(el=>{
        const b=el.getBoundingClientRect()
        return b.width && b.height && !el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
      }).map(el=>el.dataset.act))
      assert.deepEqual(occluded,[],String(w)+' '+JSON.stringify(occluded))
      assert.deepEqual(clipped,[],String(w)+' '+JSON.stringify(clipped))
      if(w===1440) await snap('desktop')
      if(w===390) await snap('mobile')
    }
    await asLearner(page,'Emil')
    await act('scene')
    await act('free','#inside')
    await act('write','.actions')
    await page.locator('#draft').waitFor()
    await act('write','#composer')
    await act('listen')
    await page.waitForFunction(()=>document.querySelector('#sample').currentTime > 0)
    await act('translation')
    await act('back')
    await act('talk')
    assert.equal(requests.length,0)
    await act('configure')
    await page.getByText('已更新。').waitFor()
    await page.selectOption('#pace','medium')
    await close()
    await act('scene')
    assert.equal(await page.locator('#inside [data-act=setScene]').count(),0)
    await page.fill('#situation','一同去冰岛看极光，回程接驳车突然提前，商量新的办法。')
    await act('ownScene')
    await viewport(390,844)
    await snap('platform')
    await act('goal')
    await page.fill('#goal','怎么问一个自然的问题？')
    await act('setGoal')
    await act('talk')
    await act('start')
    await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:11000})
    await page.waitForFunction(()=>document.querySelector('#audio').srcObject?.active)
    assert.equal(requests[0].session.speech_eagerness,'medium')
    assert.match(JSON.stringify(requests[0].session.input),/接驳车/)
    assert(!JSON.stringify(requests[0].session.input).includes('港口'))
    await peer.waitForFunction(async()=>[...(await window.pc.getStats()).values()].some(s=>s.type==='inbound-rtp'&&s.bytesReceived>0))
    await act('talk')
    assert.equal(await page.evaluate(()=>window.input.enabled),false)
    await act('talk')
    await peer.waitForFunction(()=>window.actions.includes('session.input_audio.unmute'))
    await act('captions')
    assert(await page.locator('#line').isHidden())
    assert(await page.locator('#openBook').isHidden())
    await act('film')
    await page.locator('#openBook').click()
    assert((await page.locator('#folio').innerText()).includes('转写'))
    await act('talk')
    assert.equal(await page.evaluate(()=>window.input.enabled),false)
    await act('talk')
    await page.locator('#putAway').click()
    await act('save')
    await peer.evaluate(()=>{
      const recent=['Did you do anything different last weekend?', 'I stayed home. What about you?', 'I finally tried something new!', 'Oh, really? What was it?']
      for (let i=0;i<72;i++) {
        const role = i%2 ? 'input' : 'output'
        window.send({type:'session.'+role+'_transcript.delta',delta:recent[i%4],start_ms:3000+i*1000,end_ms:3400+i*1000})
      }
      window.send({type:'session.output_transcript.delta',delta:'I tried pottery.',start_ms:76000,end_ms:76400})
    })
    await act('text')
    await page.waitForFunction(()=>document.querySelectorAll('.past').length === 73)
    assert(await page.evaluate(()=>{
      const holder = document.querySelector('#content')
      return holder.scrollHeight > holder.clientHeight && holder.scrollHeight-holder.scrollTop-holder.clientHeight < 4
    }))
    await act('film')
    await act('write')
    await act('handoff')
    await page.locator('#draft').waitFor()
    assert.equal(await page.evaluate(()=>window.input.readyState),'ended')
    assert.deepEqual(await peer.evaluate(()=>window.actions),['session.input_audio.mute','session.input_audio.unmute',
      'session.input_audio.mute','session.input_audio.unmute','session.close'])
    await page.fill('#draft','我听懂了。能教我一句怎么追问吗？')
    await page.locator('#send').click()
    await act('consent')
    await page.getByText('What was the best part?',{exact:true}).waitFor()
    assert.equal(requests[1].input.at(-2).content,'I tried pottery.')
    assert.equal(requests[1].input.filter(m=>m.role==='assistant').length,38)
    await snap('conversation')
    await act('write','#composer')
    await act('finish')
    await page.click('[data-act=readUsage]')
    await page.getByText('语音 · 服务端已结束').waitFor()
    await page.getByText('20 秒').waitFor()
    await act('recap')
    await act('reset')
    await act('language')
    await page.locator('[data-value="日语"]').click()
    await page.reload()
    await page.getByText('日语',{exact:true}).waitFor()
    await act('settings','header')
    await act('notes','#inside')
    assert((await page.innerText('#inside')).includes('I tried pottery.'))
    await act('erase')
    await close()
    assert.equal(await page.locator('.past').count(),0)
    assert.equal(requests.length,2)
    await act('scene')
    await act('free','#inside')
    await act('write','.actions')
    await page.fill('#draft','<img src=x onerror="alert(1)">')
    await page.locator('#send').click()
    const original=await page.inputValue('#draft')
    await page.route('**/api/chat',route=>route.fulfill({json:{error:'本次回复失败'},status:503}),{times:1})
    await act('consent')
    await page.waitForFunction(()=>document.querySelector('#draft').value !== '')
    assert.equal(await page.inputValue('#draft'),original)
    await page.locator('#send').click()
    await page.getByText('What was the best part?',{exact:true}).waitFor()
    assert.equal(await page.locator('.past img').count(),0)
    assert.equal(requests.length,3)
    assert(JSON.stringify(requests.at(-1).input).includes('日语'))
    assert(!JSON.stringify(requests.at(-1).input).includes('pottery'))
    await family({page,peer,act,close,viewport,snap,requests})
    await switchToVoice({page,provider,requests})
    await meet()
    data.handoff='48 turns through the classroom, simulated text teacher, same exchange in WebRTC request, input track released'
  }
  if (arrivalOnly) await voiceClassroom()
  else if (!visualOnly) await restartFamily({dir,lock})
  if (mobileOnly || (!visualOnly && !arrivalOnly)) data.offlineSamples=await offlineSamples(browser,mobileOnly)
  if (!arrivalOnly && !visualOnly && !process.argv.includes('--transfer-only')) {
    await voiceClassroom()
    await reviewAfterClose(browser,provider,vault)
    data.continuity='Closed the classroom before plan completion, logged in from another tab and read back the new plan. Live peer received an approved lookup.'
  }
  if (!arrivalOnly && !visualOnly) {
    data.profiles=await profiles({browser,dir,lock})
    await secondVisit({browser,dir,root,record,lock})
    data.return = 'Confirmed and corrected a suggestion, restarted service twice, tested privacy, deletion, cross-tab edits and an independent transfer, hint, interruption and delayed response.'
  }
  if (page && process.argv.includes('--native')) {
    // Exercise the actual Mac server and status dialog with no credential read or API calls.
    const actual = await launch()
    try {
      await page.goto(actual.url)
      await page.waitForFunction(()=>['密钥已配置','连接 OpenAI'].includes(document.querySelector('#connection').textContent))
      await page.locator('[data-act=settings]:visible').first().click()
      await page.locator('#pace').waitFor()
      data.nativeStatus = 'available'
    } finally {
      actual.server.closeAllConnections()
      await new Promise(resolve=>actual.server.close(resolve))
    }
  }
  assert.deepEqual(errors,[])
  data.status = 'passed'
  if(welcomeOnly)data.checks='Return, text and Live, two learner sessions, withdrawn material and delayed suggestions'
  else if(quietOnly)data.checks='Teacher opening, short reply and Live handoff'
  else data.checks = studioOnly ? 'Dynamic materials, captions, selection, image failure and handoff' : turnOnly ? 'Live reply across pauses, overlapping speech, view changes and hidden captions' : marginOnly ? 'optional teacher hint, draft, disclosure and reply' : recoveryOnly ? 'review recovery, retry, permission and cancellation' : transitionOnly ? 'writing to listening, permission, recovery and disclosure' : listeningOnly ? 'listening conditions through next lesson' : arrivalOnly ? 'Live reply, optional hint, review recovery, voice invitation, listening, context and arrival' : visualOnly ? 'coast animation, pause, restore, portrait and narrow' : !page ? 'return and transfer' : '6 layouts, audio sample, mock settings, two local WebRTC peers, fake mic, RTP, Live event fixture, mute, release, writing to listening and back, Live reply, optional hint, notes, receipt, restart'
  }
} catch (err) {
  data.status = 'failed'
  if (!browser) console.error(err.stack?.split('\n').filter(s=>s.includes('[err]')).slice(-6).map(s=>s.slice(0,280)))
  console.error(err.stack?.slice(0,820),errors.slice(0,3))
  if(page) console.error(await page.locator('#sample').evaluate(el=>[el.readyState,el.currentTime,el.paused,el.error?.code]).catch(()=>null))
  if(page) console.error((await page.locator('body').innerText({timeout:1000}).catch(()=>'' )).slice(-350))
  process.exitCode=1
} finally {
  await browser?.close()
  if (server) {
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
  data.finished=new Date().toISOString()
  record()
  if(fs.readFileSync(lock,'utf8')===String(process.pid)) fs.unlinkSync(lock)
  console.log(data.status,dir,fs.readdirSync(dir))
}
