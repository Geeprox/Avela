import {createCoach} from './coach.js'
import {createDesk,paceMark} from './studio.js'
import {createPlanning} from './planning.js'
import {createScenes,createPreparation} from './scenarios.js'
import {ico} from './icons.js'
import {Thread,restrictions,sampleWithGaps} from './thread.js'
import {createVoice} from './voice.js'
import {createListening} from './listening.js'
import {createVoicePicker} from './voice-picker.js'
import {createTide} from './tide.js'
import {createCoast} from './coast.js'
import {introLine} from './journey.js'
import {createFolio} from './folio.js'
import {createTransfer} from './transfer.js'
import {invitation,publicPage} from './guest.js'
import {createJournal} from './memory.js'
import {identityMenu,restoreLearner,expiredSession} from './learners.js'

const $ = id => document.getElementById(id)
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const button = (action,label,style='outline',icon='',value='') =>
  `<button class="${style}" data-act="${action}" data-value="${esc(value)}">${icon ? ico(icon,18) : ''}${esc(label)}</button>`
for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin',ico(el.dataset.icon))
const artwork = {
  coast:{title:'海岸夜车'},
  tide:{title:'潮汐'},
  bookshop:{title:'旧书店'},
  airport:{title:'清晨候机厅'},
  harbour:{title:'雨中港湾',clip:'Well, look at that view. When do we ever get to slow down like this?',meaning:'你看这景色。我们平时哪有机会像这样慢下来？'},
  train:{title:'海边站台',clip:'That’s our train. Or we could stay and catch the sunset.',meaning:'我们的车到了。要不留下来看日落？'}
}
const welcome = {
  '英语':['What’s on your<br><em>mind today?</em>','今天，想聊点什么？'],
  '日语':['今日は何を<br><em>話そうか。</em>','今天，想聊点什么？'],
  '法语':['De quoi veux-tu<br><em>parler aujourd’hui ?</em>','今天，想聊点什么？'],
  '西班牙语':['¿De qué te gustaría<br><em>hablar hoy?</em>','今天，想聊点什么？']
}
const tokenFromURL = location.hash.slice(1)
history.replaceState(null,'',location.pathname)
// NAS 档案标识只属于当前浏览器，不出现在 URL、手记或模型输入中。
let ticket = tokenFromURL
try {
  if (ticket) sessionStorage.setItem('avela',ticket)
  else ticket = sessionStorage.getItem('avela')
  if (!ticket) {
    ticket = localStorage.getItem('avela.learner')
    if (!ticket) {
      ticket = Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
      localStorage.setItem('avela.learner',ticket)
    }
  }
} catch {}
let session
const restored=await restoreLearner(api).catch(()=>{
  document.getElementById('line').textContent='档案未打开，请刷新。'
  return null
})
session=restored?.token
const person=restored && {id:restored.id,name:restored.name}
const prefix=person?'avela.'+person.id+'.':'avela.setup.'
function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback }
  catch { return fallback }
}
function save(key, value) {
  try { localStorage.setItem(prefix + key, JSON.stringify(value)); return true }
  catch { return false }
}
const tide=createTide($('tide'))
const coast=createCoast(document.querySelector('#coast canvas'))
const prefs = {language:'英语', scene:'coast', eagerness:'low',...read('preferences',{})}
if (!Object.hasOwn(artwork,prefs.scene) || (prefs.scene==='harbour' && !prefs.portrait)) prefs.scene = 'coast'
const audioScene=()=>['coast','tide'].includes(prefs.scene)?'harbour':prefs.scene
if (typeof prefs.language !== 'string' || !prefs.language.trim()) prefs.language = '英语'
let notes = read('notes',[])
if (!Array.isArray(notes)) notes = []
let thread = new Thread()
let invite
const firstReviews=new WeakSet()
let account = {key:'checking',models:{}}
let mode='home', comparison=false, openingRequest=null, studyId
let subtitles = 'film', writing = false, goal = ''
let preview = false, translated = false, voice, pending, lastError = ''
let panelRevision=0
let allowText = false, currentPanel = '', popupTimer, tick
const entries=()=>mode==='learn' ? thread.entries.slice(thread.start) : thread.entries
const folio=createFolio({
  read() {
    const {language}=prefs,record=planning.current()
    const {privateSession,noAssessment}=thread.limits()
    const memoryRevision=journal.revision()
    const saved=person && !privateSession && !noAssessment
    const scope=saved && record?.hasHistory && memoryRevision!=null ?
      {language,version:record.version,memoryRevision}:undefined
    return {items:thread.entries.slice(thread.start),scope,notes:saved?notes.filter(note=>note.language===language):[]}
  },
  history:(request,signal)=>api('plan/history',request,signal),
  change:()=>{
    renderBackdrop()
    observePrompt()
  }
})

async function api(path, body = {}, signal) {
  const keepalive=body.background===true || path==='plan/cancel'
  const input=session ? {...body,learnerSession:session} : body
  if (body.background===true) {
    // Stay below the browser's shared keepalive quota, including JSON overhead.
    const head=new TextEncoder().encode(JSON.stringify({...input,messages:[]})).length
    input.messages=sampleWithGaps(body.messages,{maxBytes:60000-head})
  }
  const response = await fetch('api/'+path, {
    method:'POST', signal, keepalive, body:JSON.stringify(input),
    headers:{'Authorization':'Bearer '+ticket,'X-Avela-Request':'1','Content-Type':'application/json'}
  })
  const data = await response.json()
  if (!response.ok) {
    if (response.status===401 && session && !path.startsWith('learners/')) {
      const current = await api('learners/current').catch(e=>e.status===401 ? null : true)
      if (!current) expiredSession()
    }
    if (response.status === 409 && ['live','chat','transfer'].includes(path)) journal.reload()
    throw Object.assign(new Error('Request failed'), {safeMessage:data.error,status:response.status})
  }
  return data
}
const reason = err => err.safeMessage || '连接失败，请重试。'
const ready = () => ['keychain','env'].includes(account.key)
async function refresh() {
  try { account = await api('status') }
  catch (err) { account = {key:'offline',models:{},message:reason(err)} }
  renderConnection()
  renderContent(false)
}
function renderConnection() {
  $('connection').textContent = {checking:'正在检查设置',env:'密钥已配置',keychain:'密钥已配置',missing:'连接 OpenAI',unavailable:'检查钥匙串',offline:'服务未连接'}[account.key]
  $('connection').hidden=ready() || account.key==='checking'
}
function notice(text) {
  clearTimeout(popupTimer)
  $('toast').textContent = text
  $('toast').classList.add('show')
  popupTimer = setTimeout(() => $('toast').classList.remove('show'),3800)
}
const voicePicker=createVoicePicker({
  initial:restored?.voiceId,api,dialog:$('sheet'),sheet,settings,inCall:()=>!!voice,notice
})
function sheet(title,content,panel='') {
  panelRevision++
  listening.pause()
  voicePicker.stop()
  $('sheet').querySelector('.voice-back')?.remove()
  currentPanel = panel
  $('sheet').dataset.panel = panel
  $('title').textContent = title
  $('inside').innerHTML = content
  if (!$('sheet').open) $('sheet').showModal()
  $('sheet').scrollTop = 0
}
function close() {
  voicePicker.stop()
  currentPanel = ''
  $('sheet').close()
}
$('sheet').addEventListener('click', e => {
  if (e.target === $('sheet')) close()
})

