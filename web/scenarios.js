import {teachingIdeas} from './desk.js'

const $=id=>document.getElementById(id)
export function createScenes({prefs,ui,api,lesson,ready,busy,apply,receipt,resetDesk}) {
  const {button,esc,sheet}=ui
  let request,selected,suggested,source,draft,preparationVersion
  let painting,picture,failed=false,reserve,view='',predictions=0
  $('sheet').addEventListener('close',()=>{if(!open()) stop()})
  function discard() {
    if(painting?.predicted) {painting.abort();painting=null}
    if(reserve)URL.revokeObjectURL(reserve.img.src)
    reserve=null
  }
  function clearImage() {
    discard()
    painting?.abort()
    painting=null
    failed=false
    view=''
    if (picture) {
      picture.remove()
      URL.revokeObjectURL(picture.src)
      picture=null
    }
  }
  function exhibit(img,scene) {
    if(picture) {
      picture.remove()
      URL.revokeObjectURL(picture.src)
    }
    picture=img
    view=scene
    img.id='generated'
    $('stage').querySelector('.shade').before(img)
  }
  // Decoded predictions stay offstage. The model may abandon them at no UI cost.
  function background() {
    return {enabled:prefs.autoArt!==false && predictions<2,
      current:view,pending:painting?.scene,reserve:reserve?.scene}
  }
  function direct({change,view:scene},fresh) {
    if(change==='keep' || prefs.autoArt===false)return
    if(change==='clear')return clearImage()
    if(change==='discard')return discard()
    if(change==='reveal' || (change==='show' && scene===reserve?.scene)) {
      if(reserve) {
        exhibit(reserve.img,reserve.scene)
        reserve=null
      } else if(painting?.predicted)painting.reveal=fresh
      return
    }
    if(!scene || scene===view || scene===reserve?.scene)return
    if(painting?.scene===scene) {
      if(change==='show' && painting.predicted)painting.reveal=fresh
      return
    }
    if(!background().enabled || !ready())return
    if(painting && !painting.predicted && change==='prepare')return
    discard()
    painting?.abort()
    painting=null
    predictions++
    paint(true,scene,change==='show'?fresh:null)
  }
  async function paint(automatic=false,scene=lesson().situation,reveal) {
    const predicted=reveal!==undefined
    if ((!selected && !predicted) || painting || !ready()) return
    if(!automatic) ui.close()
    failed=false
    const job=painting=Object.assign(new AbortController(),{predicted,scene,reveal})
    ui.rerender()
    let url
    try {
      const {webp}=await api('backdrop',{situation:scene},job.signal)
      if(job.signal.aborted)return
      const img=new Image()
      img.alt=''
      url=URL.createObjectURL(new Blob([Uint8Array.from(atob(webp),c=>c.charCodeAt(0))],{type:'image/webp'}))
      img.src=url
      await img.decode()
      if (job.signal.aborted) return
      if(!predicted || job.reveal?.())exhibit(img,scene)
      else reserve={img,scene}
      receipt({title:'情境画面',usage:{images:1}})
      url=null
    } catch(err) {
      if (!job.signal.aborted) {
        failed=!predicted && !picture
        if(!automatic) ui.notice(err.safeMessage || '配图失败，请重试。')
      }
    } finally {
      if (url) URL.revokeObjectURL(url)
      if (painting===job) {painting=null;ui.rerender()}
    }
  }
  function pictureAction() {
    if (!selected || !ready()) return ''
    return failed || (!picture && !painting && prefs.autoArt===false) ?
      button('paint',failed?'重新配图':'配图','','frame'):''
  }
  const open=()=> $('sheet').open && $('sheet').dataset.panel==='scenes'
  const show=(html,title='想练什么？')=>sheet(title,html,'scenes')
  function stop() {
    request?.abort()
    request=suggested=null
    draft=undefined
  }
  function reset() {
    stop()
    clearImage()
    resetDesk()
    predictions=0
    selected=null
    source=undefined
    preparationVersion=undefined
  }
  function stage(scene,own=false,preparation) {
    if (busy()) return ui.notice('结束当前对话后再换情境。')
    stop()
    clearImage()
    resetDesk()
    predictions=0
    source=!scene ? undefined : lesson().memoryRevision===null ? 'private' : own ? 'own' : 'personal'
    selected=scene
    preparationVersion=preparation?.version
    apply(preparation)
    if(scene && prefs.autoArt!==false) paint(true)
  }
  function choose(idea='') {
    stop()
    if (busy()) return show('<p>想换情境？直接告诉 Elena。</p>'+button('close','继续','primary'))
    const text=selected ? '<section class="plan-block"><h3>'+esc(selected.title)+'</h3><p>'+esc(selected.situation)+'</p>'+
      pictureAction()+button('clearScene','退出情境')+'</section>':''
    show(text+
      '<textarea maxlength="520" id="situation" aria-label="想练的情境" placeholder="写下你遇到的事"></textarea>'+
      button('ownScene','直接进入','primary','frame')+
      button('inventScene',ready()?'让 Elena 想一个':'连接 OpenAI','outline','spark')+
      (selected?'':button('free','只聊天，不评估','row','lines')))
    const field=$('situation'),enter=$('inside').querySelector('[data-act=ownScene]')
    const toggle=()=>{
      enter.hidden=!field.value.trim()
      $('inside').querySelector('[data-act=inventScene]').className=enter.hidden?'primary':'outline'
    }
    field.value=idea
    field.oninput=toggle
    toggle()
  }
  async function invent() {
    if (!ready()) return ui.settings()
    if (busy() || request) return
    const input=lesson()
    const idea=draft=$('situation').value.trim()
    if (idea) input.goal=[input.goal,idea].filter(Boolean).join(' · ')
    const job=request=new AbortController()
    show(
      (idea?button('startNow','按我写的开始','primary'):'')+button('editIdea','取消'),'Elena 正在想…')
    const direct=$('inside').querySelector('[data-act=startNow]')
    if(direct) direct.onclick=()=>stage({title:'我的情境',place:prefs.language,role:'',situation:idea},true)
    try {
      const data=await api('scenario',input,job.signal)
      if (request!==job || !open()) return
      if (data.usage) receipt({title:'情境设计',usage:data.usage})
      suggested=data.scenario
      const {title,place,role,situation}=suggested
      show('<p class="kicker">'+esc(place)+'</p><p>'+esc(situation)+'</p><p class="sub">Elena · '+esc(role)+'</p>'+
        button('acceptScene','开始','primary')+button('editIdea','修改'),title)
    } catch(err) {
      if (request===job && open()) {
        choose(idea)
        $('situation').insertAdjacentHTML('beforebegin','<p class="alert">'+esc(err.safeMessage || '暂时没想好，请重试。')+'</p>')
      }
    } finally { if (request===job) request=null }
  }
  return {
    current:()=>selected,source:()=>source,version:()=>preparationVersion,stop,reset,stage,pictureAction,clearImage,background,direct,discard,
    actions:{
      scene:()=>choose(),editIdea:()=>choose(draft),inventScene:invent,acceptScene:()=>suggested && stage(suggested),clearScene:()=>stage(null),paint:()=>paint(),
      ownScene:()=>{
        const situation=$('situation').value.trim()
        if (!situation) return $('situation').focus()
        stage({title:'我的情境',place:prefs.language,role:'',situation},true)
      }
    }
  }
}

