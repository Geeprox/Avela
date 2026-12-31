const $ = id=>document.getElementById(id)
const slot='avela.identity',last='avela.lastLearner',meeting='avela.openMeeting'

// Session tokens belong to one tab. Persist only an opaque profile id across visits.
function remember(id) {
  try {localStorage.setItem(last,id)} catch {}
}
function bind(token) {
  if (token) sessionStorage.setItem(slot,token)
  else sessionStorage.removeItem(slot)
}
export function expiredSession() {
  bind()
  location.reload()
}
export async function restoreLearner(api) {
  let token,id,requested
  try {
    token=sessionStorage.getItem(slot)
    requested=sessionStorage.getItem(meeting)
    sessionStorage.removeItem(meeting)
  } catch {}
  try {id=localStorage.getItem(last)} catch {}
  if(token) {
    try {
      const current=await api('learners/current',{learnerSession:token})
      if(current && (!id || current.id===id)) {
        if(!id) remember(current.id)
        return {...current,token,openMeeting:current.id===requested}
      }
    } catch(err) {if(err.status!==401) throw err}
    bind()
  }
  if(!id) return null
  try {
    const result=await api('learners/enter',{mode:'resume',id})
    try {bind(result.token)} catch {}
    return {...result,openMeeting:result.id===requested}
  } catch(err) {
    if(![400,401].includes(err.status)) throw err
    try {if(localStorage.getItem(last)===id) localStorage.removeItem(last)} catch {}
    return null
  }
}

export function identityMenu({ui,api,person,stop,unfinished}) {
  const {sheet,button,esc}=ui
  let loading=0,changing=false,next
  const badge=name=>'<span class="portrait">'+esc([...name][0]||'·')+'</span>'
  const heading=person?.name || '选择学习者'
  $('identity').innerHTML=badge(person?.name || '＋')+'<span>'+esc(heading)+'</span>'
  $('identity').setAttribute('aria-label',person?'学习者 · '+heading:heading)
  const issue=err=>err.safeMessage || '连接失败，请重试。'
  const panel=text=>sheet('谁在学习？',text,'learners')
  const error='<p id="loginIssue" class="alert" role="alert"></p>'
  const back=label=>button('learners',label,'outline','',next)
  async function choose(intent) {
    if(changing) return
    next=intent
    const mine=++loading
    panel('<p>正在打开学习档案…</p>')
    try {
      const users=await api('learners/list')
      if(mine!==loading || !$('sheet').open || $('sheet').dataset.panel!=='learners') return
      if(!users.length && next==='begin') return newLearner(true)
      const row=({name})=>'<button class="learner-row" data-act="pickLearner" data-value="'+esc(name)+'" '+
        'aria-current="'+String(name===person?.name)+'">'+badge(name)+'<span>'+esc(name)+'</span>'+
        (name===person?.name?'<small>当前</small>':'')+'</button>'
      panel(users.map(row).join('')+button('newLearner','添加学习者',users.length?'row':'primary')+error)
    } catch(err) {
      if(mine===loading && $('sheet').open && $('sheet').dataset.panel==='learners')
        panel('<p class="alert">'+esc(issue(err))+'</p>'+back('重试'))
    }
  }
  function newLearner(first=false) {
    if(changing) return
    sheet('添加学习者',
      '<label for="loginName">名字或昵称</label><input id="loginName" maxlength="32" autocomplete="off" placeholder="怎么称呼你？">'+
      error+button('enterLearner','创建并进入','primary')+(first?'':back('返回')),'login')
    $('loginName').focus()
  }
  async function change(mode,name) {
    if(changing) return
    if(mode==='select' && name===person?.name) {remember(person.id);return ui.close()}
    if(!name) return $('loginName').focus()
    if(unfinished() && !$('confirmChange')) {
      const controls=$('inside')
      controls.innerHTML='<p>切换会结束这堂课，未保存的内容会丢失。</p>'+error+
        '<button id="confirmChange" class="primary">切换到 '+esc(name)+'</button>'+button('close','继续上课')
      $('confirmChange').onclick=()=>change(mode,name)
      return
    }
    const node=$('loginIssue')
    if(!node) return
    changing=true
    try {
      const result=await api('learners/enter',{mode,name})
      if(!node.isConnected || !$('sheet').open) {
        await api('learners/leave',{learnerSession:result.token}).catch(()=>{})
        return
      }
      bind(result.token)
      remember(result.id)
      if(next==='begin') sessionStorage.setItem(meeting,result.id)
      stop()
      if(person) await api('learners/leave').catch(()=>{})
      location.reload()
    } catch(err) {node.textContent=issue(err)}
    finally {changing=false}
  }
  $('sheet').addEventListener('keydown',event=>{
    if(event.key==='Enter' && !event.isComposing && event.target.id==='loginName') {
      event.preventDefault()
      $('inside').querySelector('[data-act=enterLearner]')?.click()
    }
  })
  return {learners:choose,newLearner,pickLearner:name=>change('select',name),
    enterLearner:()=>change('create',$('loginName').value.trim())}
}