function arrival() {
  const plan=planning.current()?.plan
  const loading=person && (!$('studio').dataset.memory || (journal.revision()!==null && !$('studio').dataset.plan))
  const idea=preparation.scene()
  const title=idea?.title || plan?.today?.title || (plan?'欢迎回来。':'很高兴认识你。')
  $('speaker').textContent='Elena'
  $('role').textContent=prefs.language+' · 私人教师'
  $('line').textContent=loading?'你好。':title
  $('line').classList.toggle('long-title',title.length>10)
  $('translation').textContent=loading?'正在打开课堂…':
    introLine(idea?.situation || plan?.today?.activity || plan?.focus || plan?.today?.why) || '中文、'+prefs.language+'都可以。'
  if (!loading && canResume()) {
    return button('resumeVoice','接通语音','join','mic')+button('resumeText','打字','casual','keyboard')+
      '<div class="before-class">'+button('beginClass','开场与隐私','casual')+button('scene','换个情境','casual')+'</div>'
  }
  const start=button('beginClass',loading?'读取进度…':plan?'继续学习':'和 Elena 见面','join','mic')
  return person?start+button('scene','更多方式','casual','lines'):start
}
function goFree() {
  if (busyClass()) return
  close()
  stopPreview()
  studio.reset()
  mode='free'
  comparison=false
  thread.separate({keepLimits:true})
  writing=false
  setSubtitles('film')
}
function busyClass() {return !!(pending || voice)}
function canResume() {
  const record=planning.current()
  return mode==='home' && person && ready() && record?.version>0 && record.plan &&
    journal.revision()!==null && !planning.pending() && !thread.entries.length && !preview && !writing &&
    !busyClass() && !$('draft').value.trim() && !goal && !studio.current()
}
function resumeClass(voiceMode) {
  if ($('sheet').open || !canResume()) return
  // Reuse the existing consent, including an explicit refusal of automatic review.
  return enterLesson(voiceMode,{record:planning.current(),message:'',use:true,revision:journal.revision()})
}
async function beginClass(methods=false) {
  if (busyClass()) return
  if (!person) return actions.learners('begin')
  const revision=panelRevision
  if (account.key==='checking' || !$('studio').dataset.memory || !$('studio').dataset.plan) await opened
  if (busyClass() || revision!==panelRevision) return
  if (!ready()) return settings()
  if (planning.pending()) return planning.actions.plan()
  if (person && !planning.current() && journal.revision()!==null) await planning.sync()
  if (busyClass() || revision!==panelRevision) return
  const record=planning.current()
  if (person && !record && journal.revision()!==null) return notice('暂时读不到进度，可先只聊天。')
  const adapt=record && (!record.version || record.automatic)
  const study=record?.study
  const review=record?'<label class="private-option adapt"><input type="checkbox" role="switch" id="reviewClass" '+(adapt?'checked':'')+'>课后自动更新学习计划</label>':''
  const compare=!record || !methods ? '' : study && study.status!=='active' ?
    '<small>可以在「我的学习」中'+(study.status==='paused'?'恢复比较':'查看 Elena 的练法提议')+'。</small>' :
    '<label class="private-option"><input type="checkbox" role="switch" id="comparison">'+(study?'这次继续比较练法':'了解不同练法')+'</label>'+
    '<small>'+(study?esc(study.question)+'　记录作答用时，可随时停止。':'了解后再决定。')+'</small>'
  sheet(methods?'比较练法':record?.plan?'开场与隐私':'和 Elena 见面',
    '<p class="kicker">'+esc(person.name)+'　·　'+esc(prefs.language)+'</p>'+
    (thread.entries.length?'<p class="sub">开始后会清空当前对话。</p>':'')+
    '<input id="firstWords" aria-label="先告诉 Elena" placeholder="留空，让 Elena 先说" maxlength="1200">'+
    button('meetVoice','接通语音','primary','mic')+button('meetText','用文字开始','outline','keyboard')+
    '<p id="classIssue" role="alert" class="alert"></p>'+
    '<div class="lesson-options">'+review+journal.option()+compare+'</div>','begin')
  $('firstWords').dataset.version=String(record?.version)
}
async function enterClass(voiceMode) {
  if (busyClass()) return
  const first=$('firstWords'),option=$('reviewClass')
  if (!first || first.disabled) return
  if ($('draft').value.trim()) {
    $('classIssue').textContent='请先发送或清空草稿。'
    return
  }
  const record=planning.current()
  const writingPlan=person && journal.revision()!==null
  if (writingPlan && (!record || !option || String(record.version)!==first.dataset.version)) return beginClass()
  const controls=$('inside').querySelectorAll('input:enabled,button[data-act^="meet"]:enabled')
  for (const control of controls) control.disabled=true
  const issue=$('classIssue')
  const revision=journal.revision()
  const initial=restrictions([{role:'user',text:first.value}])
  try {
    const firstReview=writingPlan && !initial.privateSession && !initial.noAssessment && await planning.configure(option.checked)
    if (!first.isConnected || !$('sheet').open || journal.revision()!==revision) return
    const message=first.value.trim()
    const use=!message && !goal && !initial.privateSession && !initial.noAssessment && !startSuspended()
    const compare=!!$('comparison')?.checked && !$('privateLesson')?.checked && !initial.noAssessment && !initial.privateSession
    await enterLesson(voiceMode,{record,firstReview,message,use,compare,first,revision})
  } catch (err) {
    issue.textContent=reason(err)
    if (err.status===409) planning.sync()
  } finally {
    for (const control of controls) control.disabled=false
  }
}
async function enterLesson(voiceMode,{record,firstReview,message,use,compare=false,first,revision}) {
  // If the preview isn't ready, start with the current learning goal. Never
  // stage yesterday's scene or let a late draft replace today's conversation.
  const room=new Thread()
  const owner=person?.id,day=journal.dayKey()
  if(use && !compare && preparation.scene()) {
    const before=thread,stamp=panelRevision,job=pending=new AbortController()
    const current=await preparation.confirm({language:record.language,version:record.version,memoryRevision:revision})
    if(pending!==job)return
    pending=null
    if(job.signal.aborted || thread!==before || stamp!==panelRevision || owner!==person?.id ||
        prefs.language!==record.language || revision!==journal.revision() || record.version!==planning.current()?.version)return
    if(!current) {
      preparation.cancel()
      use=false
      void journal.reload()
    }
  }
  const valid=()=>thread===room && owner===person?.id && mode==='learn' && !comparison && prefs.language===record?.language &&
    journal.revision()===revision && journal.dayKey()===day && record?.automatic &&
    planning.current()?.automatic && planning.current().version===record.version
  const binding={version:record?.version,valid}
  const prepared=preparation.take(use && !compare,(scene,usage,ideas)=>{
    if(!valid() || studio.current() || thread.direction(prefs.language))return
    if(usage)teaching.receipt({title:'课前准备',usage})
    coach.suggest(scene,ideas,binding)
  })
  paceMark(prepared?.scene?'warmEntry':'coldEntry')
  mode='learn'
  comparison=compare
  studyId=compare ? record?.study?.id : undefined
  practice.invalidate()
  journal.invalidate()
  studio.reset()
  goal=lastError=''
  thread=room
  if (firstReview) firstReviews.add(thread)
  allowText=true
  if(prepared?.usage)teaching.receipt({title:'课前准备',usage:prepared.usage})
  if(prepared?.scene)studio.stage(prepared.scene,false,prepared)
  if(prepared?.ideas)coach.suggest(null,prepared.ideas,binding)
  if (voiceMode) {
    if (message) {
      thread.write('user',message,prefs.language)
      const stopping=respectLimits()
      if (stopping) await stopping
      if (!first.isConnected || !$('sheet').open || journal.revision()!==revision) return
    }
    start()
  } else if (message) {
    $('draft').value=message
    beginWriting()
    send()
  } else beginWriting(true)
}
function renderBackdrop() {
  for (const shot of document.querySelectorAll('.shot')) shot.classList.toggle('on',prefs.scene===shot.id)
  $('studio').classList.toggle('quiet',!!prefs.still)
  $('tide').classList.toggle('on',prefs.scene==='tide')
  const motion=prefs.still?'still':'live'
  tide.show(!folio.open() && prefs.scene==='tide' && motion)
  coast.show(!folio.open() && prefs.scene==='coast' && motion)
}
function renderFrame() {
  const home=mode==='home' && !voice && !writing && !preview && !thread.entries.length
  $('studio').classList.toggle('arrival',home)
  const available=!home && !preview && !!(voice || thread.entries.length || writing)
  document.querySelector('nav').hidden=!available && !person
  for(const id of ['none','film','text']) {
    $(id).hidden=!available
    $(id).setAttribute('aria-pressed',String(subtitles===id))
  }
  $('studio').dataset.subtitles=available?subtitles:''
  $('studio').classList.toggle('transcript',available && subtitles==='text')
  const journey=document.querySelector('nav [data-act=plan]')
  journey.hidden=!person
  $('language').textContent = prefs.language
  renderBackdrop()
  $('studio').classList.toggle('writing',writing)
  $('composer').hidden = !writing
  const where=studio.current()
  const choosing=where && !voice && thread.startingRolePlay
  $('place').innerHTML = choosing ? ico('frame')+'换个情境' : !where ? ico('frame')+'情境' : ico('pin') + '<span><small>'+esc(where.place.toUpperCase())+'</small><strong>'+esc(where.title)+'</strong></span>'+ico('down',15)
  renderConnection()
}
function controls() {
  const active = voice?.phase === 'active'
  const closing = voice?.phase === 'closing'
  const label = !voice ? (thread.entries.length>thread.start && !thread.startingRolePlay ? '接着聊' : mode==='learn' ? '开始练习' : '开始对话')
    : active ? (voice.muted ? '恢复收音' : '静音') : closing ? '正在结束' : '取消连接'
  $('talkLabel').textContent = label
  $('talk').setAttribute('aria-label',label)
  $('talk').innerHTML = ico(!voice ? 'mic' : active ? (voice.muted ? 'mute' : 'mic') : 'stop')
  $('talk').classList.toggle('muted',!!voice?.muted)
  $('talk').disabled = !!pending || closing
  $('write').disabled = closing
  const canReturn=mode!=='home' && !voice && !thread.entries.length && !$('draft').value.trim()
  $('finish').hidden = !voice && !thread.entries.length && (!thread.receipts.length || mode==='home') && (!canReturn || preview)
  $('place').disabled = !!voice || !!pending
  $('finish').disabled = closing || !!pending
  $('finish').classList.toggle('hangup',!!voice)
  $('finish').innerHTML = voice ? ico('stop',16,true)+'结束' : canReturn ? ico('close',16)+'返回' : ico('flag',17)+'回顾'
  $('send').innerHTML = ico(pending ? 'stop' : 'send')
  $('send').setAttribute('aria-label',pending ? '停止等待' : '发送')
  $('draft').readOnly = !!pending && pending!==openingRequest
  activity()
}
function sound() {
  const live=voice?.phase==='active'
  const output=live && !voice.blocked ? voice.output || 0 : 0
  const input=live && !voice.muted ? voice.input || 0 : 0
  coast.respond(output)
  tide.respond(output,input,!!pending || !!voice?.busy || voice?.phase==='connecting')
  $('moment').classList.toggle('voiceMeter',live && !prefs.still)
  if(live) {
    const power=Math.sqrt($('speaker').textContent==='我'?input:output)
    $('moment').style.setProperty('--sound',String(Math.min(1.5,.47+power*1.8)))
    $('talk').style.setProperty('--input',Math.min(10,Math.sqrt(input)*14)+'px')
  } else {
    $('moment').style.removeProperty('--sound')
    $('talk').style.removeProperty('--input')
  }
}
function activity() {
  sound()
  $('talk').classList.toggle('speaking',!!voice?.user)
  $('moment').classList.toggle('playing',!!voice?.assistant || !$('sample').paused)
  $('resume').hidden = !voice?.blocked
  const states = {requesting:'等待麦克风授权',connecting:voice?.media?'正在接通声音 · 麦克风静音':'正在连接 Elena · 麦克风静音',closing:'正在结束'}
  let status = pending ? 'Elena 正在回复' : ''
  let clock=''
  if (voice) {
    status = states[voice.phase]
    if (voice.phase === 'active') {
      const seconds = Math.floor((performance.now()-voice.began)/1000)
      clock = [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':')
      status = voice.playingNote ? '播放中 · 麦克风静音' : voice.muted ? '已静音' : voice.user ? '正在收音' : voice.assistant ? 'Elena 在说话' : voice.busy ? '正在思考' : '麦克风已开'
    }
  }
  if ($('statusText').textContent !== status) $('statusText').textContent = status || ''
  if ($('elapsed').textContent!==clock) $('elapsed').textContent=clock
}
function transcript(items) {
  return items.map(item =>
    `<p class="past ${item.role === 'user' ? 'me' : ''}" dir="auto"><small>${item.role === 'user' ? '我' : 'Elena'}${item.voice ? ' · 转写' : ''}</small>${esc(item.text)}</p>`
  ).join('')
}

