import {createAudition} from './audition.js'
import {defaultVoice,isVoice,liveVoices,normalizeVoice,voiceName} from './live-voices.js'
import {ico} from './icons.js'

export function createVoicePicker({initial,api,dialog,sheet,settings,inCall,notice}) {
  const $=selector=>dialog.querySelector(selector)
  let selected=isVoice(initial)?initial:defaultVoice
  let saving

  function report(message) {
    if (dialog.open && $('.voice-message')) $('.voice-message').textContent=message
    else if (message) notice(message)
  }
  function display(id,state,message='') {
    for (const control of dialog.querySelectorAll('[data-act=audition]')) {
      const active=control.dataset.value===id
      if (!active && !control.dataset.state) continue
      if (active) control.dataset.state=state
      else delete control.dataset.state
      const label=(active?'停止试听 ':'试听 ')+voiceName(control.dataset.value)
      control.setAttribute('aria-label',label)
      control.title=label
      control.innerHTML=ico(active?'stop':'play',15,true)+(control.closest('.preference')?(active?'停止':'试听'):'')
    }
    report(message)
  }
  const samples=createAudition(display)
  const stop=()=>samples.close()
  dialog.addEventListener('close',stop)
  document.addEventListener('visibilitychange',()=>{if(document.hidden) stop()})
  window.addEventListener('pagehide',stop)

  function preview(id,short=false) {
    if (inCall()) return ''
    const label='试听 '+voiceName(id)
    return '<button class="listen" data-act="audition" data-value="'+id+'" aria-label="'+label+'" title="'+label+'">'+
      ico('play',15,true)+(short?'试听':'')+'</button>'
  }
  function row() {
    if (!inCall()) samples.prepare([selected])
    return '<div class="preference voice-pref"><button id="voiceId" data-act="voices" data-voice="'+selected+'">'+
      '<span>'+(inCall()?'音色 · 下次通话':'音色')+'</span><span>'+voiceName(selected)+ico('more',15)+'</span></button>'+
      preview(selected,true)+'</div><div class="voice-message" role="status"></div>'
  }

  function open() {
    let last=''
    const items=liveVoices.map(({id,name,group,detail})=>{
      const heading=group===last?'':(last?'</section>':'')+'<section><h3>'+group+'</h3>'
      last=group
      return heading+'<div class="voice-option"><button data-act="useVoice" data-value="'+id+
        '" aria-label="选用 '+name+(detail?' · '+detail:'')+'" aria-pressed="'+(selected===id)+'" '+(saving?'aria-disabled="true"':'')+'>'+
        '<span>'+name+'</span><small>'+detail+'</small>'+ico('check',18)+'</button>'+preview(id)+'</div>'
    }).join('')
    sheet('音色','<input type="search" id="voiceSearch" aria-label="搜索音色" placeholder="搜索音色、语言或地区" autocomplete="off">'+
      '<div class="voice-message" role="status"></div><div id="voiceList">'+items+'</section>'+
      '<p id="noVoices" role="status" hidden>没有匹配的音色</p></div>','voices')
    const back=document.createElement('button')
    back.setAttribute('aria-label','返回设置')
    back.className='voice-back'
    back.innerHTML=ico('more')
    back.onclick=()=>{settings(); $('#voiceId').focus()}
    $('.sheetHeader').prepend(back)
    back.focus({preventScroll:true})
    const list=$('#voiceList')
    const rows=list.querySelectorAll('.voice-option')
    const prepare=()=>{
      if (!inCall()) samples.prepare(liveVoices.filter((_,i)=>!rows[i].hidden).map(v=>v.id))
    }
    prepare()
    $('#voiceSearch').oninput=event=>{
      stop()
      report('')
      const terms=normalizeVoice(event.target.value.trim()).split(/\s+/u)
      rows.forEach((element,i)=>{
        const {id,group,detail}=liveVoices[i]
        const text=id+' '+group+' '+detail+(group==='普通话'?' 中文 汉语':'')
        element.hidden=!terms.every(term=>text.includes(term))
      })
      for (const group of list.querySelectorAll('section'))
        group.hidden=!group.querySelector('.voice-option:not([hidden])')
      $('#noVoices').hidden=!!list.querySelector('section:not([hidden])')
      list.scrollTop=0
      prepare()
    }
  }

  async function choose(id) {
    if (saving || !isVoice(id) || id===selected) return
    const choices=dialog.querySelectorAll('[data-act=useVoice]')
    for (const button of choices) button.setAttribute('aria-disabled','true')
    report('')
    saving=api('learners/voice',{voiceId:id})
    try {
      selected=(await saving).voiceId
      if (dialog.open && $('#voiceId')) settings()
    } catch (error) {
      report(error.safeMessage || '音色没保存，请重试。')
    } finally {
      saving=null
      for (const button of dialog.querySelectorAll('[data-act=useVoice]')) {
        button.removeAttribute('aria-disabled')
        button.setAttribute('aria-pressed',String(button.dataset.value===selected))
      }
    }
  }
  return {
    row,stop,
    async selected() {
      if (saving) await saving.catch(()=>{})
      return selected
    },
    actions:{
      voices:open,useVoice:choose,
      audition(id) {
        if (inCall()) return
        return samples.toggle(id)
      }
    }
  }
}
