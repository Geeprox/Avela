import {scheduleEditor,localDay} from './schedule.js'
import {ico} from './icons.js'

const kinds = {
  statement:'本人陈述', goal:'学习目标', observation:'课堂表现', hypothesis:'待验证的猜测',
  strategy:'教学建议', correction:'本人更正'
}
const support = {unknown:'帮助程度未知', independent:'独立完成', prompted:'有过提示', imitated:'跟读或复述'}
const sources = {text:'文字原句', voice:'语音转写，可能有误', manual:'本人填写'}
const date = new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'short',day:'numeric'})
const $ = id => document.getElementById(id)

export function createJournal({api,ui,nas,choices=[],prefix='avela.',lesson,language,separate,rerender,ready,busy,receipt,saved,changed}) {
  const {sheet,button,esc,notice} = ui
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(prefix+'memory') : null
  let snapshot = null, paused = false, automatic = false, saving = false
  let review = null, loading = 0, filter = 'current', reviewed = false
  try {
    automatic = localStorage.getItem(prefix+'reflect') === 'yes'
    paused = sessionStorage.getItem(prefix+'private') === 'yes'
  } catch {}
  const revision = () => paused ? null : snapshot?.revision ?? null
  const applicable = () => (snapshot?.items || []).filter(x=>x.language === language() ||
    x.scope === 'all' && !x.excludedLanguages?.includes(language()))
  const open = () => $('sheet').open && $('sheet').dataset.panel === 'journal'
  const errMsg = err => err.safeMessage || '教师记忆暂不可用，请重新连接本机服务。'
  function show(title,html) {
    sheet(title,html+'<p role="alert" id="journalError" class="alert"></p>','journal')
  }

  function invalidate(newTurn = false) {
    review?.abort?.abort()
    review = null
    if (newTurn) reviewed = false
  }
  function setPaused(value) {
    if (busy() || saving || value === paused) return
    invalidate()
    separate()
    paused = value
    changed?.()
    try { sessionStorage.setItem(prefix+'private',paused ? 'yes' : 'no') } catch {}
    rerender()
  }
  function reset() {
    invalidate(true)
    setPaused(false)
  }

  async function reload() {
    const job = ++loading
    try {
      const next = await api('memory')
      if (job !== loading) return
      if (snapshot && next.revision !== snapshot.revision) {
        invalidate()
        if (!paused) separate()
      }
      snapshot = next
    } catch {
      if (job !== loading) return
      if (snapshot && !paused) separate()
      snapshot = null
      invalidate()
    }
    changed?.()
    $('studio').dataset.memory = snapshot ? 'ready' : 'unavailable'
    rerender()
    if (open()) journal()
  }
  if (channel) channel.onmessage = e => {
    if (e.data !== snapshot?.revision) reload()
  }

  async function commit(changes,fromRevision) {
    if (!snapshot || busy() || saving || paused || !changes.length) return
    if (fromRevision !== snapshot.revision) return reload()
    saving = true
    const origin = $('journalError')
    const stay = () => origin?.isConnected && open()
    if (origin) origin.textContent = '正在保存…'
    try {
      const next = await api('memory/commit',{revision:fromRevision,changes})
      ++loading
      invalidate()
      if (changes.some(change=>!['add','adopt'].includes(change.op))) separate()
      reviewed = true
      snapshot = next
      channel?.postMessage(next.revision)
      filter = 'current'
      if (stay()) journal('已更新。')
      else notice('已更新教师记忆。')
      if (changes.some(c=>c.op==='add')) saved?.()
      else changed?.()
      return true
    } catch (error) {
      if (error.status === 409) {
        await reload()
        if (open()) journal(errMsg(error))
      } else if (stay()) origin.textContent = errMsg(error)
      else notice(errMsg(error))
    } finally {
      saving = false
      rerender()
    }
  }

  function option() {
    if (!snapshot) return '<p class="sub">教师记忆暂不可用，这次先从头聊。</p>'
    if (!paused && lesson().memoryRevision===null)
      return '<label class="private-option"><input type="checkbox" role="switch" id="privateLesson" checked disabled><span>本次不记<small>本次不读写学习记录。</small></span></label>'
    const n = applicable().length
    return '<label class="private-option"><input type="checkbox" role="switch" id="privateLesson" '+(paused?'checked':'')+
      '><span>本次不记<small id="privacyHint">'+privacyHint(n)+'</small></span></label>'
  }
  function privacyHint(n) {
    if (paused) return '不读历史，不更新计划。'
    return n ? '已记住 '+n+' 条。开启后从头聊。' : '暂停读写学习记录。'
  }

  function card(x) {
    return '<div class="memory-meta"><span>'+kinds[x.kind]+'</span>' +
      (x.scope==='all'?esc(x.language)+' · '+(x.excludedLanguages?.includes(language())?esc(language())+'已停用':'跨语言'):
        esc(x.language))+(x.updatedAt ? ' · '+date.format(new Date(x.updatedAt)) : '')+'</div>'+
      '<p class="memory-text" dir="auto">'+esc(x.text)+'</p>'+
      (x.kind==='observation'?'<small class="support">'+support[x.support]+'</small>':'')+
      (x.evidence ? '<blockquote dir="auto">'+esc(x.evidence)+'<cite>'+sources[x.source]+'</cite></blockquote>':'')+
      (x.next ? '<p class="next"><b>下次可以试试</b>'+esc(x.next)+'</p>':'')
  }
  function journal(message='') {
    if (!snapshot) return show('Elena 的记忆','<p>没有读到本机档案。你仍然可以继续上课。</p>'+button('reloadJournal','重新读取'))
    const lang = language()
    const items = filter === 'current' ? snapshot.items.filter(x=>x.language===lang || x.scope==='all') : snapshot.items
    const privateButton = busy() ? '<p class="sub">对话结束后可修改记忆。</p>' : option()
    const manage = !busy() && !paused
    const list = items.map(x=>'<article class="memory-entry">'+card(x)+
      (manage?'<div class="lineActions">'+
        (x.kind==='strategy' && x.scope==='all' ?
          x.language===lang || filter==='all' ? button('localMethod','停止跨语言参考','','',x.id) :
          x.excludedLanguages?.includes(lang) ? button('restoreMethod',lang+'重新参考','','',x.id) :
          button('skipMethod',lang+'不用这条','','',x.id) : '')+
        button('editMemory','更正','','edit',x.id)+button('forgetMemory','删除','','trash',x.id)+'</div>':'')+'</article>').join('')
    const tabs = '<div class="memory-filter">'+['current','all'].map(key=>
      '<button aria-pressed="'+(filter===key)+'" data-act="filterMemory" data-value="'+key+'">'+
      esc(key==='current'?lang:'全部语言')+'</button>').join('')+'</div>'
    show('Elena 的记忆',
      '<div class="journal-lead"><small>'+(nas()==='server'?'保存在服务端。':nas()?'保存在 NAS。':'在这台 Mac 上保存。')+'上课时只向模型提供相关记录。</small></div>'+
      (message ? '<p class="journal-message" role="status">'+esc(message)+'</p>' : '')+
      privateButton +
      (paused ? '<p class="sub">下次对话恢复使用记忆。</p>' :
        (manage?'<div class="journal-actions">'+button('addMemory','告诉 Elena','primary','edit')+
        button('schedule','时间安排','outline','clock')+
        (canReview()?button('reflect',review?'查看整理':'整理对话','outline','spark'):'')+'</div>':'')+
        (snapshot.items.length ? tabs+(list || '<p class="sub">这门语言还没有记录。</p>') :
          '<p class="journal-empty">'+(snapshot.priority?'暂无其他记忆。':'还没有记下内容。')+'</p>')+
        '<div class="journal-options"><label class="private-option"><input type="checkbox" role="switch" id="autoReflect" '+(automatic?'checked':'')+'>打开回顾时自动整理</label>'+
        '<p class="sub">确认后才会保存。</p></div>')+
      button('notes','私人手记','journal-link','book'))
  }
  function borrowMethod(record) {
    const method=record?.plan?.method?.trim()
    if (!method || busy() || record.language!==language() || lesson().memoryRevision!==revision() || revision()===null ||
        record.review?.state==='working') return notice('等课堂整理完成后，请重新打开学习旅程。')
    if (snapshot.items.some(x=>x.scope==='all' && x.kind==='strategy' && x.text===method))
      return journal('其他语言已经可以参考这条教法。')
    show('给其他语言参考',
      '<label for="sharedMethod">其他语言的课堂也可以试试这条教法</label>'+
      '<textarea id="sharedMethod" maxlength="600" data-version="'+record.version+'">'+esc(method)+'</textarea>'+
      '<p class="sub">只分享上面这段话。每门语言的表现单独记录。可在教师记忆里收回。</p>'+
      button('approveMethod','允许参考','primary','check')+button('plan','返回'))
  }
  let editorTime
  function schedule(draft) {
    if (!open() || paused || busy() || !snapshot) return
    editorTime=scheduleEditor({show,button,esc,commit,revision:revision(),language:language(),choices,
      priority:snapshot.priority,draft})
  }
  function discardSchedule() {
    if (!review?.arrangement) return ui.close()
    delete review.arrangement
    if (review.proposals.length) return suggestions()
    invalidate()
    ui.close()
  }
  function editor(id) {
    const item = snapshot.items.find(x=>x.id===id)
    if (id && !item) return journal()
    const instructions = item ?
      '<p>更正将覆盖原来的说明、引文和建议。之后的交流不再带上本次更正前的对话。</p>' :
      '<p>告诉 Elena 一个你在意的目标，或一种对你有帮助的教法。</p>'
    show(item?'更正这条记忆':'告诉 Elena',instructions+
      (item ? '' : '<label for="kind">我想留下</label><select id="kind"><option value="statement">关于我的事</option><option value="goal">学习目标</option><option value="strategy">有效的教法</option></select>')+
      '<textarea id="memoryText" aria-label="记忆内容" maxlength="600" placeholder="用自己的话写…">'+esc(item?.text || '')+'</textarea>'+
      (item ? '<p class="sub">'+(item.scope==='all'?'适用于所有语言':'仅用于'+esc(item.language))+'</p>' :
        '<label class="private-option"><input type="checkbox" role="switch" id="shareMemory">其他语言也可以参考</label>')+
      button('storeMemory',item?'保存更正':'让 Elena 记住','primary','check',id || '')+button('journal','取消'))
    $('memoryText').focus()
  }
  function remove(id) {
    const item = snapshot.items.find(x=>x.id===id)
    if (!item) return journal()
    show('删除这条记忆？','<article class="memory-entry">'+card(item)+'</article><p>相关引文和建议一起移除。不会再把这之前的对话传给老师。</p>'+
      button('confirmForget','删除','primary','trash',id)+button('journal','取消'))
  }

  function canReview() {
    return revision() !== null && lesson().memoryRevision!==null && !busy() && ready() &&
      lesson().messages.some(x=>x.role==='user' && x.text.trim())
  }
  function reviewLink() {
    if (paused) return '<p class="sub">本次不记 · 不使用历史，也不整理新记忆。</p>'
    if (!canReview()) return ''
    const label = !review?'让 Elena 整理这次对话':review.abort?'正在整理…':review.error?'重新整理':'查看本次整理'
    return button('reflect',label,'outline','spark')
  }
  function suggestions() {
    if (!review) return journal()
    if (review.abort) return show('整理这次对话','<p class="considering">正在整理…</p><p class="sub">开始新对话会停止整理。</p>'+button('discardReview','停止整理'))
    if (review.error) return show('这次整理没有完成','<p>'+esc(review.error)+'</p>'+button('reflect','重试','primary')+button('close','返回课堂'))
    if (review.arrangement && !review.proposals.length) return schedule(review.arrangement)
    if (!review.proposals.length) return show('这次可以先不记','<p>还没有新记录。</p>'+button('addMemory','告诉 Elena','primary')+button('close','返回课堂'))
    const body = review.proposals.map(({item,replaceId},i)=>{
      const prior = replaceId && snapshot.items.find(x=>x.id===replaceId)
      return '<label class="candidate"><input type="checkbox" name="proposal" value="'+i+'"><span>'+
        (prior?'<small class="prior">替换原记录 · '+esc(prior.text)+'</small>':'')+card(item)+'</span></label>'
    }).join('')
    show('值得记住的事',(review.arrangement?button('reviewTime','确认时间安排','row','clock'):'')+body+
      button('acceptReview','记住选中的内容','primary','check')+button('discardReview','这次不保存'))
  }
  async function reflect(background=false) {
    if (!canReview()) return journal()
    if (review && !review.error) return suggestions()
    const request = {abort:new AbortController(), revision:snapshot.revision, day:localDay()}
    reviewed = true
    review = request
    if (!background) suggestions()
    const panel = $('journalError')
    try {
      const data = await api('reflect',{...lesson(),manual:!background,memoryRevision:request.revision},request.abort.signal)
      if (review !== request) return
      if (data.usage) receipt({title:'整理记忆',usage:data.usage})
      review = {proposals:data.proposals,revision:request.revision,
        ...data.arrangement && {arrangement:{...data.arrangement,day:request.day}}}
    } catch (error) {
      if (review !== request) return
      if (error.status===409) return reload()
      review = {error:errMsg(error)}
    }
    if (open() && (panel?.isConnected || $('inside').querySelector('.considering'))) suggestions()
    else if (background && $('sheet').dataset.panel==='recap') {
      const link=$('inside').querySelector('[data-act=reflect]')
      if (link) link.textContent=review.error?'重新整理':'本次整理'
    }
    else if (!$('sheet').open) notice(review.error || '已整理，可在回顾中查看。')
  }

  const actions = {
    journal:()=>journal(), reloadJournal:reload, filterMemory(key) { filter=key; journal() },
    approveMethod() {
      const field=$('sharedMethod')
      if (!open() || !field || revision()===null) return
      const text=field.value.trim()
      if (!text) return field.focus()
      return commit([{op:'adopt',language:language(),version:Number(field.dataset.version),text}],revision())
    },
    localMethod(id) {
      const item=snapshot?.items.find(x=>x.id===id && x.scope==='all' && x.kind==='strategy')
      if (!item || !open()) return
      show('停止跨语言参考？','<p>'+esc(item.text)+'</p><p class="sub">保留在'+esc(item.language)+
        '课堂。其他语言在分享后更新的课程建议和新发起的比较会撤下。课堂表现仍保留。</p>'+
        button('confirmLocalMethod','停止参考','primary','',id)+button('journal','取消'))
    },
    confirmLocalMethod:id=>commit([{op:'localize',id}],revision()),
    skipMethod(id) {
      const item=snapshot?.items.find(x=>x.id===id && x.scope==='all' && x.kind==='strategy')
      if (!item || !open() || item.language===language()) return
      const target=esc(language())
      show(target+'不用这条教法？', '<p>'+esc(item.text)+'</p>'+
        '<p class="sub">保留课堂表现。分享后更新的'+target+'建议和新建的比较会撤下。</p>'+
        button('confirmSkipMethod','仅'+target+'停用','primary','',id)+button('journal','取消'))
    },
    confirmSkipMethod:id=>commit([{op:'excludeLanguage',language:language(),id}],revision()),
    restoreMethod:id=>commit([{op:'includeLanguage',language:language(),id}],revision()),
    schedule:()=>schedule(),
    recapTime(){if (!busy() && !paused && snapshot && $('sheet').dataset.panel==='recap') {
      journal()
      schedule()
    }},
    reviewTime(){if(review?.arrangement && review.revision===revision())schedule(review.arrangement)},
    discardSchedule,
    async saveSchedule(){
      if (!open()) return
      const other=review?.arrangement && review.proposals?.length ? review : null
      if (await editorTime?.save(false) && open() && other && other.revision+1===revision()) {
        review={proposals:other.proposals,revision:revision()}
        suggestions()
      }
    },
    clearSchedule(){if(open())return editorTime?.save(true)},
    addMemory:()=>editor(), editMemory:editor, forgetMemory:remove,
    confirmForget:id=>commit([{op:'delete',id}],snapshot.revision),
    storeMemory(id) {
      const text = $('memoryText').value.trim()
      if (!text) { $('journalError').textContent='先写下想保留的话。'; return $('memoryText').focus() }
      return commit([id ? {op:'correct',id,text} : {op:'add',item:{
        language:language(),kind:$('kind').value,text,scope:$('shareMemory').checked?'all':'language'
      }}],snapshot.revision)
    },
    reflect,
    discardReview() { invalidate(); reviewed = true; ui.close() },
    acceptReview() {
      if (!review?.proposals) return
      const changes = [...document.querySelectorAll('input[name=proposal]:checked')].map(el=>{
        const {item,replaceId} = review.proposals[Number(el.value)]
        return replaceId ? {op:'replace',id:replaceId,item} : {op:'add',item}
      })
      if (!changes.length) { $('journalError').textContent = '请选择要记住的内容，或点「这次不保存」。'; return }
      return commit(changes,review.revision)
    }
  }
  $('sheet').addEventListener('change',e=>{
    if (e.target.id==='privateLesson') {
      setPaused(e.target.checked)
      if (open()) journal()
      else if ($('privacyHint')) $('privacyHint').textContent = privacyHint(applicable().length)
    }
    if (e.target.id==='autoReflect') {
      automatic = e.target.checked
      try { localStorage.setItem(prefix+'reflect',automatic?'yes':'no') } catch { $('journalError').textContent='偏好仅在本页生效。' }
    }
  })
  return {
    saveObservation:(item,revision)=>commit([{op:'add',item}],revision),
    actions,reload,reset,invalidate,revision,option,reviewLink,borrowMethod,
    dayKey:()=>snapshot?.priority?.today?.day===localDay() && snapshot.priority.languages.includes(language()) ?
      snapshot.priority.today.day:undefined,
    timeLink:()=>snapshot?.priority?.today?.day===localDay() && snapshot.priority.languages.includes(language()) ?
      button('recapTime','更新用时','','clock'):'',
    label:()=>paused?'本次不记':applicable().length?'记忆 · '+applicable().length:'教师记忆',
    onRecap() { if (automatic && lesson().intent!=='free' && !review && !reviewed && canReview()) reflect(!!$('courseStatus')) }
  }
}