const pencil=$('spokenHint')
const writeHere=$('draft').placeholder
function availableHint() {
  if (folio.open() || pending || preview || mode!=='learn') return
  if (voice ? voice.phase==='active' && !voice.byEar : writing && thread.hasSpace) return thread.spokenHint
}
function renderSpokenHint() {
  const offer=availableHint()
  const continuing=writing && !voice && !pending && thread.hasSpace
  $('draft').placeholder=continuing ? '接着写…' : writeHere
  $('draft').setAttribute('aria-label',continuing?'接着写':'写给 Elena')
  pencil.hidden=!offer
  const text=offer ? offer.open ? offer.hint : '看提示' : ''
  if (text!==pencil.textContent) pencil.textContent=text
  pencil.classList.toggle('ink',!!offer?.open)
  if (!offer) {pencil.onclick=null;return}
  pencil.onclick=()=>{
    if (document.hidden || $('sheet').open || offer!==availableHint()) return
    if (offer.open) thread.dismissOffer()
    else {
      const hintOpened=thread.openSpokenHint(offer)
      if (hintOpened && voice) voice.session.inform({hintOpened},true)
    }
    renderSpokenHint()
  }
}
pencil.onkeydown=event=>{
  if (event.key==='Escape' && thread.spokenHint?.open) pencil.click()
}
let markedOffer
function markedLine(text,offer) {
  const line=$('line')
  const {anchor}=offer
  const at=text.indexOf(anchor)
  const mark=document.createElement('span')
  mark.setAttribute('role','button')
  mark.tabIndex=0
  mark.className='pencil'
  mark.textContent=anchor
  mark.title='看提示'
  mark.setAttribute('aria-label',anchor+'，提示')
  mark.setAttribute('aria-controls','marginNote')
  mark.setAttribute('aria-pressed','false')
  mark.onkeydown=event=>{
    if (event.key==='Enter' || event.key===' ' || event.key==='Escape' && mark.getAttribute('aria-pressed')==='true') {
      event.preventDefault()
      if (!event.repeat) mark.click()
    }
  }
  mark.onclick=()=>{
    if (offer!==thread.hintOffer || pending || voice) return
    const note=$('marginNote'), holder=$('content')
    const follow=holder.scrollTop+holder.clientHeight>=holder.scrollHeight-2
    const opening=mark.getAttribute('aria-pressed')==='false'
    if (opening) thread.revealHint()
    mark.setAttribute('aria-pressed',String(opening))
    mark.title=opening?'隐藏提示':'看提示'
    note.textContent=opening?offer.hint:''
    if (follow) holder.scrollTop=holder.scrollHeight
    else if (opening) note.scrollIntoView({block:'nearest'})
  }
  line.replaceChildren(text.slice(0,at),mark,text.slice(at+anchor.length))
}

function observeHint() {
  if (mode!=='learn' || pending || preview || comparison && !studyId || document.hidden || $('sheet').open || folio.open()) return
  const offer=availableHint() || markedOffer
  if (!offer || offer.open) return
  const el=offer===markedOffer ? $('line').querySelector('.pencil') : pencil
  if (!el || el.hidden) return
  for (const r of el.getClientRects()) {
    if (r.width && r.height && el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) {
      thread.offerVisible(offer)
      break
    }
  }
}
function observePrompt() {
  observeHint()
  if (voice?.phase!=='active' || !voice.withHistory || !voice.teaching) return
  const obscured=document.hidden || $('sheet').open || folio.showingEarlier()
  const text=$('line').hidden ? 'hidden' : obscured ? 'unknown' : 'available'
  thread.present({text,audio:voice.blocked?'blocked':undefined})
}
document.addEventListener('visibilitychange',observePrompt)
$('sheet').addEventListener('close',observePrompt)
$('content').addEventListener('scroll',observeHint,{passive:true})