// One volatile draft, scoped to the exact learner, language and authorized revision.
// Only a few synthetic titles survive a reload in this tab, never the conversation.
export function createPreparation({api,scope,refresh,storage}) {
  let draft
  function valid() {
    return draft && !draft.controller.signal.aborted && scope()?.key===draft.key
  }
  function cancel() {
    draft?.controller.abort()
    draft=undefined
  }
  async function prepare() {
    const state=scope()
    if(valid())return
    cancel()
    if(!state)return
    const {key,language,version,memoryRevision,focus,materials}=state
    const entry=draft={key,version,controller:new AbortController()}
    const current=()=>entry===draft && valid()
    const signal=entry.controller.signal
    let recentTitles=[]
    try {
      const seen=JSON.parse(storage().getItem('avela.recent.'+state.owner))
      if(seen?.language===language && seen.memoryRevision===memoryRevision && Array.isArray(seen.titles))
        recentTitles=seen.titles.filter(t=>typeof t==='string' && t.length<=48).slice(-3)
    } catch {}
    try {
      const result=await api('scenario',{language,intent:'learn',memoryRevision,version,warmup:true,recentTitles,messages:[]},signal)
      const scene=recentTitles.includes(result.scenario?.title)?null:result.scenario
      const ideas=teachingIdeas(result.ideas)
      if(entry.suggest && !signal.aborted) {
        if(scene || ideas?.length)entry.suggest(scene,result.usage,ideas)
        return
      }
      if(!current())return
      entry.usage=result.usage
      entry.resolved=true
      if(ideas?.length)entry.ideas=ideas
      if(!scene)return
      entry.scene=scene
      refresh()
      if(!materials || !current())return
      const situation=[scene.title,scene.place,scene.role,scene.situation].filter(Boolean).join(' · ')
      entry.preview=api('visual',{language,focus,intent:'learn',scene:'custom',situation,
        preparationVersion:version,preparationRevision:memoryRevision,
        memoryRevision:null,messages:[],elapsedSeconds:0},signal).catch(()=>null)
      entry.result=await entry.preview
    } catch {
      // Classroom start and manual changes never wait on a preview.
    }
  }
  function take(use,suggest) {
    if(!use || !valid()) {cancel();return}
    const entry=draft,state=scope()
    draft=undefined
    if(!entry.resolved) {
      if(suggest)entry.suggest=suggest
      else entry.controller.abort()
    }
    if(entry.scene) {
      try {
        const id='avela.recent.'+state.owner
        const recent=JSON.parse(storage().getItem(id))
        const prior=recent?.memoryRevision===state.memoryRevision && recent.language===state.language && Array.isArray(recent.titles)?recent.titles:[]
        storage().setItem(id,JSON.stringify({memoryRevision:state.memoryRevision,language:state.language,titles:[...prior.slice(-2),entry.scene.title]}))
      } catch {}
    }
    return entry
  }
  async function confirm({language,version,memoryRevision}) {
    try {
      const status=await api('plan/read',{language,version,memoryRevision,checkPreparation:true},AbortSignal.timeout(900))
      return status.current===true
    } catch {return false}
  }
  return {prepare,cancel,take,confirm,scene:()=>valid()?draft.scene:null}
}
