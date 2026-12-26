const $ = id=>document.getElementById(id)
const slot = 'avela.identity'
export function storedSession() {
  try {return sessionStorage.getItem(slot)||''} catch {return ''}
}
export function enterSession(token) {
  if(token) sessionStorage.setItem(slot,token)
  else sessionStorage.removeItem(slot)
  location.reload()
}

export function identityMenu({ui,api,person,stop}) {
  const {sheet,button,esc} = ui
  let loading = 0
  const badge = name=>'<span class="portrait">'+esc([...name][0]||'·')+'</span>'
  const title = person?.name || '访客'
  $('identity').innerHTML = badge(title)+'<span>'+esc(title)+'</span>'
  $('identity').setAttribute('aria-label','学习者 · '+title)
  const issue = err=>err.safeMessage || '连接失败，请重试。'
  const panel = text=>sheet('谁在学习？',text,'learners')
  async function choose() {
    const mine = ++loading
    panel('<p>正在打开学习档案…</p>')
    try {
      const users = await api('learners/list')
      if (mine!==loading || !$('sheet').open || $('sheet').dataset.panel!=='learners') return
      const row = ({name})=>'<button class="learner-row" data-act="unlock" data-value="'+esc(name)+'">'+
        badge(name)+'<span>'+esc(name)+'</span><small>'+(name===person?.name?'当前':'进入')+'</small></button>'
      panel('<p class="sub">每个人有自己的计划、教师记忆和手记。共用设备时，离开前请退出。</p>'+
        users.map(row).join('')+
        button('newLearner','新建学习档案','primary')+
        (person?button('logout','退出当前档案'):button('guest','以访客身份继续'))+
        '<p id="loginIssue" class="alert" role="alert"></p>')
    } catch(err) {
      if (mine===loading && $('sheet').open && $('sheet').dataset.panel==='learners')
        panel('<p class="alert">'+esc(issue(err))+'</p>'+button('learners','重试'))
    }
  }
  function signIn(name='') {
    if (person && name===person.name) return ui.close()
    const mode = name?'login':'create'
    sheet(name?'你好，'+name:'新建学习档案',
      '<label for="loginName">名字或昵称</label><input id="loginName" maxlength="32" autocomplete="username" value="'+esc(name)+'" '+(name?'readonly':'')+' placeholder="课堂上怎么称呼你">'+
      '<label for="loginPassword">个人口令</label><input id="loginPassword" type="password" maxlength="128" autocomplete="'+(name?'current':'new')+'-password" placeholder="至少 4 个字符">'+
      (name?'':'<p class="sub">名字会显示在家人的档案选择页。请记好口令，目前没有自动找回功能。</p>')+
      '<p class="sub">进入后会结束当前课堂，清空本页未保存的对话。</p><p class="alert" id="loginIssue" role="alert"></p>'+
      button('enterLearner',name?'进入课堂':'创建并进入','primary','',mode)+button('learners','返回'),'login')
    $(name?'loginPassword':'loginName').focus()
  }
  async function change(mode) {
    const node=$('loginIssue')
    if (!node || node.dataset.active) return
    node.dataset.active='yes'
    node.textContent='正在切换…'
    try {
      const result=mode ? await api('learners/enter',{mode,name:$('loginName').value.trim(),password:$('loginPassword').value}) : null
      if (!node.isConnected || !$('sheet').open) return
      stop()
      if (person) await api('learners/leave').catch(()=>{})
      enterSession(result?.token)
    } catch(err) {node.textContent=issue(err);delete node.dataset.active}
  }
  $('sheet').addEventListener('keydown',event=>{
    if(event.key==='Enter' && !event.isComposing && event.target.id==='loginPassword') {
      event.preventDefault()
      $('inside').querySelector('[data-act=enterLearner]')?.click()
    }
  })
  return {learners:choose,unlock:signIn,newLearner:()=>signIn(),enterLearner:change,logout:()=>change()}
}