const sentences=typeof Intl.Segmenter==='function' && new Intl.Segmenter(undefined,{granularity:'sentence'})
function currentSentence(words) {
  const text=words.trimEnd()
  return sentences && text ? sentences.segment(text).containing(text.length-1).segment.trim() : words
}
function renderContent(forceBottom=true) {
  const scene = artwork[audioScene()], items = entries(), latest = items.at(-1)
  const holder = $('content')
  const follow = forceBottom || holder.scrollHeight - holder.scrollTop - holder.clientHeight < 54
  const transcriptMode = subtitles==='text'
  const withoutSpeech=subtitles==='none'
  const invitation=(!latest || thread.startingRolePlay && !transcriptMode) && !voice && !preview
  const hide=!invitation && !preview && withoutSpeech
  const words=latest?.text||''
  const past=transcriptMode && !preview ? transcript(items.slice(0,-1)) : ''
  if (past !== renderedPast) {
    $('history').innerHTML = past
    renderedPast = past
  }
  $('speaker').textContent = !invitation && !preview && latest?.role === 'user' ? '我' : 'Elena'
  $('role').textContent = preview ? '英语原声 · 预录' : !invitation && latest?.role==='user' ?
    (latest.voice?'语音转写':prefs.language) : (studio.current() && (invitation?'情境练习':studio.current().title)) ||
    ({learn:prefs.language+' · 私人教师',free:'只聊天'}[mode] || 'AI 私人教师')
  $('moment').classList.toggle('welcome',invitation && !transcriptMode)
  $('moment').classList.toggle('compact',!preview && (words.length > 115 || prefs.language === '日语'))
  const line = $('line'), sub = $('translation')
  const hint=!invitation && !preview && !hide && !voice && !pending && mode==='learn' && thread.hintOffer
  if (markedOffer!==hint) {
    $('marginNote').textContent=''
    markedOffer=hint
    if (hint) markedLine(latest.text,hint)
  }
  line.hidden = !!hide
  sub.textContent = ''
  let tools = ''
  line.classList.remove('long-title')
  if (invitation && mode==='home') {
    tools=arrival()
  } else if (invitation && (mode==='learn' || studio.current())) {
    const exercise=studio.current()
    line.textContent=exercise?.title || (pending?'':'你好。')
    sub.textContent=introLine(exercise?.situation)
    if (lastError && writing && !pending) tools=button('retryOpening','请 Elena 重新开始','','play')
    if (exercise && !writing) tools=studio.pictureAction()
  } else if (preview) {
    line.textContent = scene.clip
    if (translated) sub.textContent = scene.meaning
    const paused = $('sample').paused
    tools = button('audio',paused?'播放':'暂停','',paused?'play':'pause') +
      button('translation',translated?'隐藏译文':'看译文','','translate') + button('back','返回','','close')
  } else if (invitation) {
    const words = Object.hasOwn(welcome,prefs.language) ? welcome[prefs.language] : ['今天想聊<em>什么？</em>',prefs.language]
    line.innerHTML = words[0]
    sub.textContent = goal || words[1]
    if (prefs.language === '英语' && scene.clip && !studio.current()) tools += button('listen','听原声','','headset')
    tools+=studio.pictureAction()
    tools += button('goal',goal?'修改目标':'定个目标','','edit')
    tools += practice.link(true) + button('journal',journal.label(),'','book')
  } else {
    if (!hint) line.textContent = subtitles==='film' && latest?.voice ? currentSentence(words) : words
    if (!voice && !pending && thread.offersListening) tools+=button('listenFirst','先听听','active','headset')
    if (!pending && offered() && (!voice || voice.phase==='active')) {
      const {partner,edition}=invite.task
      const label=edition?'和'+partner+'共看「'+desk.value().material.title+'」':'和'+partner+'聊聊'
      tools+=button('meetGuest',voice && !voice.muted?'语音 · '+label:label,'active',voice && !voice.muted?'mic':'lines')
    } else if (latest && !hide) tools += voice && subtitles==='film'
      ? '<button data-act="save" aria-label="摘入手记" title="摘入手记">'+ico('bookmark',17)+'</button>'
      : button('save','摘入手记','','bookmark')
    if (!voice && latest && !writing) tools += button('write','用文字回复','','keyboard')
    if (writing && latest && !pending) tools += button('finish','回顾','','flag')
  }
  if (comparison && mode==='learn' && !pending) tools+=button('stopComparison',voice?'停止比较并挂断':'停止比较','','close')
  if ($('utility').dataset.source !== tools) {
    $('utility').innerHTML = tools
    $('utility').dataset.source = tools
  }
  renderSpokenHint()
  folio.update(!preview && !withoutSpeech && (!!latest || mode==='home' && !pending && !voice),
    thread.entries.length>thread.start)
  observePrompt()
  if (follow) holder.scrollTop = holder.scrollHeight
}
let renderedPast = ''
function render() {
  renderFrame()
  renderContent()
  controls()
}
function setSubtitles(next,remember=false) {
  folio.close()
  if(remember) {
    prefs.subtitles=next
    save('preferences',prefs)
    if(voice && next!=='none' && voice.byEar) {
      voice.byEar=false
      desk.consider(true)
    }
  }
  subtitles = next
  render()
}
function stopPreview() {
  preview = false
  $('sample').pause()
  $('sample').currentTime = 0
}
async function sample() {
  const audio = $('sample')
  if (!preview) {
    audio.src = 'scenes/'+audioScene()+'.mp3'
    preview = true
    translated = false
  }
  if (!audio.paused) audio.pause()
  else try { await audio.play() } catch { notice('原声暂时无法播放。') }
  renderContent()
  activity()
}
for (const event of ['ended','pause','play']) $('sample').addEventListener(event,() => {
  if (preview) renderContent()
  activity()
})
function leaveComparison(keepLast=false) {
  comparison=false
  studyId=undefined
  thread.dismissOffer()
  thread.clearGuidance()
  stopTeaching()
  practice.invalidate()
  journal.invalidate()
  if (voice) {
    voice.next='leaving'
    voice.session.end()
  }
  thread.start=Math.max(thread.start,thread.entries.length-(keepLast?1:0))
  render()
}
async function stopComparison(keepLast=false) {
  const active=studyId
  leaveComparison(keepLast)
  if (!active) planning.cancelProposal()
  if (active && planning.current()?.study?.id===active) {
    const stopped=await planning.changeStudy('pause')
    if (!stopped) {
      await planning.sync()
      notice('本次已停止。请在「我的学习」核对比较状态。')
      return
    }
  }
  notice(active?'已暂停比较。可以继续普通课堂。':'已停止讨论练法。')
  render()
}
function respectLimits() {
  const limits=thread.limits()
  const wasComparing=comparison
  if (limits.noAssessment || limits.privateSession) {
    thread.clearGuidance()
    resetTeaching()
    studio.clearImage()
    planning.cancel()
    journal.invalidate()
    if (limits.privateSession && studio.source()==='personal') {
      studio.reset()
      thread.setRolePlay(false)
    }
  }
  if (wasComparing && limits.stopComparison && !limits.privateSession && !limits.noAssessment)
    return stopComparison(!voice)
  if (limits.noAssessment || limits.privateSession || limits.stopComparison) comparison=false
  if (voice?.phase==='active' && (limits.privateSession && voice.withHistory ||
      limits.noAssessment && voice.teaching || wasComparing && !comparison)) {
    voice.next='leaving'
    voice.session.end()
    notice('已停止语音。重新接通后会按刚才的要求继续。')
  }
}
function context(reflection=false,identify=false) {
  const custom=studio.current()
  const limits=thread.limits()
  const intent=limits.noAssessment?'free':mode==='home'?undefined:mode
  const memoryRevision=limits.privateSession?null:journal.revision()
  const allowed=intent==='learn' && comparison && !limits.stopComparison && memoryRevision!==null
  return {language:prefs.language,eagerness:prefs.eagerness,goal,intent,
    comparison:allowed,...allowed && studyId && {studyId},...limits.stopComparison && {stopComparison:true},
    scene:custom?'custom':'free',
    ...custom && {rolePlay:thread.rolePlay},
    situation:custom ? [custom.title,custom.place,custom.role,custom.situation].filter(Boolean).join(' · ') : undefined,
    memoryRevision,
    messages:thread.context({reflection,intent,memoryRevision,studyId:allowed?studyId:undefined,
      identify:identify && !!person && memoryRevision!==null && intent!=='free',language:prefs.language})}
}

const journal = createJournal({
  choices:Object.keys(welcome),
  prefix,changed:()=>planning.sync(),saved:()=>planning.afterLesson(true),
  api, ui:{sheet,close,button,esc,notice}, ready, busy:()=>!!(pending || voice),
  nas:()=>account.hosted?'server':!!account.nas,lesson:()=>context(true), language:()=>prefs.language, receipt:entry=>thread.receipts.push(entry),
  separate() {
    preparation.cancel()
    planning.cancel()
    studio.stop()
    resetTeaching()
    studio.clearImage()
    if (studio.source()!=='own') studio.reset()
    practice.invalidate()
    delete $('studio').dataset.plan
    pending?.abort()
    if (voice) {
      voice.next = 'leaving'
      voice.session.end()
      notice('记忆设置已变化。请重新接通，让 Elena 使用最新资料。')
    }
    thread.separate({keepLimits:true})
    if (studio.current()) thread.setRolePlay(true)
  },
  rerender:()=>{renderFrame();renderContent(false)}
})

