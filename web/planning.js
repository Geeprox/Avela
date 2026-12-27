import {journeyView,journalSource,classroomPairs} from './journey.js'
import {revisitBasis} from './evidence.js'

const $ = id=>document.getElementById(id)
const reviewInterval=1800
const signature=({language,memoryRevision,messages,comparison,studyId,stopComparison,intent,goal})=>
  JSON.stringify([language,memoryRevision,messages.filter(m=>m.role==='user'),comparison,studyId,stopComparison,intent,goal])
const allowed=({intent,stopComparison})=>intent!=='free' && !stopComparison
const studyActions={proposed:['accept','discard'],active:['save','pause','discard'],paused:['resume','discard']}
export function createPlanning({ui,person,api,lesson,firstReview,ready,busy,receipt,stage,reload,begin,refreshHome}) {
  const {sheet,esc,button,notice,close}=ui
  const channel=person && typeof BroadcastChannel==='function' ? new BroadcastChannel('avela.plan.'+person.id) : null
  let record,task,retry,unchanged=false,processed='',issue='',generation=0,tab='plan',poll
  const queued=[]
  let view='today'
  let archive,selection,drawnRevision,receiptText=''
  const visible=()=> $('sheet').open && $('sheet').dataset.panel==='journey'
  const panel=html=>sheet(tab==='profile'?'我的能力':'学习旅程',html,'journey')
  const error=err=>err.safeMessage || '未能取得最新进度，请重试。'
  const link=()=>button('plan','学习旅程','row','spark')
  const active=()=>person && record && record.language===lesson().language && lesson().memoryRevision!==null
  const current=()=>active()?record:null
  const read=(language,signal)=>api('plan/read',{language},signal)
  function notify() {
    refreshHome()
    if ($('courseStatus')) $('courseStatus').innerHTML=summary()
  }
  function announce() {
    if (record) channel?.postMessage({language:record.language,version:record.version})
  }
  function canRetry(input) {
    return retry && retry.version===current()?.version && input.intent==='learn' &&
      retry.key===signature(input) && (retry.first ? firstReview?.() : record.automatic)
  }
  function unconfirmed() {
    return '<p class="alert" role="alert">还没收到整理结果。</p>'+button('checkReview','核对进度')+button('cancelPlan','停止整理')
  }
  function summary() {
    const input=lesson()
    if (!person || input.memoryRevision===null || input.intent==='free') return ''
    if (!input.messages.some(m=>m.role==='user' && m.text.trim()))
      return ''
    if (task?.check) return unconfirmed()
    if (task || record?.review?.state==='working') return '<div class="course-note" role="status">Elena 正在整理反馈…</div>'+
      (!task || task.background?button('cancelPlan','停止整理'):'')
    if (canRetry(input)) return '<p class="alert">'+esc(issue)+'</p>'+button('retryReview','再试一次')
    if (issue) return '<p class="alert">'+esc(issue)+'</p>'+button('evaluate','重新评估')
    const progress=current()
    const p=progress?.plan
    const proposal=input.comparison && allowed(input) && progress?.study?.status==='proposed' ?
      button('reviewStudy','看看练法提议','j-switch','lines') : ''
    if (processed!==signature(input)) return button('evaluate','请 Elena 回顾','row','spark')+proposal
    if (unchanged || !p) return proposal
    const here=item=>input.messages.some(m=>m.role==='user' && m.turnId && m.turnId===item.provenance.id)
    const basis=revisitBasis(p)
    const detail=button('profile','能力与依据','j-switch','lines')+proposal
    function note(title,lines,next) {
      return '<section class="course-note"><h3>'+esc(title)+'</h3>'+
        lines.map(line=>'<p>'+esc(line)+'</p>').join('')+
        (next?'<small>'+esc(next)+'</small>':'')+'</section>'+detail
    }
    if (p.assessment) return note('Elena',[p.assessment],p.today?.activity && '下次　'+p.today.activity)
    if (basis && here(basis)) return note(basis.basis==='self'?'你告诉我的':'课堂表现',
      [basis.finding],'下次　'+p.revisit.question)
    const pair=classroomPairs(progress).find(x=>x.sameLesson && here(x.before) && here(x.after))
    return pair ? note(pair.after.skill,[pair.before.finding,pair.after.finding]) : proposal
  }
  function draw(problem=issue) {
    if (task?.study) return panel('<p role="status">正在更新比较…</p>')
    if (task?.check) return panel(unconfirmed())
    if (task || record?.review?.state==='working') return panel('<p role="status">'+(task && !task.design?'正在更新…':'Elena 正在备课…')+'</p>'+
      button('cancelPlan',task && !task.background?'停止等待':'停止整理'))
    if (!active()) return panel('<p>暂未使用个人记录。</p>'+button('journal','教师记忆'))
    drawnRevision=lesson().memoryRevision
    const report=journeyView({record,person,tab,esc,button,busy:busy(),archive,canCompare:allowed(lesson())})
    const message=problem?'<p class="alert" role="alert">'+esc(problem)+'</p>':
      receiptText ? '<p class="sub" role="status">'+esc(receiptText)+'</p>' : ''
    if (tab==='profile') return panel(message+report)
    if (busy()) {panel(message+report);showView(view);return}
    const p=record.plan
    panel(message+report+'<section id="coursePrefs" data-view="course" class="plan-block preferences">'+
      (p?button('transfer','换个话题试试','row','frame'):'')+
      '<label for="brief">学习目标</label>'+
      '<textarea id="brief" maxlength="1200" placeholder="比如，能和邻居聊聊周末">'+esc(record.brief)+'</textarea>'+
      (p?'<p class="sub">更改目标会撤下原计划。</p>':'')+
      '<label class="private-option"><input role="switch" id="adapt" type="checkbox" '+(record.automatic?'checked':'')+'>课后自动调整课程</label>'+
      button('savePlan','保存','primary')+
      (allowed(lesson()) && (!record.study || record.study.status==='active') ?
        button('beginClass',record.study?'继续比较练法':'比较练法','row','','methods'):'')+
      button('designPlan',ready()?(p?'重新备课':'请 Elena 备课'):'保存并连接 OpenAI')+
      (record.brief||p||record.automatic||record.version?button('forgetPlan','清除本语言的记录与课程'):'')+'</section>')
    showView(view)
  }
  function showView(next) {
    const inside=$('inside')
    if(!inside?.querySelector || tab!=='plan')return
    const buttons=inside.querySelectorAll('.j-link')
    if(!buttons.length)return
    view=[...buttons].some(b=>b.dataset.value===next)?next:'today'
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.value===view))
    for(const el of inside.querySelectorAll('[data-view],.j-today,.j-welcome'))
      el.hidden=(el.dataset.view||'today')!==view
    $('sheet').scrollTop=0
  }
  function clearHistory() {
    archive=selection=null
    receiptText=''
  }
  function cancel({leaving=false,explicit=false}={}) {
    clearTimeout(poll)
    ++generation
    clearHistory()
    if (visible()) panel('<p>个人记录已关闭。</p>')
    const operation=task?.background ? task.operation : explicit && record?.review?.operation
    if (!leaving && operation) {
      api('plan/cancel',{language:task?.language ?? record.language,operation}).then(()=>{
        if (explicit) sync()
      }).catch(()=>notice('未确认停止，请核对最新进度。'))
    }
    if (!leaving || !task?.background) task?.controller.abort()
    task?.check?.()
    task=record=null
    retry=null
    issue=processed=''
    queued.length=0
  }
  async function sync() {
    if (!person || task) return
    clearTimeout(poll)
    if ((archive || selection) && visible()) panel('<p role="status">正在读取进度…</p>')
    clearHistory()
    const stamp=++generation
    const {language,memoryRevision}=lesson()
    if (memoryRevision===null) {
      record=null
      notify()
      if (visible()) draw()
      return
    }
    try {
      const data=await read(language)
      if (stamp!==generation || language!==lesson().language || memoryRevision!==lesson().memoryRevision) return
      record=data
      if (data.review?.state==='working') poll=setTimeout(sync,reviewInterval)
      else if (data.review?.state==='failed') issue='上次整理没有完成，原有进度已保留。'
      notify()
      if (visible()) draw()
    } catch(err) {
      if (stamp!==generation) return
      record=null
      notify()
      if (visible()) panel('<p class="alert">'+esc(error(err))+'</p>'+link())
    }
  }
  if (channel) channel.onmessage=e=>{
    if (e.data.language!==lesson().language || e.data.version===record?.version) return
    cancel()
    ui.resetScene()
    sync()
  }
  async function open(page='plan',restoreView='today') {
    tab=page
    view=restoreView
    clearHistory()
    if (!person) return panel(button('learners','进入个人档案','primary'))
    if (task) return draw()
    panel('<p>正在读取进度…</p>')
    await sync()
  }
  const canEdit=page=>visible() && tab===page && !task && !busy() && active() && drawnRevision===lesson().memoryRevision
  const inProfile=()=>canEdit('profile')
  function revealStudy() {
    showView('study')
    $('inside')?.querySelector?.('.j-link[data-value="study"]')?.focus()
  }
  function discardStudy(id) {
    if (!canEdit('plan') || !id || record.study?.id!==id) return
    selection={id,op:'discardStudy'}
    const proposed=record.study.status==='proposed'
    const title=proposed?'不参加这次比较？':'删除这次比较？'
    const explanation=proposed?'不影响正常上课。':
      '将删除这份比较和换题记录。原来的课堂表现仍保留在学习记录里。'
    panel('<div class="journey"><h3>'+title+'</h3><p><bdi>'+esc(record.study.question)+'</bdi></p><p>'+explanation+'</p>'+
      '<div class="j-actions">'+button('confirmDiscardStudy',proposed?'不参加':'确认删除','outline','',id)+
      button('cancelDiscardStudy','取消','primary')+'</div></div>')
    $('inside')?.querySelector('[data-act=cancelDiscardStudy]')?.focus()
  }
  function manageStudy(action,id) {
    if (!canEdit('plan') || !id || record.study?.id!==id) return
    if (action==='discard' && (selection?.op!=='discardStudy' || selection.id!==id)) return
    return changeStudy(action,{},true)
  }
  async function changeStudy(action,extra={},managed=false) {
    const initial=current()
    const study=initial?.study
    if (!study || !Object.hasOwn(studyActions,study.status) || !studyActions[study.status].includes(action)) return false
    if (!allowed(lesson()) && action!=='pause' && action!=='discard') return false
    const {language,version}=initial
    const {memoryRevision}=lesson()
    if (extra.studyId!==undefined && extra.studyId!==study.id || extra.version!==undefined && extra.version!==version) return false
    if (action==='save' && (!extra.receipt || !extra.studyId || extra.version===undefined)) return false
    if (action!=='pause' && (busy() || initial.review?.state==='working')) return false
    if (task) {
      if (action!=='pause' || !task.background) return false
      task.controller.abort()
      queued.length=0
    }
    clearTimeout(poll)
    const controller=new AbortController()
    task={controller,language,study:true}
    const stamp=++generation
    const wasVisible=visible()
    const activeRequest=()=>stamp===generation && !controller.signal.aborted &&
      memoryRevision===lesson().memoryRevision && language===lesson().language
    let problem
    const input={language,version,memoryRevision,studyId:study.id,action}
    if (action==='save') {
      input.receipt=extra.receipt
      input.material=extra.material
      if (extra.note!==undefined) input.note=extra.note
    }
    if (managed) {
      clearHistory()
      draw()
    }
    try {
      const next=await api('plan/study',input,controller.signal)
      if (!activeRequest() || record!==initial) return false
      if (next.language!==language || next.version!==version+1) throw {status:409}
      record=next
      announce()
      if (managed && action==='discard') receiptText=study.status==='proposed'?'已跳过。':'已删除这次比较。'
      return true
    } catch(err) {
      if (!activeRequest() || record!==initial) return false
      problem=error(err)
      if (err.status===409) record=null
      return false
    } finally {
      if (task?.controller===controller) {
        task=null
        if (!activeRequest()) {
          if (initial===record) record=null
        } else if (managed || (!wasVisible && visible())) {
          notify()
          if (!record) {
            await reload()
            if (stamp===generation) await sync()
            if (problem && visible()) notice(problem)
          } else if (visible()) {
            draw(problem)
            if (managed) revealStudy()
          }
        }
      }
    }
  }
  async function showHistory(trail=[undefined]) {
    if (!inProfile()) return
    const {language,version}=record
    const {memoryRevision}=lesson()
    const stamp=++generation
    const before=trail.at(-1)
    const valid=()=>stamp===generation && inProfile() && memoryRevision===lesson().memoryRevision &&
      record.version===version && record.language===language
    clearHistory()
    panel('<p role="status">正在读取记录…</p>')
    try {
      const page=await api('plan/history',{language,memoryRevision,version,...before!=null && {before}})
      if (!valid()) return
      if (page.version!==version) return sync()
      archive={items:page.items,before:page.before,trail}
      draw()
    } catch(err) {
      if (!valid()) return
      if (err.status===409) {
        await reload()
        if (valid()) return sync()
        return
      }
      panel('<p class="alert" role="alert">'+esc(error(err))+'</p>'+button('profile','返回我的能力'))
    }
  }
  function editEvidence(id,op) {
    if (!inProfile() || !id) return
    const items=archive?.items ?? [...classroomPairs(record).flatMap(({before,after})=>[before,after]),...(record.plan?.profile||[])]
    const item=items.find(f=>f.provenance?.id===id)
    if (!item || journalSource(item.provenance)) return
    selection={id,op}
    const date=new Date(item.provenance.at)
    const at=Number.isFinite(date.valueOf())?' · '+date.toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}):''
    const preview='<div class="j-selection"><small><bdi>'+esc(item.skill)+'</bdi>'+at+'</small><p><bdi>'+esc(item.finding)+'</bdi></p></div>'
    const correcting=op==='amend'
    const prompt=correcting ?
      '<label for="evidenceCorrection">当时的情况是怎样的？</label><textarea id="evidenceCorrection" maxlength="600" required '+
        'placeholder="比如，我是看着译文念的。"></textarea>' : '<h3>撤回这条依据？</h3>'
    const effect=correcting ? '你的说明将替换这条记录，标为本人更正。' : ''
    const confirm=correcting ? button('confirmCorrection','确认更正','primary','',id) : button('confirmRetract','确认撤回','outline','',id)
    panel('<div class="journey">'+preview+prompt+
      '<p>'+effect+'当前课程和相关判断会一并撤下，学习目标、其他记录和教师记忆会保留。</p>'+
      '<div class="j-actions">'+confirm+button('cancelEvidence','取消',correcting?'outline':'primary')+'</div></div>')
    if (correcting) $('evidenceCorrection')?.focus()
  }
  function confirmEvidence(id,op) {
    if (!inProfile() || !selection || selection.id!==id || selection.op!==op) return
    let correction
    if (op==='amend') {
      const field=$('evidenceCorrection')
      correction=field.value.trim()
      if (!correction || correction.length>600) {
        if (!correction) field.value=''
        field.focus()
        field.reportValidity()
        return
      }
    }
    return run(op,{evidenceId:id,correction})
  }
  function cancelEvidence() {
    if (!inProfile() || !selection) return
    const {op,id}=selection
    selection=null
    draw()
    const action=op==='amend'?'editEvidence':'retract'
    const buttons=$('inside')?.querySelectorAll('[data-act="'+action+'"]') ?? []
    const target=Array.from(buttons).find(node=>node.dataset.value===id)
    target?.focus()
  }
  async function configure(automatic) {
    if (!active()) throw {safeMessage:'进度已变化，请先回到今日课堂。'}
    const {language,version,brief}=record
    const defer=automatic && version===0
    if (task && !(task.background && (record.automatic===automatic || defer))) throw {safeMessage:'上节课还在整理，请稍后再试。'}
    const {memoryRevision}=lesson()
    const stamp=++generation
    clearHistory()
    if (!defer && (!version || automatic!==record.automatic)) {
      const next=await api('plan/save',{language,memoryRevision,version,brief,automatic})
      if (stamp!==generation) throw {safeMessage:'请重新打开课堂。'}
      record=next
      announce()
    }
    processed=issue=''
    retry=null
    return defer
  }
  async function recover(job,query,failure) {
    const {signal}=job.controller
    const {version,operation}=query
    while (job===task && !signal.aborted) {
      let state
      try {
        state=await api('plan/read',query,signal)
      } catch(err) {
        if (signal.aborted || err.status && err.status<500) throw err
      }
      if (job!==task || signal.aborted) return
      if (state) {
        const {review,...saved}=state
        const committed=saved.version===version+1 && [saved.plan,saved.study].some(
          item=>item?.operation===operation && item.fromVersion===version)
        if (committed) return {record:saved}
        if (saved.version!==version) throw {status:409,safeMessage:'进度已更新，请重新打开。'}
        if (review?.operation===operation) {
          if (review.state==='failed') {
            job.failed=true
            throw failure
          }
          if (review.state==='cancelled') queued.length=0
          if (review.state==='unchanged' || review.state==='cancelled') return {record:saved}
          if (review.state==='working') {
            await new Promise(done=>setTimeout(done,reviewInterval))
            continue
          }
        }
      }
      await new Promise(done=>{
        job.check=done
        notify()
        if (visible()) draw()
      })
      delete job.check
      if (task===job) {
        notify()
        if (visible()) draw()
      }
    }
  }
  async function run(op,{evidenceId,correction,review}={}) {
    const auto=!!review
    if (task || (!auto && busy()) || !person) return
    const input=review ?? lesson()
    if (input.memoryRevision===null) return
    if (auto && (!ready() || processed===signature(input))) return
    if (!auto && !active()) return open()
    const controller=new AbortController()
    const signal=controller.signal
    const initial=record
    const settings=visible() && $('brief') && !auto && op!=='forget' ? {brief:$('brief').value.trim(),automatic:$('adapt').checked} : null
    if (op==='design' && visible() && input.intent==='free') {
      input.intent='learn'
      input.messages=[]
      input.goal=''
    }
    if (op==='correct') {
      input.intent='learn'
      input.messages=[]
      const correction=$('correction').value.trim()
      if (!correction) return $('correction').focus()
      input.goal='我想更正上次的判断。'+correction
    }
    const background=auto && input.intent==='learn' && input.messages.some(m=>m.role==='user')
    task={controller,key:signature(input),design:op==='design' || op==='correct',background,language:input.language,comparison:input.comparison}
    retry=null
    issue=''
    clearHistory()
    ++generation
    if (!auto) draw()
    notify()
    try {
      const {language,memoryRevision}=input
      let previous=initial ?? await read(language,signal)
      if (signal.aborted) return
      const first=auto && previous.version===0 && input.firstReview===true
      if (auto && (!previous.automatic && !first || initial && previous.version!==initial.version)) return
      if (settings && (settings.brief!==previous.brief || settings.automatic!==previous.automatic)) {
        previous=await api('plan/save',{...settings,language,memoryRevision,version:previous.version},signal)
        if (signal.aborted) return
        record=previous
        announce()
        if (settings.brief!==initial.brief) {processed='';ui.resetScene();input.messages=[]}
      }
      if (signal.aborted) return
      record=previous
      if (op==='forget' || op==='retract' || op==='amend') {
        const route=op==='amend'?'plan/correct':'plan/'+op
        const blank=await api(route,{language,memoryRevision,version:previous.version,evidenceId,...correction && {correction}},signal)
        if (signal.aborted) return
        const latest=lesson()
        if (language!==latest.language || memoryRevision!==latest.memoryRevision) {
          record=null
          return
        }
        record=blank
        ui.resetScene()
        processed=''
        if (op!=='forget') receiptText=op==='amend'?'已保存你的更正。':'已撤回这条依据。'
        announce()
      } else if (task.design) {
        const operation=crypto.randomUUID()
        task.operation=operation
        let result
        try {
          result=await api('plan',{...input,firstReview:first||undefined,version:previous.version,auto,operation,background},signal)
        } catch(err) {
          if (signal.aborted || task?.controller!==controller || err.status===409) throw err
          if (background) {
            result=await recover(task,{language,operation,version:previous.version,memoryRevision},err)
          } else {
            if (err.status && err.status<500) throw err
            const current=await read(language,signal)
            if (![current.plan,current.study].some(item=>item?.operation===operation && item.fromVersion===previous.version)) throw err
            result={record:current}
          }
        }
        if (signal.aborted || task?.controller!==controller) return
        record=result.record
        processed=signature(input)
        unchanged=record.version===previous.version
        if (unchanged) return
        if (op==='correct') ui.resetScene()
        announce()
        if (result.usage) receipt({title:'能力评估与备课',usage:result.usage})
        if (!queued.length && !$('sheet').open) notice('下一课已就绪。')
      } else if (op==='connect') ui.settings()
      else {close();notice('已保存目标和偏好。')}
    } catch(err) {
      if (signal.aborted || task?.controller!==controller) return
      issue=error(err)
      if (background && task.failed && task.key===signature(lesson()))
        retry={key:task.key,version:record.version,first:record.version===0 && input.firstReview===true}
      if (err.status===409) {queued.length=0;record=null;await reload()}
      if (!$('sheet').open) notice('课程未更新。'+issue)
    } finally {
      if (task?.controller===controller) {
        task=null
        notify()
        if (visible()) {
          if (record) draw()
          else if (issue) panel('<p class="alert">'+esc(issue)+'</p>'+link())
          else open(tab,view)
        }
        continueReviews()
      }
    }
  }
  function continueReviews() {
    if (task || !queued.length) return
    const here=lesson()
    while (queued.length) {
      const {key,input}=queued.shift()
      if (!ready() || !current() || key===processed || input.language!==here.language ||
          input.memoryRevision!==here.memoryRevision) continue
      if (!record.automatic && !(record.version===0 && input.firstReview)) continue
      return run('design',{review:input})
    }
  }
  function afterLesson(saved=false) {
    const input=lesson()
    if (!person || !ready() || busy() || input.memoryRevision===null || input.intent==='free') return
    if (!saved && !input.messages.some(m=>m.role==='user' && m.text.trim())) return
    const key=signature(input)
    if (key===processed || retry?.key===key || task?.key===key || queued.some(q=>q.key===key)) return
    const first=input.intent==='learn' && record?.version===0 && firstReview?.() && input.messages.some(m=>m.role==='user')
    if (!current()?.automatic && !first) return
    queued.push({key,input:first?{...input,firstReview:true}:input})
    continueReviews()
  }
  return {
    link,cancel,detach:()=>cancel({leaving:true}),afterLesson,current,configure,changeStudy,sync,summary,pending:()=>!!task && !task.background,
    cancelProposal() {
      if (!task?.comparison && record?.review?.state!=='working') return
      const remote=task?.background && task.operation || record?.review?.operation
      cancel({explicit:true})
      if (!remote) sync()
    },
    actions:{
      journeyPage:showView,plan:()=>open(),profile:()=>open('profile'),async beginClass(value) {
        if (visible() && $('brief') && record && ($('brief').value.trim()!==record.brief || $('adapt').checked!==record.automatic)) {
          await run('save')
          if (issue || !record || visible()) return
        }
        return begin(value==='methods')
      },
      evaluate:()=>{if (!ready()) return ui.settings();tab='plan';run('design')},
      checkReview:()=>task?.check?.(),
      retryReview() {
        const input=lesson()
        if (busy() || task || !canRetry(input)) return
        if (!ready()) return ui.settings()
        return run('design',{review:{...input,firstReview:retry.first}})
      },
      savePlan:()=>run('save'),designPlan:()=>run(ready()?'design':'connect'),
      correctProfile:()=>panel('<label for="correction">哪里不准确？</label><textarea id="correction" maxlength="900" placeholder="比如，我听懂了，只是担心追问太私人。"></textarea>'+
        button('submitCorrection','按说明调整课程','primary')+button('profile','返回')),
      submitCorrection:()=>ready()?run('correct'):ui.settings(),
      async reviewStudy() {
        if (!allowed(lesson())) return
        await open()
        if (canEdit('plan')) revealStudy()
      },
      acceptStudy:id=>manageStudy('accept',id),pauseStudy:id=>manageStudy('pause',id),
      resumeStudy:id=>manageStudy('resume',id),discardStudy,
      confirmDiscardStudy:id=>manageStudy('discard',id),
      cancelDiscardStudy() {
        if (!canEdit('plan') || selection?.op!=='discardStudy') return
        selection=null
        draw()
        revealStudy()
      },
      evidenceHistory:()=>showHistory(),
      earlierEvidence:()=>archive?.before!=null && showHistory([...archive.trail,archive.before]),
      laterEvidence:()=>archive?.trail.length>1 && showHistory(archive.trail.slice(0,-1)),
      editEvidence:id=>editEvidence(id,'amend'),retract:id=>editEvidence(id,'retract'),
      cancelEvidence,
      confirmCorrection:id=>confirmEvidence(id,'amend'),confirmRetract:id=>confirmEvidence(id,'retract'),
      forgetPlan:()=>panel('<p>清除'+esc(record.language)+'的能力记录、目标和计划，并关闭自动调整？教师记忆会保留。</p>'+
        button('confirmForgetPlan','确认清除')+button('plan','取消','primary')),
      confirmForgetPlan:()=>run('forget'),cancelPlan:()=>{
        const input=signature(lesson())
        const remote=task?.background && task.operation || record?.review?.operation
        cancel({explicit:true})
        processed=input
        if (!remote) sync()
        if (visible()) close()
        notify()
      },
      planScene:()=>{if (record?.plan?.scene && active()) stage(record.plan.scene)}
    }
  }
}
