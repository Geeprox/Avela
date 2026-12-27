const $=id=>document.getElementById(id)
export function createScenes({prefs,ui,api,lesson,ready,busy,apply,receipt,resetDesk}) {
  const {button,esc,sheet}=ui
  let request,selected,suggested,source,draft
  let painting,picture,failed=false
  const autoOption=()=>prefs.autoArt===false?'':'<small class="artNote">进入后自动配图 · 另计费</small>'
  $('sheet').addEventListener('close',()=>{if(!open()) stop()})
  function clearImage() {
    painting?.abort()
    painting=null
    failed=false
    if (picture) {
      picture.remove()
      URL.revokeObjectURL(picture.src)
      picture=null
    }
  }
  async function paint(automatic=false) {
    if (!selected || painting || !ready()) return
    if(!automatic) ui.close()
    failed=false
    const job=painting=new AbortController()
    ui.rerender()
    let url
    try {
      const {webp}=await api('backdrop',{situation:lesson().situation},job.signal)
      const img=new Image()
      img.id='generated'
      img.alt=''
      url=URL.createObjectURL(new Blob([Uint8Array.from(atob(webp),c=>c.charCodeAt(0))],{type:'image/webp'}))
      img.src=url
      await img.decode()
      if (job.signal.aborted) return
      if (picture) {
        URL.revokeObjectURL(picture.src)
        picture.remove()
      }
      picture=img
      $('stage').querySelector('.shade').before(img)
      receipt({title:'情境画面',usage:{images:1}})
      url=null
    } catch(err) {
      if (!job.signal.aborted) {
        failed=true
        if(!automatic) ui.notice(err.safeMessage || '画面暂时不可用，仍可继续交流。')
      }
    } finally {
      if (url) URL.revokeObjectURL(url)
      if (painting===job) {painting=null;ui.rerender()}
    }
  }
  function pictureAction() {
    if (!selected || !ready()) return ''
    return failed || (!picture && !painting && prefs.autoArt===false) ?
      button('paint',failed?'重新配图 · 另计费':'为这幕配图 · 另计费','','frame'):''
  }
  const open=()=> $('sheet').open && $('sheet').dataset.panel==='scenes'
  const show=(html)=>sheet('更多方式',html,'scenes')
  function stop() {
    request?.abort()
    request=suggested=null
    draft=undefined
  }
  function reset() {
    stop()
    clearImage()
    resetDesk()
    selected=null
    source=undefined
  }
  function stage(scene,own=false) {
    if (busy()) return ui.notice('结束当前对话后再换情境。')
    stop()
    clearImage()
    resetDesk()
    source=!scene ? undefined : lesson().memoryRevision===null ? 'private' : own ? 'own' : 'personal'
    selected=scene
    apply()
    if(scene && prefs.autoArt!==false) paint(true)
  }
  function choose(idea='') {
    stop()
    if (busy()) return show('<p>这次对话正在进行。想换情境，可以直接告诉 Elena。</p>'+button('close','继续','primary'))
    const text=selected ? '<section class="plan-block"><h3>'+esc(selected.title)+'</h3><p>'+esc(selected.situation)+'</p>'+
      pictureAction()+button('clearScene','退出情境')+'</section>':''
    show(text+
      '<label for="situation">想试试什么？</label>'+
      '<textarea maxlength="520" id="situation" placeholder="写下你遇到的事，或交给 Elena 构思"></textarea>'+
      button('ownScene','直接进入','primary','frame')+
      button('inventScene',ready()?'请 Elena 构思':'连接 OpenAI','outline','spark')+autoOption()+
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
    show('<p role="status">Elena 正在构思…</p>'+
      (idea?button('startNow','直接用我的描述','primary'):'')+button('editIdea','取消'))
    const direct=$('inside').querySelector('[data-act=startNow]')
    if(direct) direct.onclick=()=>stage({title:'我的情境',place:prefs.language,role:'',situation:idea},true)
    try {
      const data=await api('scenario',input,job.signal)
      if (request!==job || !open()) return
      if (data.usage) receipt({title:'情境设计',usage:data.usage})
      suggested=data.scenario
      const {title,place,role,situation}=suggested
      show('<p class="kicker">'+esc(place)+'</p><h3 class="destination">'+esc(title)+'</h3><p>'+esc(situation)+'</p><p class="sub">Elena　·　'+esc(role)+'</p>'+
        button('acceptScene','进入情境','primary')+autoOption()+button('editIdea','修改想法'))
    } catch(err) {
      if (request===job && open()) {
        choose(idea)
        $('situation').insertAdjacentHTML('beforebegin','<p class="alert">'+esc(err.safeMessage || '没能准备好，请再试一次。')+'</p>')
      }
    } finally { if (request===job) request=null }
  }
  return {
    current:()=>selected,source:()=>source,stop,reset,stage,pictureAction,clearImage,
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