const practice = createTransfer({
  caption:()=>prefs.subtitles||'film',
  api,ui:{sheet,close,button,esc,notice},ready,busy:()=>!!(pending || voice),
  context:()=>context(true),receipt:entry=>thread.receipts.push(entry),
  progress:()=>planning.current(),saveStudy:extra=>planning.changeStudy('save',extra),
  save:(item,revision)=>journal.saveObservation(item,revision)
})

function offered() {
  return invite && invite.thread===thread && invite.language===prefs.language &&
    invite.revision===journal.revision() && invite.role===thread.rolePlay &&
    invite.start===thread.start && !comparison && mode==='learn' && !thread.limits().noAssessment &&
    !thread.limits().privateSession && (!invite.task.edition || !!publicPage(desk.value(),invite.task.edition))
}
function offerPartner(args) {
  const task=invitation(args)
  if(!task || comparison || mode!=='learn' || thread.limits().noAssessment || thread.limits().privateSession ||
      task.edition && !publicPage(desk.value(),task.edition))return false
  invite={task,thread,language:prefs.language,revision:journal.revision(),role:thread.rolePlay,start:thread.start}
  renderContent(false)
  return true
}
function meetGuest(handoff) {
  if(!offered() || pending)return
  if(voice) {
    if(voice.phase!=='active')return
    voice.next=voice.muted?'partnerText':'partner'
    voice.session.end()
    return
  }
  const {task}=invite
  invite=null
  renderContent(false)
  stopTeaching()
  practice.meet(task,{handoff:handoff===true,
    share:task.edition && ((mount,onPoint)=>desk.share(task.edition,mount,onPoint))})
}

const teaching = {api,ready,busy:()=>!!(pending || voice),lesson:()=>context(true),
  receipt:entry=>thread.receipts.push(entry),ui:{sheet,button,esc,close,notice,settings,
    resetScene:()=>{comparison=false;studyId=undefined;studio.reset();thread.separate({keepLimits:true});practice.invalidate();journal.invalidate();pending?.abort();voice?.session.end();render()},rerender:()=>renderContent(false)}}
function canOfferClip() {
  const limits=thread.limits()
  return mode==='learn' && !comparison && !voice?.byEar && prefs.materials!==false &&
    !limits.noAssessment && !limits.privateSession
}
const recording=$('recording')
const listening=createListening({
  make:(clip,signal)=>api('clip',{intent:'learn',clip},signal),
  guard:value=>{
    if(!voice)return
    voice.playingNote=value
    voice.session.guard(value)
    activity()
  },
  report:note=>{
    if(voice?.teaching && voice.phase==='active' && canOfferClip())voice.session.inform({recording:note})
  },
  render:state=>{
    recording.hidden=!state
    if(!state) {recording.replaceChildren();return}
    const {playing,speaker,pending,failed,played}=state
    recording.disabled=pending
    recording.classList.toggle('audible',playing)
    const action=pending?'准备中':failed?'重试':playing?'暂停':played?'重听':'播放'
    recording.setAttribute('aria-label',action+' · '+speaker)
    recording.innerHTML=ico(playing?'pause':'play',15,true)+'<bdi>'+esc(speaker)+'</bdi>'+
      (failed || pending?'<small>'+action+'</small>':'<span aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>')
  }
})
recording.onclick=()=>{
  if(canOfferClip()) {
    stopPreview()
    void listening.toggle()
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)listening.pause()})
const assistance={api,current:()=>context(),receipt:teaching.receipt,
  recentSpeakers:()=>thread.entries.slice(thread.start).filter(m=>m.role==='user').slice(-2),
  focus:()=>thread.direction(prefs.language)}
const coach=createCoach({...assistance,
  speaking:()=>voice?.assistant || voice?.user,
  allowed:()=>ready() && mode==='learn' && journal.revision()!==null && !thread.limits().noAssessment &&
    !thread.limits().privateSession && !comparison && !voice?.byEar && voice?.phase!=='closing',
  update:info=>informTeacher(voice,info.ideas)
})
async function informTeacher(call,ideas) {
  if(!call?.teaching || call.byEar || call.phase!=='active' || call.ideas===ideas)return
  call.ideas=ideas
  const version=coach.facts().preparationVersion
  if(version!==undefined) {
    const current=await preparation.confirm({language:prefs.language,version,memoryRevision:journal.revision()})
    if(!current || call!==voice || call.phase!=='active' || call.ideas!==ideas ||
      coach.ideas()!==ideas || thread.entries.slice(thread.start).some(m=>m.role==='user'))return
  }
  call.session.inform({ideas})
}
function stopTeaching(){coach.stop();desk.stop()}
function resetTeaching(){coach.reset();desk.reset()}
const desk=createDesk({...assistance,listening,art:()=>studio,
  allowed:()=>ready() && mode==='learn' && prefs.materials!==false && !thread.limits().noAssessment &&
    !thread.limits().privateSession && !comparison && !voice?.byEar && voice?.phase!=='closing',
  update:info=>{
    thread.expose(desk.value().material)
    if(invite?.task.edition && !offered()) {invite=null;renderContent(false)}
    if(voice?.teaching && voice.phase==='active') voice.session.inform(info)
  }
})
function classroomFacts(){
  if(mode!=='learn' || thread.limits().noAssessment) return {}
  const canGuide=(!comparison || !!studyId) && journal.revision()!==null && !thread.limits().privateSession
  return {elapsedSeconds:desk.elapsed(),canInvitePartner:canGuide && !comparison,...canGuide &&
    {canGuide,lessonDirection:thread.direction(prefs.language),...coach.facts(),
      ...studio.version()!==undefined && {preparationVersion:studio.version()}},
    ...canOfferClip() && {canOfferClip:true,...listening.facts()},
    ...prefs.materials!==false && {desk:desk.value(),canRevise:!comparison && !thread.limits().privateSession}}
}
const studio = createScenes({...teaching,prefs,resetDesk:resetTeaching,apply(prepared){
  preparation.cancel()
  if (mode==='home') mode='learn'
  thread.setRolePlay(!!studio.current())
  practice.invalidate()
  journal.invalidate()
  stopPreview()
  close()
  if (!studio.current()) return render()
  writing=false
  setSubtitles('film')
  if(!desk.prime(prepared))desk.consider(true)
}})
const planning = createPlanning({...teaching,lesson:()=>context(true,true),firstReview:()=>firstReviews.has(thread),
  person,stage:studio.stage,reload:journal.reload,begin:beginClass,
  refreshHome() {
    $('studio').dataset.plan='loaded'
    const study=planning.current()?.study
    if (comparison && (studyId ? study?.id!==studyId || study.status!=='active' : study?.status==='active'))
      return leaveComparison()
    if (mode==='home') {render();prepareHome()}
  }
})
function startSuspended() {
  return $('privateLesson')?.checked || $('comparison')?.checked || !$('reviewClass')?.checked
}
function preparationScope() {
  if(mode!=='home' || !person || !ready() || goal || thread.limits().privateSession ||
     thread.limits().noAssessment || thread.entries.length || studio.current())return
  const record=planning.current()
  if(!record?.automatic || !record.plan || record.review?.state==='working')return
  const {language,version}=record,memoryRevision=journal.revision(),materials=prefs.materials!==false
  if(!Number.isSafeInteger(memoryRevision))return
  return {owner:person.id,language,version,memoryRevision,focus:record.plan.focus,materials,
    key:JSON.stringify([person.id,language,version,memoryRevision,materials,journal.dayKey()])}
}
const preparation=createPreparation({api,scope:preparationScope,storage:()=>sessionStorage,
  refresh:()=>renderContent(false)})
function prepareHome() {
  if(!document.hidden && mode==='home')void preparation.prepare()
}
document.addEventListener('visibilitychange',prepareHome)

