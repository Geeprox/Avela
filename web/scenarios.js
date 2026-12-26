const $=id=>document.getElementById(id)
export function createScenes({prefs,ui,api,lesson,ready,busy,apply,receipt}) {
  const {button,esc,sheet}=ui
  let request,selected,suggested,source
  let painting,picture
  function clearImage() {
    painting?.abort()
    painting=null
    if (picture) {
      picture.remove()
      URL.revokeObjectURL(picture.src)
      picture=null
    }
  }
  function picturePrompt() {
    if (!selected || !ready() || painting) return
    show('<p>为「'+esc(selected.title)+'」拍一幕</p><p class="sub">把本幕描述和 Elena 的参考图发给 OpenAI 生成一张新画面，另行计费。只在这堂课显示，等待时可以继续聊天。</p>'+
      button('paint','生成本幕画面','primary')+button('close','使用现有布景'))
  }
  async function paint() {
    if (!selected || painting || !ready()) return
    ui.close()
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
      if (!job.signal.aborted) ui.notice(err.safeMessage || '画面暂时不可用，仍可继续交流。')
    } finally {
      if (url) URL.revokeObjectURL(url)
      if (painting===job) {painting=null;ui.rerender()}
    }
  }
  function pictureAction() {
    if (!selected || !ready()) return ''
    return painting?'<span class="rendering" role="status">正在生成画面…</span>':
      button('picturePrompt',picture?'重新配图':'为这幕配图','','frame')
  }
  const open=()=> $('sheet').open && $('sheet').dataset.panel==='scenes'
  const show=(html)=>sheet('更多方式',html,'scenes')
  function stop() {
    request?.abort()
    request=suggested=null
  }
  function reset() {
    stop()
    clearImage()
    selected=null
    source=undefined
  }
  function stage(scene,own=false) {
    if (busy()) return ui.notice('结束当前对话后再换情境。')
    stop()
    clearImage()
    source=!scene ? undefined : lesson().memoryRevision===null ? 'private' : own ? 'own' : 'personal'
    selected=scene
    apply()
  }
  function choose() {
    stop()
    if (busy()) return show('<p>这次对话正在进行。想换情境，可以直接告诉 Elena。</p>'+button('close','继续','primary'))
    const text=selected ? '<section class="plan-block"><h3>'+esc(selected.title)+'</h3><p>'+esc(selected.situation)+'</p>'+
      pictureAction()+button('clearScene','退出情境')+'</section>':''
    show(text+
      '<label for="situation">想试试什么？</label>'+
      '<textarea maxlength="520" id="situation" placeholder="写下你遇到的事，或交给 Elena 构思"></textarea>'+
      button('inventScene',ready()?'请 Elena 构思':'连接 OpenAI','primary','spark')+
      button('ownScene','按我的描述开始')+
      (selected?'':button('free','只聊天，不评估','row','lines')))
  }
  async function invent() {
    if (!ready()) return ui.settings()
    if (busy() || request) return
    const input=lesson()
    const idea=$('situation').value.trim()
    if (idea) input.goal=[input.goal,idea].filter(Boolean).join(' · ')
    const job=request=new AbortController()
    show('<p role="status">Elena 正在构思下一幕…</p>'+button('scene','取消'))
    try {
      const data=await api('scenario',input,job.signal)
      if (request!==job || !open()) return
      if (data.usage) receipt({title:'情境设计',usage:data.usage})
      suggested=data.scenario
      const {title,place,role,situation}=suggested
      show('<p class="kicker">'+esc(place)+'</p><h3 class="destination">'+esc(title)+'</h3><p>'+esc(situation)+'</p><p class="sub">Elena　·　'+esc(role)+'</p>'+
        button('acceptScene','进入情境','primary')+button('scene','重新构思'))
    } catch(err) {
      if (request===job && open()) {
        choose()
        $('situation').value=idea
        $('situation').insertAdjacentHTML('beforebegin','<p class="alert">'+esc(err.safeMessage || '没能准备好，请再试一次。')+'</p>')
      }
    } finally { if (request===job) request=null }
  }
  return {
    current:()=>selected,source:()=>source,stop,reset,stage,pictureAction,clearImage,
    actions:{
      scene:choose,inventScene:invent,acceptScene:()=>suggested && stage(suggested),clearScene:()=>stage(null),paint,picturePrompt,
      ownScene:()=>{
        const situation=$('situation').value.trim()
        if (!situation) return $('situation').focus()
        stage({title:'我的情境',place:prefs.language,role:'',situation},true)
      }
    }
  }
}
