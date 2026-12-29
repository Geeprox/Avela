import {createPartner} from './partner.js'
import {liveVoices} from './live-voices.js'
const $ = id => document.getElementById(id)
const findings = {
  independent:'本次独立完成', prompted:'有提示后完成', imitated:'跟读或复述',
  unobserved:'这次还看不出来', invalid:'这次不作判断',notYet:'这次还差一点'
}
const supports = {
  none:'自己回答', prompted:'借助了提示', imitated:'跟读或照着示范说',
  noOpportunity:'没有合适的表达机会', transcript:'转写有误', interrupted:'被打断了，没说完'
}

export function createTransfer({api,ui,context,ready,busy,receipt,save,progress,saveStudy,caption}) {
  const {sheet,button,esc,close,notice} = ui
  const panel = $('sheet')
  const open = () => panel.open && panel.dataset.panel === 'transfer'
  const skip = () => button('skipTransfer','跳过，回到课堂','transfer-skip')
  const show = (title,html) => sheet(title,html,'transfer')
  let trial = null
  const partner=createPartner({api,ui,receipt,caption})
  function meet(task,options={}) {
    if(busy() || !ready())return
    const {language,memoryRevision,intent,messages}=context()
    const same=()=>{
      const now=context()
      return now.language===language && now.memoryRevision===memoryRevision && now.intent===intent && !busy()
    }
    const voices=liveVoices.filter(v=>v.group===language)
    const voice=task.voice || voices[Math.floor(Math.random()*voices.length)]?.id || 'marin'
    const {support='none',shownHint=false,answer}=options
    const study=options.study===true
    partner.open({task:{...task,voice},language,answer,study,
      ...!study && {handoff:options.handoff,share:options.share},
      release(){if(study && trial===options && trial.stage==='answer')trial=null},
      async review(turns,signal,privateSession,elapsed) {
        if(!same())throw new Error()
        if(study) {
          if(privateSession || trial!==options || !current())throw new Error()
          const {version,studyId,sourceId}=options.lesson
          const result=await api('transfer',{language,version,studyId,sourceId,challenge:options.challenge,
            memoryRevision,intent:'learn',comparison:true,phase:'assess',support,turns,elapsedMs:options.elapsedMs+elapsed},signal)
          if(signal.aborted || trial!==options)return
          if(!same() || !current())return invalidate()
          if(result.usage)receipt({title:'交流回顾',usage:result.usage})
          options.answer=''
          options.result=result
          options.stage='result'
          partner.stop()
          return studyOutcome()
        }
        const result=await api('transfer',{phase:'assess',language,task,turns,support,shownHint,
          elapsedMs:0,intent,memoryRevision:privateSession?null:memoryRevision,messages:privateSession?[]:messages},signal)
        if(!same())throw new Error()
        return result
      },
      save:memoryRevision==null || intent==='free' ? null : item=>same() && save(item,memoryRevision)})
  }

  // 只累计题目在前台可见的作答用时，排除生成、评估和离开页面的时间。
  function pause() {
    if (trial?.started != null) {
      trial.elapsedMs += Math.round(performance.now()-trial.started)
      trial.started = null
    }
  }
  function resume() {
    if (trial?.stage==='answer' && trial.started == null && open() && !document.hidden)
      trial.started = performance.now()
  }
  document.addEventListener('visibilitychange',()=>document.hidden ? pause() : resume())
  panel.addEventListener('close',()=>{ if (!open()) pause() })
  panel.addEventListener('input',event=>{
    if (!open() || trial?.stage!=='answer') return
    if (event.target.id==='transferAnswer') trial.answer = event.target.value
    if (event.target.id==='transferSupport') trial.support = event.target.value
  })

  function invalidate() {
    partner.stop()
    if(panel.open && ['partner','guestReview'].includes(panel.dataset.panel)) close()
    trial?.controller?.abort()
    trial = null
    if (open()) close()
  }

  function current() {
    if (!trial || busy()) return false
    const {language,goal,scene,memoryRevision} = context()
    const start = trial.lesson
    if (trial.study) {
      const latest=progress()
      if (latest?.study?.id!==start.studyId || latest.version!==start.version || latest.study.status!=='active') return false
    }
    return language === start.language && goal === start.goal && scene === start.scene &&
      memoryRevision === start.memoryRevision
  }

  function intro() {
    const lesson = context()
    const memory = lesson.memoryRevision == null ? '本次不使用或保存教师记忆。' : '确认后才保存。'
    show('换个话题',
      '<div class="transfer-lead"><small>'+esc(lesson.language)+' · 文字练习</small>'+
      '<p>你会怎么回应？</p></div>'+
      '<p class="sub">'+memory+'</p>'+
      (ready() ? button('prepareTransfer','开始练习','primary','spark') : button('settings','配置 OpenAI','primary','tune'))+
      skip())
  }

  function quote({partner,place,opening}) {
    const letter=/[\r\n]/.test(opening) || opening.length>120
    return '<div class="transfer-lead'+(letter?' transfer-letter':'')+'"><small>'+esc(place)+' · '+esc(partner)+'</small>'+
      '<p dir="auto">'+esc(opening)+'</p></div>'
  }

  function answer() {
    const {task,shownHint,support} = trial
    const options = Object.entries(supports).filter(([id])=>!shownHint || id!=='none')
      .map(([id,label])=>'<option value="'+id+'" '+(id===support?'selected':'')+'>'+label+'</option>').join('')
    show('你会怎么回应？',
      quote(task)+
      '<div class="transfer-intent"><p>'+esc(task.skill)+'</p>'+
      (shownHint ? '' : button('hintTransfer','给个提示','','spark'))+'</div>'+
      (shownHint ? '<p class="transfer-help" role="status">'+esc(task.hint)+'</p>' : '')+
      '<textarea id="transferAnswer" maxlength="240" dir="auto" aria-label="你的回答" placeholder="用'+esc(trial.lesson.language)+'回复">'+esc(trial.answer)+'</textarea>'+
      '<label class="sub" for="transferSupport">用了什么帮助？</label>'+
      '<select id="transferSupport">'+options+'</select>'+
      '<p id="trialAlert" class="alert" role="alert"></p>'+
      button('assessTransfer','看反馈','primary','send')+
      button('talkTransfer','和对方聊聊','transfer-skip','lines')+skip())
    resume()
  }

  function studyOutcome() {
    const {task,result,answer}=trial
    show(result.status==='independent'?'这次的回应':findings[result.status],
      quote(task)+(answer?'<p class="transfer-reply" dir="auto">'+esc(answer)+'</p>':'')+
      '<p>'+esc(result.feedback)+'</p>'+
      '<div class="transfer-summary"><label for="studyMaterial">这个话题是第一次遇见吗？</label>'+
      '<select id="studyMaterial"><option value="unsure">说不准</option>'+
      '<option value="new">新材料，没看过答案</option><option value="familiar">练过或看过类似答案</option>'+
      '<option value="interference">有额外练习或其他干扰</option></select>'+
      '<input id="studyNote" aria-label="练习感受" maxlength="200" placeholder="哪里费劲，或中间还练过什么（选填）">'+
      '<p>保存情境、帮助、用时和这次表现，不保存回答原句。</p></div>'+
      '<p id="trialAlert" class="alert" role="alert"></p>'+
      button('saveStudyResult','记入这次比较','primary','check')+
      button('skipTransfer','这次不保存','transfer-skip'))
  }

  function outcome() {
    if (trial.study) return studyOutcome()
    const {task,result,lesson} = trial
    const {status,item,feedback} = result
    const canSave = item && lesson.memoryRevision != null
    show(findings[status],quote(task)+
      (trial.answer ? '<p class="transfer-reply" dir="auto">'+esc(trial.answer)+'</p>' : '')+
      '<p>'+esc(feedback)+'</p>'+
      (item ? '<div class="transfer-summary"><small>'+(canSave?'可保存以下记录和你的原句':'仅本次查看')+'</small>'+
        '<p>'+esc(item.text)+'</p></div>' : '')+
      '<p id="trialAlert" class="alert" role="alert"></p>'+
      (canSave ? button('saveTransfer','保存到教师记忆','primary','check') : '')+
      button('prepareTransfer','换个场合再试')+
      button('skipTransfer',canSave?'这次不保存':'回到课堂','transfer-skip'))
  }

  function render() {
    if (!current()) {
      invalidate()
      return intro()
    }
    if (trial.stage==='answer') return answer()
    if (trial.stage==='result') return outcome()
    const creating = trial.phase==='scene'
    if (trial.stage==='error') {
      return show('这次没有完成','<p class="alert">'+esc(trial.error)+'</p>'+
        button('retryTransfer','重试','primary')+
        (creating?'':button('editTransfer','回到我的回答'))+skip())
    }
    show(creating?'正在准备新情境':'正在看你的回答',
      '<p role="status">'+(trial.study?'稍后可从这次练习的「换个话题试试」回来。':'正在准备，稍后可从「换一幕」回来。')+'</p>'+
      button('close','稍后再看','primary')+skip())
  }

  async function run(phase) {
    if (!current() || trial.controller || !ready()) return invalidate()
    const target = trial
    const request = new AbortController()
    target.controller = request
    target.phase = phase
    target.stage = 'waiting'
    const {task,answer,support,shownHint,elapsedMs,avoid} = target
    const extra = phase==='scene' ? {avoid} : target.study ?
      {challenge:target.challenge,answer,support,elapsedMs} : {task,answer,support,shownHint,elapsedMs}
    render()
    try {
      const result = await api('transfer',{...target.lesson,phase,...extra},request.signal)
      if (trial !== target) return
      if (!current()) return invalidate()
      if (result.usage) receipt({title:phase==='scene'?'新情境':'文字练习反馈',usage:result.usage})
      if (phase==='scene') {
        target.task = result.task
        target.challenge = result.challenge
        target.stage = 'answer'
      } else {
        target.result = result
        target.stage = 'result'
      }
    } catch (err) {
      if (trial !== target) return
      if (!current()) return invalidate()
      target.error = err.safeMessage || '网络中断，请重试。'
      target.stage = 'error'
    } finally {
      target.controller = null
    }
    if (open()) render()
    else if (!panel.open) notice(target.stage==='error'?target.error:target.study?'回到这次练习，点「换个话题试试」继续。':'点「换一幕」查看'+(phase==='scene'?'新情境。':'这次反馈。'))
  }

  const actions = {
    ...partner.actions,
    talkTransfer() {
      if(!current() || trial?.stage!=='answer' || trial.controller || !ready())return
      pause()
      const target=trial
      if(!target.study)trial=null
      meet(target.task,target)
    },
    tryStudy(sourceId) {
      const record=progress()
      const lesson=context()
      if (busy() || trial?.saving || !ready() || lesson.memoryRevision==null || lesson.intent==='free' || lesson.stopComparison ||
          record?.study?.status!=='active' || !record.study.trials.some(x=>x.sourceId===sourceId))
        return notice('请先回到个人课堂，检查本次学习偏好。')
      if (trial?.study && trial.lesson.sourceId===sourceId && current()) return render()
      invalidate()
      trial={study:true,lesson:{...lesson,intent:'learn',comparison:true,sourceId,
        version:record.version,studyId:record.study.id},answer:'',elapsedMs:0,shownHint:false,support:'none'}
      return run('scene')
    },
    async saveStudyResult() {
      if (!current() || !trial.study || trial.stage!=='result' || trial.saving || !open()) return
      const target=trial
      target.saving=true
      const {lesson:{studyId,version},result:{receipt}}=target
      const material=$('studyMaterial').value,note=$('studyNote').value
      for(const el of $('inside').querySelectorAll('button,select,input')) el.disabled=true
      try {
        if (await saveStudy({studyId,version,receipt,material,note})) {
          if (trial===target) {
            invalidate()
            notice('已记下这次尝试。')
          }
          return
        }
      } catch {}
      target.saving=false
      if (target!==trial || !open()) return
      if (!current()) {invalidate();return notice('进度已变化，请重新打开。')}
      for(const el of $('inside').querySelectorAll('button,select,input')) el.disabled=false
      $('trialAlert').textContent='尚未确认保存，请核对学习进度。'
    },
    transfer() {
      if (!busy()) render()
    },
    prepareTransfer() {
      if (busy() || !ready() || trial?.controller || trial?.saving) return
      trial = {lesson:context(),avoid:trial?.task?.opening,elapsedMs:0,shownHint:false,answer:'',support:'none'}
      return run('scene')
    },
    async hintTransfer() {
      if (!current()) return invalidate()
      if (trial.stage!=='answer' || trial.shownHint || trial.controller) return
      if (trial.study) {
        const target=trial
        const request=new AbortController()
        target.controller=request
        pause()
        try {
          const {language,version,memoryRevision,studyId,sourceId}=target.lesson
          const result=await api('plan/study',{language,version,memoryRevision,studyId,sourceId,
            intent:'learn',comparison:true,challenge:target.challenge,action:'hint'},request.signal)
          if (target!==trial || !current()) return
          target.task.hint=result.hint
        } catch {
          if (trial===target && open() && $('trialAlert')) $('trialAlert').textContent='提示还没取到，请重试。'
          return
        } finally {
          target.controller=null
          if (trial===target) resume()
        }
      }
      trial.shownHint = true
      if (trial.support==='none') trial.support = 'prompted'
      if (open()) answer()
    },
    assessTransfer() {
      if (!current()) return invalidate()
      if (trial.controller || trial.stage!=='answer') return
      trial.support = $('transferSupport').value
      trial.answer = $('transferAnswer').value.trim()
      if (!trial.answer && !['transcript','interrupted','noOpportunity'].includes(trial.support)) {
        $('trialAlert').textContent = '先写下你想说的一句，或跳过这次练习。'
        return $('transferAnswer').focus()
      }
      pause()
      return run('assess')
    },
    editTransfer() { trial.stage='answer'; render() },
    retryTransfer() { return run(trial.phase) },
    skipTransfer:invalidate,
    async saveTransfer() {
      if (!current()) return invalidate()
      if (trial.saving || !trial.result.item || trial.lesson.memoryRevision == null) return
      const target = trial
      target.saving = true
      for (const el of $('inside').querySelectorAll('button')) el.disabled = true
      try {
        if (await save(target.result.item,target.lesson.memoryRevision)) {
          if (trial === target) invalidate()
          return
        }
      } catch {}
      target.saving = false
      if (trial !== target || !open()) return
      if (!current()) return invalidate()
      outcome()
      $('trialAlert').textContent = '没有保存成功。请核对教师记忆后再试。'
    }
  }

  return {
    actions,invalidate,meet,
    link(compact=false) { return button('transfer',compact?'换一幕':'换一幕，试一句',compact?'':'outline','frame') }
  }
}