function settings() {
  if (preview) $('sample').pause()
  const select=(id,label,values,value)=>'<label class="preference" for="'+id+'">'+label+'<select id="'+id+'">'+
    Object.entries(values).map(([k,v])=>'<option value="'+k+'" '+(value===k?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>'
  const toggle=(id,label,checked)=>'<label class="preference private-option">'+label+'<input role="switch" id="'+id+'" type="checkbox" '+(checked?'checked':'')+'></label>'
  const connect=!ready() && account.mac && account.key==='missing' ? button('configure','填写 API Key','primary') : ''
  sheet('设置',connect+'<div class="preferences-list">'+
    (person?voicePicker.row():'')+
    select('pace','接话节奏',{low:'多等一会儿',medium:'自然接话',high:'尽早接话'},prefs.eagerness)+
    select('artwork','背景',Object.fromEntries(Object.entries(artwork).map(([k,item])=>[k,item.title])),prefs.scene)+
    toggle('materials','随堂材料',prefs.materials!==false)+toggle('autoArt','自动配图',prefs.autoArt!==false)+
    toggle('still','暂停背景动效',prefs.still)+'</div>'+
    (person?button('notes','私人手记','row','book')+button('journal','教师记忆','row','spark'):'')+
    button('connectionSettings',ready()?'OpenAI 连接与隐私':'检查连接','row','tune')+
    '<p id="local" role="status"></p>','settings')
}
function connectionSettings() {
  const status = {
    keychain:'已存入 Mac 钥匙串', env:account.hosted?'已连接':'使用环境变量', missing:'请先填写 API Key',
    unavailable:'钥匙串不可用', offline:account.message,checking:'正在连接…'
  }[account.key]
  const editable = account.mac && account.key !== 'env' && !voice && !pending
  const configure = editable ? button('configure',ready()?'更换密钥':'在 Mac 上填写 API Key','primary')+
    (account.key === 'keychain' ? button('remove','移除密钥') : '') : ''
  sheet('OpenAI 连接','<p>'+esc(status)+'</p>'+configure+
    '<p class="sub">'+esc(account.models.live || '')+'　'+esc(account.models.teacher || '')+'</p>'+
    (ready()?button('check','检查模型'):'')+button('refresh','刷新')+
    '<p id="local" role="status"></p><p class="sub">OpenAI 会收到语音、近期对话和你允许使用的资料。Avela 不保存录音。手记只存在当前浏览器。</p>'+
    (ready()?button('settings','返回设置','row'):'')
    ,'connection')
}
async function changeKey(action) {
  if (voice || pending || !account.mac || account.key === 'env') return
  const current = $('local')
  current.textContent = '请在 Mac 钥匙串中确认。'
  for (const el of $('inside').querySelectorAll('button')) el.disabled = true
  try {
    const data = await api(action)
    account.key = data.key
    renderConnection()
    if (current.isConnected) {
      if(ready()) settings()
      else connectionSettings()
      $('local').textContent = data.changed ? '已更新。' : '未作更改。'
    }
  } catch (error) {
    if (current.isConnected) { connectionSettings(); $('local').textContent = reason(error) }
  }
}
function chooseGoal() {
  sheet('今天想练什么？',
    '<textarea id="goal" aria-label="今天的目标" maxlength="1200" placeholder="比如，怎么自然地追问一句？">'+esc(goal)+'</textarea>'+
    (voice?'<p class="sub">下次通话生效。</p>':'')+
    button('setGoal','完成','primary'))
}
function languages() {
  sheet('想练哪门语言？',Object.keys(welcome).map(lang=>button('setLanguage',lang,'row',lang === prefs.language?'check':'',lang)).join('')+
    '<input id="other" maxlength="40" aria-label="其他语言" placeholder="其他语言，如意大利语">'+
    button('setLanguage','使用这门语言','primary'))
}
function openNotes() {
  sheet('私人手记',button('journal','教师记忆','row','book')+
    '<textarea id="memo" maxlength="6000" placeholder="记下没说出口的话…" aria-label="写手记"></textarea>'+
    button('saveMemo','保存手记','primary')+'<div class="notes">'+
    notes.map((note,i) => `<div class="block"><h3>${esc(note.language)} · ${esc(note.date)}</h3><p class="note" dir="auto">${esc(note.text)}</p><div class="lineActions">${button('erase','删除','','trash',i)}</div></div>`).join('')+'</div>')
}
function addNote(text) {
  if (!text?.trim()) return false
  const next = [{text,language:prefs.language,id:crypto.randomUUID(),createdAt:Date.now(),
    date:new Date().toLocaleDateString('zh-CN')},...notes]
  if (!save('notes',next)) return false
  notes = next
  folio.refresh()
  return true
}
window.addEventListener('storage',event=>{
  if(event.key!==prefix+'notes' && event.key!==null)return
  const latest=read('notes',[])
  notes=Array.isArray(latest)?latest:[]
  folio.refresh()
})
function noteError() {
  let error = $('noteError')
  if (!error) {
    error = document.createElement('p')
    error.className = 'alert'
    error.id = 'noteError'
    $('memo').after(error)
  }
  error.textContent = '无法保存更改，请检查浏览器存储。'
}
function recap() {
  const history = thread.entries
  const receipts = thread.receipts.map(({title,usage}) => {
    const quantity = usage?.images ? usage.images+' 张' : Number.isFinite(usage?.seconds) ? usage.seconds+' 秒' :
      Number.isSafeInteger(usage?.total_tokens) ? usage.total_tokens+' tokens' : '未返回用量'
    return '<div class="row">'+esc(title)+'<span>'+quantity+'</span></div>'
  }).join('')
  const input=context(true)
  const graded=person && input.intent!=='free' && input.memoryRevision!==null
  const panel=practice.link()+journal.reviewLink()
  sheet('课堂回顾',
    (graded?'<div id="courseStatus">'+planning.summary()+'</div>':'')+
    (!history.length && !graded?'<p>还没有对话。</p>':'')+
    (lastError ? '<p class="alert">'+esc(lastError)+'</p>' : '')+
    (history.length || receipts ? button('reset',person?'回到今日课堂':'结束并清空对话','primary') : button('close','返回','primary'))+
    (panel?'<div id="followup">'+panel+'</div>':'')+
    '<div class="recap-links">'+(history.length?button('readTranscript','本次对话','','lines'):'')+
    (graded?journal.timeLink():'')+(receipts?button('readUsage','本次用量'):'')+'</div>','recap')
  const back=button('recap','返回回顾','row')
  const openUsage=$('inside').querySelector('[data-act=readUsage]')
  const openTranscript=$('inside').querySelector('[data-act=readTranscript]')
  if(openUsage)openUsage.onclick=()=>sheet('本次用量','<div id="receipts">'+receipts+'</div>'+back,'usage')
  if(openTranscript)openTranscript.onclick=()=>sheet('本次对话','<div id="transcript" class="notes">'+transcript(history)+'</div>'+back,'transcript')
  journal.onRecap()
}
function handleVoice(call,event) {
  if (voice !== call) return
  if (event.type === 'usage') {
    thread.receipts.push({title:'后台分析',usage:{total_tokens:event.tokens}})
    return
  }
  if (event.type === 'fragment') {
    if (event.role==='user' && event.delta.trim()) invite=null
    const note=event.role==='user' && /[\p{L}\p{N}]/u.test(event.delta) &&
      !(event.start_ms<thread.fragments?.at(-1)?.start) ? listening.take() : undefined
    const update=thread.fragment(event,note)
    if (event.role==='user') respectLimits()
    // Deliver skipped and interrupted playback with the actual response only.
    if(note && ['partial','unplayed'].includes(note.state) && call.phase==='active' && canOfferClip())
      call.session.inform({recording:note})
    if (update && call.phase==='active' && call.teaching && call.withHistory) call.session.observe(update)
    if (call.phase==='active') {coach.consider();desk.consider()}
    journal.invalidate(event.role === 'user')
    renderContent(false)
    return
  }
  if (event.type === 'notice') { notice(event.message); return }
  if (event.type === 'end') {
    clearInterval(tick)
    stopTeaching()
    voice = null
    if (call.began) thread.dismissOffer()
    thread.finishAudio(event.confirmed && !event.message)
    if (!call.began && !call.next) call.restore?.()
    if (call.began || call.media || event.confirmed) thread.receipts.push({
      title:event.confirmed ? '语音 · 服务端已结束' : '语音 · 未收到结束回执', usage:event.usage
    })
    lastError = event.message || ''
    if (call.next === 'write') beginWriting()
    else render()
    if (!call.began && !call.next && writing && !$('sheet').open) $('draft').focus({preventScroll:true})
    if (call.next==='review') planning.afterLesson()
    if (call.next==='partner' || call.next==='partnerText') {
      if(offered())meetGuest(call.next==='partner' && !!event.confirmed && !event.message)
      else notice('邀请已过期。')
    }
    else if (call.next === 'review') recap()
    else if (lastError) notice(lastError)
    return
  }
  if (event.type === 'state') {
    call.phase = event.value
    if(call.phase==='closing')stopTeaching()
    if (event.value === 'active') {
      thread.dismissOffer()
      call.restore=null
      call.began = performance.now()
      desk.begin()
      if(call.teaching) {
        if(call.desk!==JSON.stringify(desk.value())) desk.notify()
        const ideas=coach.ideas()
        if(ideas?.length)void informTeacher(call,ideas)
        coach.consider(true)
        if(!studio.current()) desk.consider(true)
      }
      let lastClock=desk.elapsed()
      tick = setInterval(()=>{
        activity()
        const seconds=desk.elapsed()
        if(call.teaching && seconds-lastClock>=60) {
          call.session.inform({elapsedSeconds:seconds})
          lastClock=seconds
        }
      },1000)
    }
    controls()
    renderContent()
  } else {
    if (event.type === 'media') call.media = true
    if (event.type === 'speaking') call[event.role]=event.active
    if (event.type === 'busy') call.busy = event.value
    if (event.type === 'blocked') {
      call.blocked = event.value
      observePrompt()
    }
    activity()
  }
}
function start(invitation) {
  if (voice || pending || !ready()) return
  const byEar=invitation==='listen'
  const choice=byEar?'none':(['none','film','text'].includes(prefs.subtitles)?prefs.subtitles:'film')
  const listenFirst=choice==='none'
  const previous={thread,subtitles,writing}
  close()
  stopPreview()
  folio.close()
  writing = false
  subtitles=choice
  lastError = ''
  const canOffer=!byEar && canOfferClip()
  listening.handoff(canOffer)
  const params = {...context(),...classroomFacts(),canOfferClip:canOffer}
  invite=null
  if (byEar) {delete params.canGuide;delete params.lessonDirection;delete params.canRevise;delete params.ideas}
  practice.invalidate()
  journal.invalidate()
  thread.beginAudio(params.language)
  const call = {byEar,ideas:params.ideas,desk:JSON.stringify(desk.value()),phase:'requesting', muted:false,withHistory:params.memoryRevision!==null,teaching:params.intent==='learn'}
  const dialed=performance.now()
  call.restore=()=>{
    if (thread!==previous.thread) return
    subtitles=previous.subtitles
    writing=previous.writing
  }
  const version=planning.current()?.version
  function allowed() {
    const now=context()
    return voice===call && call.phase==='active' && params.intent==='learn' && now.intent==='learn' &&
      now.memoryRevision!==null && now.memoryRevision===params.memoryRevision && now.language===params.language &&
      version!==undefined && planning.current()?.version===version
  }
  call.session = createVoice({audio:$('audio'),
    offerPartner:args=>voice===call && call.phase==='active' && params.canInvitePartner && offerPartner(args),
    reviseSheet:args=>voice===call && call.phase==='active' && params.canRevise && desk.reviseSheet(args),
    guideLesson:change=>{
      if (!params.canGuide || !allowed()) return
      const previous=thread.direction(params.language)
      const result=thread.guideLive(change,!call.byEar && !document.hidden && !$('sheet').open && !folio.open())
      if (result) {
        const lessonDirection=thread.direction(params.language)
        if (lessonDirection!==(previous||'')) {
          coach.stop()
          call.session.inform({lessonDirection,ideas:[]},true)
          coach.consider()
          desk.consider()
        }
        renderContent(false)
      }
      return result
    },
    offerRecording:note=>voice===call && call.phase==='active' && canOfferClip() && listening.offer(note,true),
    onLevels(output,input) {
      if (voice!==call) return
      if(output>0 && !call.heard) {call.heard=true;paceMark('firstAudio',dialed)}
      call.output=output
      call.input=input
      if (output>0 && call.teaching && call.withHistory) thread.present({audio:'signal'})
      sound()
    },
    exchange:async(sdp,signal) => {
      const voiceId=await voicePicker.selected()
      return api('live',{...params,sdp,voiceId,...listenFirst && {listenFirst}},signal)
    },
    async lookup(query,signal) {
      if (!allowed()) return
      const {language,intent,memoryRevision}=params
      const result=await api('lesson/recall',{language,intent,memoryRevision,version,query},signal)
      if (allowed() && !signal.aborted) return result
    },
    onEvent:e => handleVoice(call,e)})
  voice = call
  if(call.teaching && !byEar)desk.consider(true)
  render()
  call.session.start()
}
function talk(byEar=false) {
  if (voice) {
    if (voice.phase !== 'active') return voice.session.end()
    voice.muted = !voice.muted
    voice.input=0
    voice.session.mute(voice.muted)
    controls()
    return
  }
  if (pending) return
  stopPreview()
  renderContent()
  if (!ready()) return settings()
  const summary = [prefs.language,goal].filter(Boolean).join(' · ')
  sheet(studio.current()?.title || '语音对话','<p class="note">'+esc(introLine(studio.current()?.situation || summary))+'</p>'+
    journal.option()+
    button('start',byEar?'接通，先听听':'接通语音','primary','mic',byEar?'listen':''),'connect')
}
function beginWriting(opening=false) {
  close()
  stopPreview()
  writing = true
  setSubtitles(subtitles==='none' && thread.entries.length ? 'none':'text')
  if (opening) return send(true)
  $('draft').focus()
}
function toggleWriting() {
  if (voice) return sheet('改用文字？','<p>先结束当前语音，保留转写，接着用文字聊。</p>'+
    button('handoff','结束语音并打字','primary')+button('close','继续通话'))
  if (writing) {
    writing = false
    render()
  } else openKeyboard()
}
function openKeyboard() {
  if (thread.startingRolePlay && mode==='learn' && !thread.limits().noAssessment && !$('draft').value.trim()) {
    if (!ready()) return settings()
    return sheet(studio.current()?.title || '情境练习',
      '<p>'+esc(studio.current()?.situation || '')+'</p>'+journal.option()+button('startText','请 Elena 开始','primary','keyboard'),'connect')
  }
  beginWriting()
}
async function send(opening=false) {
  if (pending) return pending.abort()
  if (voice || !writing) return
  const text = $('draft').value.trim()
  if (!opening && !text) return $('draft').focus()
  if (!ready()) return settings()
  if (!allowText) return sheet('发送给 Elena',journal.option()+button('consent','发送','primary'),'connect')
  stopPreview()
  practice.invalidate()
  journal.invalidate()
  const language = prefs.language
  const request = new AbortController()
  pending = request
  if (opening) openingRequest=request
  lastError = ''
  if (!opening) {
    invite=null
    thread.write('user',text,language)
    if (comparison && studyId && draftStart?.thread===thread && draftStart.study===studyId && !document.hidden)
      thread.drafted(Math.round(performance.now()-draftStart.at))
    draftStart=undefined
    thread.heard(listening.take())
    const stopping=respectLimits()
    if (stopping) await stopping
    if (request.signal.aborted) {
      if (pending===request) {pending=null;render()}
      return
    }
    $('draft').value = ''
  }
  render()
  try {
    const canInviteListening=!!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia)
    desk.begin()
    if(!opening || !studio.current()) desk.consider(true)
    const sent=performance.now()
    const result = await api('chat',{...context(),...classroomFacts(),opening,canInviteListening,canOfferHint:true,
      canLeaveSpace:!opening},request.signal)
    if (request.signal.aborted) throw new Error('Cancelled')
    journal.invalidate(true)
    if(result.guidance)coach.stop()
    thread.reply(result,language)
    if(result.edit)desk.reviseSheet(result.edit)
    if(result.text)paceMark('textReply',sent)
    if(result.guest)offerPartner(result.guest)
    if(result.clip && canOfferClip())listening.offer(result.clip)
    coach.consider(true)
    desk.consider()
    if (result.usage) thread.receipts.push({title:'文字 · 模型用量',usage:result.usage})
  } catch (err) {
    if(pending===request) stopTeaching()
    if (!opening) {
      thread.restoreDraft()
      $('draft').value = text
    }
    if (pending!==request) return
    lastError = request.signal.aborted ? '已停止等待。' : reason(err)
    notice(lastError)
  } finally {
    if (pending!==request) return
    pending = openingRequest = null
    render()
    if (writing && !$('sheet').open) $('draft').focus()
  }
}

const actions = {
  ...identityMenu({ui:{sheet,button,esc,close},api,person,unfinished:()=>!!(busyClass() || $('draft').value.trim()),stop(){
    planning.cancel()
    studio.reset()
    pending?.abort()
    if (voice) voice.next='leaving'
    voice?.session.dispose()
    stopPreview()
    practice.invalidate()
    journal.invalidate()
  }}),
  ...journal.actions,
  ...practice.actions,
  ...planning.actions,...studio.actions,
  borrowMethod() {
    if (currentPanel==='journey' && $('sheet').open) journal.borrowMethod(planning.current())
  },
  async check() {
    const target=$('local')
    const trigger=document.querySelector('[data-act=check]')
    trigger.disabled=true
    target.textContent='正在检查模型访问…'
    try {
      const {live,teacher}=await api('check')
      target.textContent='Live · '+live+'　教师 · '+teacher
    } catch (err) {target.textContent=reason(err)} finally {trigger.disabled=false}
  },
  connectionSettings,recap,meetGuest,
  free:goFree,
  resumeVoice:()=>resumeClass(true),resumeText:()=>resumeClass(false),
  stopComparison:()=>stopComparison(),
  retryOpening:()=>send(true),meetVoice:()=>enterClass(true),meetText:()=>enterClass(false),
  ...voicePicker.actions,
  close, settings, talk:()=>talk(), start, write:toggleWriting, goal:chooseGoal,
  language:languages, notes:openNotes,
  film:()=>setSubtitles('film',true),
  text:()=>setSubtitles('text',true),
  startText() {allowText=true;beginWriting(true)},
  listenFirst() {if (thread.offersListening && !busyClass()) talk(true)},
  listen:sample, audio:sample, configure:() => changeKey('configure'), remove:() => changeKey('remove'),
  back() { stopPreview(); render() },
  translation() { translated = !translated; renderContent() },
  captions:()=>setSubtitles('none',true),
  resume() { voice?.session.resume() },
  consent() { allowText = true; close(); send() },
  handoff() {
    close()
    if (!voice) return beginWriting()
    voice.next = 'write'
    voice.session.end()
  },
  setGoal() {
    practice.invalidate()
    journal.invalidate()
    goal = $('goal').value.trim()
    close()
    stopPreview()
    render()
  },
  setLanguage(lang) {
    if (person && busyClass()) {close();return notice('结束对话后可切换语言。')}
    folio.close()
    const value = lang || $('other').value.trim()
    if (!value) return $('other').focus()
    practice.invalidate()
    journal.invalidate()
    stopPreview()
    if (value!==prefs.language) {
      comparison=false
      delete $('studio').dataset.plan
      if (person && !busyClass()) mode=thread.entries.length?'free':'home'
      planning.cancel()
      studio.reset()
      goal=''
      if (!busyClass()) thread.separate({keepLimits:true})
    }
    prefs.language = value
    planning.sync()
    save('preferences',prefs)
    close()
    render()
  },
  async refresh() {
    await refresh()
    if (currentPanel === 'connection' && $('sheet').open) connectionSettings()
  },
  save() {
    notice(addNote($('line').textContent) ? '已摘入手记' : '未能保存，请检查浏览器存储。')
  },
  saveMemo() {
    const value = $('memo').value
    if (!value.trim()) return $('memo').focus()
    if (addNote(value)) openNotes()
    else noteError()
  },
  erase(index) {
    const next = notes.filter((_,i) => i !== Number(index))
    if (save('notes',next)) { notes = next; folio.refresh(); openNotes() }
    else noteError()
  },
  finish() {
    if (pending) return
    stopPreview()
    renderContent()
    if (!voice && !thread.entries.length && !$('draft').value.trim()) {
      mode='home'
      return actions.reset()
    }
    if (!voice) {stopTeaching();planning.afterLesson();return recap()}
    voice.next = 'review'
    voice.session.end()
  },
  reset() {
    if (voice || pending) return
    close()
    thread = new Thread()
    if (person || mode==='learn') {mode='home';planning.sync()}
    comparison=false
    studio.reset()
    practice.invalidate()
    journal.reset()
    goal = lastError = $('draft').value = ''
    writing = allowText = false
    setSubtitles('film')
  }
}

document.addEventListener('click',event => {
  const control = event.target.closest('button[data-act]')
  if (!control || control.disabled) return
  $('toast').classList.remove('show')
  if(!person && ['scene','free','talk','write','journal','notes','plan'].includes(control.dataset.act)) return actions.learners()
  actions[control.dataset.act]?.(control.dataset.value)
})
$('sheet').addEventListener('change',event => {
  if (event.target.id==='privateLesson' && $('comparison')) {
    $('comparison').disabled=event.target.checked
    if (event.target.checked) $('comparison').checked=false
  }
  if (event.target.id==='privateLesson' && $('reviewClass')) {
    $('reviewClass').disabled=event.target.checked
    $('reviewClass').closest('label').hidden=event.target.checked
  }
  if (event.target.id==='artwork') {
    folio.close()
    stopPreview()
    prefs.scene=event.target.value
    prefs.portrait=prefs.scene==='harbour'
    save('preferences',prefs)
    render()
  }
  if(['autoArt','materials'].includes(event.target.id)){
    const id=event.target.id
    prefs[id]=event.target.checked
    save('preferences',prefs)
    if(id==='autoArt' && !prefs.autoArt) studio.clearImage()
    if(id==='materials') {
      if(mode==='home')preparation.cancel()
      if(prefs.materials) desk.consider(true)
      else {desk.reset(true);desk.notify()}
    }
  }
  if (event.target.id==='still') {
    prefs.still=event.target.checked
    save('preferences',prefs)
    renderBackdrop()
    sound()
  }
  if (event.target.id === 'pace') {
    prefs.eagerness = event.target.value
    save('preferences',prefs)
  }
})
$('composer').addEventListener('submit',e => { e.preventDefault(); send() })
// Only time an uninterrupted draft inside a comparison the learner joined.
// Clearing or leaving the editor drops the measurement. No keystrokes are kept.
let draftStart
const interruptDraft=()=>{draftStart=$('draft').value ? null : undefined}
document.addEventListener('visibilitychange',interruptDraft)
window.addEventListener('blur',interruptDraft)
$('draft').addEventListener('input',event=>{
  if (!$('draft').value) draftStart=undefined
  else if (document.hidden || !comparison || !studyId || event.inputType==='insertFromPaste') draftStart=null
  else if (draftStart===undefined) draftStart={at:performance.now(),thread,study:studyId}
  if (openingRequest && $('draft').value.trim()) {
    openingRequest.abort()
    openingRequest=pending=null
    render()
  }
})
$('draft').addEventListener('keydown',event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!pending && !event.repeat) send()
  }
})
window.addEventListener('pagehide',() => {
  folio.close()
  if (voice && voice.next!=='review') voice.next='leaving'
  voice?.session.dispose()
  preparation.cancel()
  planning.detach()
  studio.reset()
  practice.invalidate()
  journal.invalidate()
  pending?.abort()
  stopPreview()
})
render()
const opened=Promise.all([refresh(),person && journal.reload()])
opened.then(()=>{
  if (restored?.openMeeting && !panelRevision && mode==='home') return beginClass()
  prepareHome()
},()=>{})

