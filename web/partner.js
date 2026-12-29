import {createVoice} from './voice.js'
import {Thread} from './thread.js'
import {sharedGuest} from './guest.js'
import {ico} from './icons.js'

const $=id=>document.getElementById(id)
const icon=(act,name,label)=>'<button data-act="'+act+'" aria-label="'+label+'" title="'+label+'">'+ico(name)+'</button>'

// The speaker has its own thread, media lifecycle and abort signal. Nothing
// from the teacher's conversation is appended to its data channel.
export function createPartner({api,ui,receipt,caption,voiceFactory=createVoice}) {
  const {sheet,esc,button,close}=ui
  const dialog=$('sheet')
  let active
  const current=room=>room && room===active && dialog.open && dialog.dataset.panel==='partner'
  const turns=(room,review=false)=>room.thread.entries.filter(e=>e.text.trim()).map(entry=>
    ({role:entry.role,text:entry.text,...entry.voice && {voice:true},
      ...review && room.thread.listeningContext(entry)}))
  function timing(room) {
    if(!room?.study)return
    const now=performance.now()
    if(room.since!==undefined)room.elapsed+=Math.round(now-room.since)
    room.since=current(room) && !document.hidden && !room.request &&
      (!room.call || room.phase==='active' && !room.blocked) ? now : undefined
  }
  document.addEventListener('visibilitychange',()=>timing(active))
  function stop() {
    const room=active
    active=null
    room?.paper?.release()
    room?.request?.abort()
    room?.call?.dispose()
    room?.release?.()
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)stop()})
  function start({task,language,answer='',review,save,release,study=false,handoff=false,share}) {
    stop()
    const room=active={thread:new Thread(),guest:sharedGuest(task),language,review,release,
      save,study,elapsed:0,captions:caption?.()||'film'}
    sheet(task.partner,
      '<div class="partner-context">'+esc(task.place)+'</div>'+
      '<div class="partner-turns" id="visitorTurns" dir="auto"></div>'+
      '<div id="visitorState" role="status"></div>'+
      '<div class="partner-compose"><textarea rows="1" id="visitorText" maxlength="2000" aria-label="回复搭档" placeholder="说点什么…" dir="auto"></textarea>'+
      icon('sendGuest','send','发送给搭档')+'</div>'+
      '<div class="partner-controls"></div>','partner')
    if(share) {
      room.paper=share(dialog,point=>{
        if(!current(room))return
        if(room.phase==='active')room.call?.inform({edition:task.edition,point})
      })
      if(!room.paper){stop();close();return}
    }
    const draft=$('visitorText')
    draft.value=answer
    draft.onkeydown=e=>{
      if(e.key==='Enter' && !e.shiftKey && !e.isComposing) {e.preventDefault();send()}
    }
    if(handoff){room.voiceOpening=true;call()}
    else {
      draw(room)
      if(!room.paper)draft.focus({preventScroll:true})
    }
  }
  function showText(room) {
    const box=$('visitorTurns'),rows=turns(room)
    const follow=box.scrollTop+box.clientHeight>=box.scrollHeight-48
    const mode=room.call?room.captions:'text'
    const dialogue=room.voiceOpening?rows:[{role:'assistant',text:room.guest.opening},...rows]
    if(room.call)room.thread.present({text:document.hidden?'unknown':mode==='none'?'hidden':'available',
      ...room.blocked && {audio:'blocked'}})
    const visible=mode==='none'?[]:mode==='film'?dialogue.slice(-1):dialogue
    box.dataset.mode=mode
    box.innerHTML=visible.map(r=>'<p dir="auto" class="'+r.role+'"><span class="visually-hidden">'+
      (r.role==='user'?'我':esc(room.guest.partner))+'</span>'+esc(r.text)+'</p>').join('')
    if(follow || mode!=='text' || !room.call)box.scrollTop=box.scrollHeight
  }
  function draw(room) {
    if(!current(room))return
    timing(room)
    const {call,phase,thread,request,blocked,muted,captions}=room
    const draft=$('visitorText')
    draft.parentElement.hidden=!!call
    draft.readOnly=!!request
    draft.nextElementSibling.disabled=!!request
    const limits=thread.limits()
    const observed=thread.entries.some((row,i,all)=>row.role==='user' && all.slice(i+1).some(r=>r.role==='assistant'))
    const available=observed && !limits.noAssessment && !limits.stopComparison && !request && !room.interrupted &&
      !(room.study && limits.privateSession)
    const actions=dialog.querySelector('.partner-controls')
    actions.innerHTML=call ?
      (phase==='active' ? icon('muteGuest',muted?'mute':'mic',muted?'恢复收音':'静音')+
        icon('captionGuest',captions==='none'?'noCaptions':captions==='film'?'captions':'lines',
          captions==='none'?'显示当前句':captions==='film'?'显示完整对话':'隐藏字幕')+
        (blocked?button('resumeGuest','播放声音','','play'):'') : '')+
        (phase==='closing'?'':button('endGuest',phase==='active'?'挂断':'取消连接','guest-end','stop')) :
      (request ? button('cancelGuest','停止等待') : button('callGuest','语音','','mic'))+
      (available ? button('reviewGuest','听听 Elena 的建议','guest-review'):'')
    $('visitorState').textContent=room.error || (request?'对方正在回复…':call?
      ({requesting:'等待麦克风授权',connecting:'正在接通 · 麦克风静音',closing:'正在挂断',
        active:blocked?'声音未播放':muted?'已静音':'麦克风已开'}[phase]||''):'')
    showText(room)
  }
  function packet(room,phase) {
    const page=room.paper?.get()
    if(room.paper && !page)throw new Error('stale page')
    return {phase,language:room.language,guest:room.guest,turns:turns(room),...page && {page}}
  }
  async function send() {
    const room=active
    if(!current(room) || room.call || room.request)return
    const draft=$('visitorText')
    if(!draft.value.trim())return draft.focus()
    const request=room.request=new AbortController()
    room.error=''
    const text=draft.value.trim()
    room.thread.write('user',text,room.language)
    draft.value=''
    draw(room)
    try {
      const reply=await api('transfer',packet(room,'partner'),request.signal)
      if(!current(room) || request.signal.aborted)return
      room.thread.write('assistant',reply.text,room.language)
      if(reply.usage)receipt({title:'模拟对话',usage:reply.usage})
    } catch(e) {
      if(!current(room))return
      room.thread.restoreDraft()
      draft.value=text
      room.error=request.signal.aborted?'':e.safeMessage || '没能送达，请重试。'
    } finally {
      room.request=null
      if(current(room)){draw(room);draft.focus({preventScroll:true})}
    }
  }
  function call() {
    const room=active
    if(!current(room) || room.call || room.request)return
    room.error=''
    room.muted=room.blocked=false
    const session=room.call=voiceFactory({audio:$('audio'),
      onLevels(output) {
        if(output>0 && current(room) && room.call===session)room.thread.present({audio:'signal'})
      },
      exchange:(sdp,signal)=>api('transfer',{...packet(room,'speak'),sdp},signal),
      onEvent:e=>{
        if(!current(room) || room.call!==session)return
        if(e.type==='fragment') {
          room.thread.fragment(e)
          showText(room)
          return
        }
        if(e.type==='state') {
          room.phase=e.value
          if(e.value==='active') {
            room.thread.beginAudio(room.language)
            const page=room.paper?.get()
            if(page)session.inform({edition:page.edition,point:page.point})
          }
        } else if(e.type==='end'){
          room.thread.finishAudio(e.confirmed && !e.message)
          if(e.usage)receipt({title:'模拟语音',usage:e.usage})
          if((!e.confirmed || e.message) && ['active','closing'].includes(room.phase)) room.interrupted=true
          room.call=null
          if(!room.thread.entries.length)room.voiceOpening=false
          room.error=e.message
        } else if(e.type==='notice')room.error=e.message
        else if(e.type==='blocked')room.blocked=e.value
        else return
        draw(room)
      }})
    draw(room)
    session.start()
  }
  async function review() {
    const room=active
    if(!current(room) || room.call || room.request || room.interrupted)return
    const {noAssessment,privateSession,stopComparison}=room.thread.limits()
    if(noAssessment || stopComparison || room.study && privateSession)return
    const rows=turns(room,true)
    const request=room.request=new AbortController()
    room.error=''
    draw(room)
    $('visitorState').textContent='Elena 正在回顾…'
    try {
      const result=await room.review(rows,request.signal,privateSession,room.elapsed)
      if (!current(room) || !result || request.signal.aborted)return
      if(result.usage)receipt({title:'交流回顾',usage:result.usage})
      const save=!privateSession && result.item && room.save
      const item=result.item
      room.paper?.release()
      sheet('Elena','<p class="partner-feedback">'+esc(result.feedback)+'</p>'+
        (save?'<blockquote>'+esc(item.evidence)+'</blockquote><p class="sub">'+esc(item.text)+'</p>'+
          button('saveGuest','记下这次交流','primary','book'):'')+
        button('leaveGuest','回到课堂')+'<p id="guestError" role="alert"></p>','guestReview')
      room.result=save?item:null
    } catch(e) {
      if(current(room))room.error=request.signal.aborted?'':e.safeMessage||'还没收到建议，请重试。'
    } finally {room.request=null;draw(room)}
  }
  async function save() {
    const room=active
    if(!room?.result || room.saving || dialog.dataset.panel!=='guestReview')return
    room.saving=true
    try {
      if(await room.save(room.result)) {
        if(room===active) {stop();close()}
        return
      }
    } catch {}
    room.saving=false
    if(room===active && $('guestError'))$('guestError').textContent='没有保存，请检查学习记录。'
  }
  return {
    stop,open:start,
    actions:{sendGuest:send,callGuest:call,reviewGuest:review,saveGuest:save,
      leaveGuest(){stop();close()},
      cancelGuest(){active?.request?.abort()},
      muteGuest(){if(active?.call) {active.muted=!active.muted;active.call.mute(active.muted);draw(active)}},
      captionGuest(){if(active?.call){active.captions=({none:'film',film:'text',text:'none'})[active.captions];draw(active)}},
      resumeGuest(){active?.call?.resume()},
      endGuest(){active?.call?.end()}}
  }
}
