// Budget is a learner-confirmed snapshot, not a running lesson timer.
export function localDay(zone,now=new Date()) {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(now)
}

export function scheduleEditor({show,button,esc,revision,language,choices,priority,draft,commit}) {
  const $=id=>document.getElementById(id)
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
  const day=localDay(zone)
  const current=priority?.today?.day===day?priority.today:null
  const today=draft?.day===day?draft:current
  const languages=new Set(draft?.languages || priority?.languages || [language])
  const names=new Set([...languages,language,...choices])
  const rule=draft?.text || priority?.text || ''
  const amount=(id,label,value)=>'<label>'+label+'<input id="'+id+'" type="number" inputmode="numeric" min="0" max="1440" step="1" placeholder="—" value="'+esc(value??'')+'"></label>'
  const choice=name=>'<button type="button" aria-pressed="'+languages.has(name)+'" data-lang="'+esc(name)+'">'+esc(name)+'</button>'
  const edit=!!priority
  show('时间安排','<div id="schedule">'+
    (draft?'<p class="time-quote">'+esc(draft.evidence)+'</p>':'')+
    '<label for="timeBudget">最近想怎么学？</label>'+
    '<textarea id="timeBudget" maxlength="300" placeholder="这周多练日语，英语偶尔聊聊。" dir="auto">'+esc(rule)+'</textarea>'+
    '<div id="priorityLanguages" role="group" aria-label="共用这份安排">'+[...names].map(choice).join('')+
    '<input id="moreLanguage" aria-label="添加语言" autocomplete="off" maxlength="100" placeholder="＋ 其他"></div>'+
    '<div class="time-line"><span>今天 · 分钟</span><output id="availableTime" for="totalMinutes spentMinutes"></output></div>'+
    '<div class="time-fields">'+amount('totalMinutes','一共',today?.minutes)+amount('spentMinutes','已练',today?.spent)+'</div>'+
    button('saveSchedule',draft && edit?'更新安排':'保存','primary','check')+
    (draft?button('discardSchedule','这次不记','journal-link'):
      (edit?button('clearSchedule','移除安排','journal-link'):'')+button('journal','返回','journal-link'))+'</div>')
  const group=$('priorityLanguages'),other=$('moreLanguage')
  group.addEventListener('click',e=>{
    const option=e.target.closest('button[data-lang]')
    if(!option)return
    const name=option.dataset.lang
    if(languages.has(name))languages.delete(name)
    else languages.add(name)
    option.setAttribute('aria-pressed',languages.has(name))
  })
  function addLanguage() {
    const name=other.value.trim()
    if (!name) return
    if (!names.has(name)) {
      names.add(name)
      other.insertAdjacentHTML('beforebegin',choice(name))
    }
    languages.add(name)
    const option=[...group.querySelectorAll('button')].find(b=>b.dataset.lang===name)
    option.setAttribute('aria-pressed','true')
    other.value=''
  }
  other.addEventListener('keydown',event=>{
    if(event.key==='Enter' && !event.isComposing) {
      event.preventDefault()
      addLanguage()
    }
  })
  const total=$('totalMinutes'),spent=$('spentMinutes')
  function display() {
    const known=total.validity.valid && spent.validity.valid && total.value!=='' && spent.value!==''
    $('availableTime').textContent=known?'还剩 '+Math.max(0,total.valueAsNumber-spent.valueAsNumber)+' 分钟':''
  }
  for (const input of [total,spent]) input.addEventListener('input',display)
  display()
  const form=$('schedule')
  function error(message,node) {
    $('journalError').textContent=message
    node.focus()
  }
  return {
    save(clear) {
      if (!form.isConnected) return
      if (clear) return commit([{op:'prioritize',languages:[],text:''}],revision)
      addLanguage()
      const text=$('timeBudget').value.trim()
      if (!languages.size) return error('选一门语言。',group.firstElementChild)
      for (const input of [total,spent]) if(!input.validity.valid)return error('请填 0 到 1440 之间的整数。',input)
      if (total.value==='' && spent.value!=='')return error('今天一共有多少分钟？',total)
      if (!text && total.value==='')return error('写下安排，或填今天的时间。',$('timeBudget'))
      if (total.value!=='' && localDay(zone)!==day)return error('已跨天，请重新打开。',total)
      const today=total.value!=='' && {day,zone,minutes:total.valueAsNumber,...spent.value!=='' && {spent:spent.valueAsNumber}}
      return commit([{op:'prioritize',text,languages:[...languages],...today && {today}}],revision)
    }
  }
}