// iOS may move the visual viewport without resizing the layout viewport.
if(window.visualViewport) {
  const viewport=window.visualViewport
  const root=document.documentElement.style
  let frame
  function fitKeyboard(){
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>{
      const editing=viewport.width<=980 && viewport.scale===1 &&
        document.activeElement?.matches('textarea,input') && innerHeight-viewport.height>96
      document.body.classList.toggle('keyboard',!!editing)
      if(editing){
        root.setProperty('--visible',viewport.height+'px')
        root.setProperty('--offset',viewport.offsetTop+'px')
      } else {
        root.removeProperty('--visible')
        root.removeProperty('--offset')
      }
    })
  }
  viewport.addEventListener('resize',fitKeyboard)
  viewport.addEventListener('scroll',fitKeyboard)
  document.addEventListener('focusin',fitKeyboard)
  document.addEventListener('focusout',fitKeyboard)
}
if(window.ResizeObserver){
  new ResizeObserver(([{target}])=>{
    const item=target.querySelector('button[aria-pressed=true]')
    if(!item || !target.clientHeight) return
    const r=item.getBoundingClientRect(), box=target.getBoundingClientRect()
    if(r.top<box.top || r.bottom>box.bottom)
      target.scrollTop+=r.top-box.top-Math.max(0,(box.height-r.height)/2)
  }).observe($('paper'))
  const holder=$('content')
  let follow=true
  holder.addEventListener('scroll',()=>{
    follow=holder.scrollHeight-holder.clientHeight-holder.scrollTop<36
  },{passive:true})
  new ResizeObserver(()=>{
    if(innerWidth<=980 && (follow || document.activeElement===$('draft')))
      holder.scrollTop=holder.scrollHeight
  }).observe(holder)
}
