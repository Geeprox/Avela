import {observedCue,observedOverlapAfter,revisitBasis} from './evidence.js'

const sources = {
  observed:'课堂表现',
  self:'你告诉我的',
  hypothesis:'有待验证',
  unknown:'还不了解'
}

const supports={prompted:'有提示',imitated:'跟读或模仿',independent:'独立表达',unknown:'帮助情况不明'}
const media={text:'文字',voice:'语音转写',manual:'本人填写'}
const day=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'short',day:'numeric'})
const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
const studyStates={
  proposed:{label:'待你决定',action:'acceptStudy',button:'接受提议'},
  active:{label:'已同意',action:'pauseStudy',button:'暂停比较'},
  paused:{label:'已暂停',action:'resumeStudy',button:'恢复比较'}
}
const material={new:'新材料',familiar:'见过的材料',unsure:'不确定是否见过',interference:'受到干扰'}
const help={none:'无提示',prompted:'有提示',imitated:'跟读或模仿',transcript:'转写有误',interrupted:'被打断'}
const results={prompted:'提示后完成',imitated:'跟读或模仿',notYet:'未达成',unobserved:'未能观察',invalid:'不作判断'}
const materials={changed:'换了材料',repeated:'用过的材料',unsure:'材料是否相同不确定'}
const outcomes={met:'这次达成目标',notYet:'这次尚未达成目标',unclear:'是否达成还不确定'}

function duration(ms) {
  if (!Number.isFinite(ms) || ms<0) return '时间不详'
  let rest=Math.floor(ms/1000)
  if (!rest) return '不足 1 秒'
  const parts=[]
  for (const [seconds,label] of [[86400,'天'],[3600,'小时'],[60,'分'],[1,'秒']]) {
    if (rest>=seconds) parts.push(Math.floor(rest/seconds)+' '+label)
    rest%=seconds
    if (parts.length===2) break
  }
  return parts.join(' ')
}

export function journalSource({origin,id}) {
  return origin==='memory' || /^[a-f0-9]{64}$/i.test(id)
}

export function classroomPairs(record) {
  const observed=item=>item?.basis==='observed' && item.provenance?.id && !journalSource(item.provenance) &&
    ['voice','text'].includes(item.provenance.source)
  return (record.connections||[]).filter(({before,after,candidate})=>
    !candidate && observed(before) && observed(after) && before.provenance.id!==after.provenance.id &&
    Date.parse(before.provenance.at)<=Date.parse(after.provenance.at))
}

export function journeyView({record,person,tab,esc,button,busy,archive,canCompare=true}) {
  const {plan,brief,language,updatedAt}=record
  const profile=tab==='profile'
  const pairs=profile ? classroomPairs(record) : []
  const paired=new Set(pairs.flatMap(({before,after})=>[before.provenance.id,after.provenance.id]))
  const reading=typeof busy==='function' ? busy() : busy
  const label=plan?'继续学习':'和 Elena 见面'
  const start=reading ? '' : button('beginClass',label,'primary','mic')
  const text=value=>'<bdi>'+esc(value)+'</bdi>'
  const paragraph=value=>value ? '<p>'+text(value)+'</p>' : ''
  const detail=(name,value)=>value ?
    '<div class="j-detail"><span>'+name+'</span>'+text(value)+'</div>' : ''

  function byline() {
    const date=!archive && updatedAt ? new Date(updatedAt) : null
    const updated=date && Number.isFinite(date.getTime()) ?
      '<time datetime="'+date.toISOString()+'">'+date.toLocaleDateString('zh-CN',{month:'long',day:'numeric'})+'更新</time>' : ''
    const other=archive ? button('profile','能力概览','j-switch','lines') :
      profile ? button('plan','学习旅程','j-switch','book') : button('profile','我的能力','j-switch','lines')
    return '<div class="j-byline"><div>'+text(person.name)+' · '+text(language)+updated+'</div>'+other+'</div>'
  }

  function welcome() {
    const heading=profile ? '还在了解你' : '和 Elena 聊聊'
    return '<section class="j-welcome">'+headingRow(heading)+
      paragraph(brief || '可以直接开始，也可以先告诉我想做的事。')+start+'</section>'
  }

  function headingRow(title) {
    const link=profile && !reading ? button('evidenceHistory','学习记录','j-switch','book') : ''
    return '<div class="j-title"><h3>'+title+'</h3>'+link+'</div>'
  }

  function basisLabel({basis,provenance}) {
    return provenance?.origin==='correction' ? '本人更正' :
      Object.hasOwn(sources,basis) ? sources[basis] : sources.unknown
  }

  function when(provenance) {
    const at=new Date(provenance?.at)
    if (!Number.isFinite(at.valueOf())) return ''
    return '<time datetime="'+at.toISOString()+'">'+day.format(at)+'<span>'+clock.format(at)+'</span></time>'
  }

  function support(item) {
    if (item.basis!=='observed') return ''
    return supports[item.support] || supports.unknown
  }

  function evidence(item) {
    const source=item.provenance
    const cue=observedCue(item)
    const before=cue && [
      cue.text==='available' && '文字曾显示',
      cue.text==='hidden' && '字幕关闭',
      cue.audio==='blocked' && '声音播放受阻',
      cue.overlap && '发言可能重叠'
    ].filter(Boolean).join(' · ')
    const actions=reading || !source?.id ? '' : journalSource(source) ?
      button('journal','管理教师记忆','j-switch','book') :
      button('editEvidence','更正','j-switch','edit',source.id)+button('retract','撤回依据','j-switch','',source.id)
    const timing=observedOverlapAfter(item)?'说话时，老师的转写也开始了':''
    return detail('情境',item.context)+detail('接话前',before)+detail('作答时',timing)+detail('依据',item.evidence)+detail('帮助',item.help)+
      detail('限制',item.reliability)+detail('再试试',item.probe)+
      (actions?'<div class="j-edit">'+actions+'</div>':'')
  }

  function insights() {
    const evidenceById=new Map([...(record.linkedEvidence||[]),...(plan?.profile||[])].map(f=>[f.provenance?.id,f.finding]))
    const findings=ids=>(ids||[]).map(id=>evidenceById.get(id)).filter(Boolean).join('\n')
    const items=(plan?.insights||[]).map(info=>{
      return '<li><details><summary><strong>'+text(info.skill)+'</strong>'+text(info.assessment)+'</summary>'+
        detail('适用范围',info.scope)+detail('相关表现',findings(info.supports))+
        detail('不同表现',findings(info.counterexamples))+detail('想再了解',info.probe)+'</details></li>'
    })
    return items.length ? '<ul class="j-units j-insights">'+items.join('')+'</ul>' : ''
  }

  function timeline() {
    const list=archive.items.map(item=>{
      const {provenance:p}=item
      const medium=p.origin==='correction' ? '' : media[p.source]
      const meta=[basisLabel(item),medium,support(item)].filter(Boolean).map(esc).join(' · ')
      const linked=kind=>(plan?.insights||[]).filter(info=>info[kind]?.includes(p.id)).map(info=>info.assessment).join('\n')
      const relation=detail('支持的判断',linked('supports'))+detail('值得再看',linked('counterexamples'))
      const title=item.skill===basisLabel(item)?'':'<strong>'+text(item.skill)+'</strong>'
      return '<li><details><summary>'+when(p)+'<span><small>'+meta+'</small>'+
        title+text(item.finding)+'</span></summary>'+
        '<div class="j-archive-body">'+relation+evidence(item)+'</div></details></li>'
    }).join('')
    const previous=archive.trail.length>1 ? button('laterEvidence','较近的记录','j-switch') : ''
    const earlier=archive.before!=null ? button('earlierEvidence','更早的记录','j-switch','more') : ''
    return '<h3>学习记录</h3>'+(list ? '<ol class="j-archive">'+list+'</ol>' :
      paragraph('这门语言还没有保存的学习记录。'))+
      (previous||earlier ? '<div class="j-pages">'+previous+earlier+'</div>' : '')
  }

  function connections() {
    if (!pairs.length) return ''
    function entry(item,label,sameLesson) {
      const p=item.provenance
      return '<div role="group" aria-label="'+label+'">'+(sameLesson?'':when(p))+'<small>'+media[p.source]+' · '+esc(support(item))+'</small>'+
        paragraph(item.finding)+evidence(item)+'</div>'
    }
    const rows=pairs.map(({before,after,material,outcome,sameLesson})=>{
      const gap=Date.parse(after.provenance.at)-Date.parse(before.provenance.at)
      const conditions=Object.hasOwn(materials,material)?materials[material]:materials.unsure
      const observed=Object.hasOwn(outcomes,outcome)?outcomes[outcome]:outcomes.unclear
      const help=before.support===after.support?'两次都'+support(after):support(before)+' → '+support(after)
      return '<li><details><summary><strong>'+text(after.skill)+'</strong>'+
        (sameLesson?'同一堂课 · ':'')+esc(help)+' · '+conditions+'</summary>'+
        '<div class="j-pair">'+entry(before,'前一次',sameLesson)+entry(after,'后一次',sameLesson)+'</div>'+
        '<small>'+(sameLesson?when(after.provenance)+' · ':gap>=60000?'记录相隔 '+duration(gap)+' · ':'')+
        observed+'</small></details></li>'
    })
    return '<ul class="j-units j-connections">'+rows.join('')+'</ul>'
  }

  function abilities() {
    if (!plan && !pairs.length) return welcome()
    const observations=(plan?.profile || []).map(item=>{
      if (paired.has(item.provenance?.id)) return ''
      const basis=Object.hasOwn(sources,item.basis) ? item.basis : 'unknown'
      const medium=item.provenance?.origin==='correction' ? '' : media[item.provenance?.source]
      const note=item.provenance ? '<small>'+esc(medium||'')+when(item.provenance)+'</small>' : ''
      const title=item.skill===basisLabel(item)?'':'<h4>'+text(item.skill)+'</h4>'
      return '<li><div class="j-basis" data-basis="'+basis+'"><span>'+basisLabel(item)+'</span>'+note+'</div>'+
        '<div>'+title+paragraph(item.finding)+
        detail('当时',support(item))+evidence(item)+'</div></li>'
    }).join('')
    const title='目前的了解'
    const correct=reading ? '' : button('correctProfile','补充我的情况','j-correct','edit')
    return '<section class="j-overview">'+headingRow(title)+paragraph(plan?.assessment)+correct+'</section>'+connections()+insights()+
      (observations ? '<ul class="j-findings">'+observations+'</ul>' :
        pairs.length ? '' : paragraph('还需要一次实际练习。'))+start
  }

  function today() {
    const lesson=plan.today
    const title='下次可以试试'
    const scene=plan.scene && !reading ?
      button('planScene','试试「'+plan.scene.title+'」','j-scene','frame') : ''
    return '<section class="j-today"><h4>'+title+'</h4><h5>'+text(lesson?.title || plan.focus || '继续交流')+'</h5>'+
      paragraph(lesson?.activity || plan.next)+
      detail('目标',lesson?.check)+'<div class="j-actions">'+start+scene+'</div></section>'
  }

  function curriculum() {
    const units=(plan.course || []).map(unit=>
      '<li><details><summary><strong>'+text(unit.title)+'</strong>'+text(unit.goal)+'</summary>'+
      detail('怎么练',unit.activity)+detail('怎么验证',unit.check)+'</details></li>').join('')
    const milestones=(plan.milestones || []).map(m=>
      '<li><strong>'+text(m.goal)+'</strong>'+paragraph(m.check)+'</li>').join('')
    return (units ? '<section class="j-section"><h4>为你准备的课</h4><ul class="j-units">'+units+'</ul></section>' : '')+
      (milestones ? '<section class="j-section"><h4>怎样看出进步</h4><ul class="j-goals">'+milestones+'</ul></section>' : '')
  }

  function followUp(check) {
    const fresh=check.material==='new' && check.help==='none'
    const result=check.status==='independent' ? fresh ? '独立完成' : '无法确认独立表现' : results[check.status]
    const conditions=[material[check.material],help[check.help],'用时 '+duration(check.elapsedMs)]
    return '<li class="j-followup"><small>相隔 '+duration(check.gapMs)+' · 模拟对话 · 文字</small>'+
      '<p>'+text(check.place)+' · '+text(check.partner)+'</p>'+
      detail('这次目标',check.skill)+detail('这次表现',result)+
      '<small>'+esc(conditions.join(' · '))+'</small>'+detail('你的备注',check.note)+'</li>'
  }

  function attempt(trial) {
    const {source,effort,reflection,sourceId}=trial
    const followUps=record.study.checks.filter(item=>item.sourceId===sourceId)
    const again=canCompare && !reading && record.study.status==='active' ?
      button('tryStudy','换个话题试试','j-switch','frame',sourceId) : ''
    return '<li class="j-attempt"><small>'+when(source.provenance)+' · '+esc(media[source.provenance.source])+
      ' · '+esc(support(source))+'</small>'+paragraph(source.finding)+
      detail('当时帮助',source.help)+detail('实际投入',effort)+detail('你的感受',reflection?.finding)+
      (followUps.length?'<ol>'+followUps.map(followUp).join('')+'</ol>':'<small>还没有换题后的记录。</small>')+
      again+'</li>'
  }

  function comparison() {
    const study=record.study
    if (!study || !Object.hasOwn(studyStates,study.status)) return ''
    const {label,action,button:title}=studyStates[study.status]
    const proposed=study.status==='proposed'
    const methods=study.methods.map(method=>{
      const trials=study.trials.filter(t=>t.method===method && t.source?.basis==='observed' &&
        t.sourceId && t.source.provenance?.id===t.sourceId)
      return '<li><strong>'+text(method)+'</strong>'+
        (trials.length?'<ol>'+trials.map(attempt).join('')+'</ol>':'')+'</li>'
    })
    const controls=reading ? '' : '<div class="j-actions">'+
      (canCompare || study.status==='active'?button(action,title,proposed?'primary':'j-switch','',study.id):'')+
      button('discardStudy',proposed?'不参加':'删除比较','j-remove','',study.id)+'</div>'
    return '<details class="j-study" id="study"><summary>比较练法<small>'+label+'</small></summary>'+
      '<h4>'+text(study.question)+'</h4>'+
      detail('主要看',study.check)+detail('额外投入',study.burden)+
      '<p class="sub">'+(canCompare?'每次课前勾选「本次偏好」里的比较选项才参加。可随时暂停。':'本次不参加比较。')+'</p>'+
      (!proposed?controls:'')+
      '<ul class="j-methods">'+methods.join('')+'</ul>'+(proposed?controls:'')+'</details>'
  }

  function journey() {
    const borrow=!reading && plan.method?.trim() ? button('borrowMethod','给其他语言参考','j-switch') : ''
    const pending=plan.revisit
    const basis=revisitBasis(plan)
    const question=basis ? detail(basisLabel(basis),basis.finding)+
      detail('还想弄清',pending.question)+detail('何时换办法',pending.reconsider) : ''
    return '<h3 class="destination">'+text(plan.destination || brief || '学习旅程')+'</h3>'+detail('当前重点',plan.today?.title && plan.focus)+
      today()+curriculum()+comparison() +
      '<details class="j-reason"><summary>为什么这样练</summary>'+
      paragraph(plan.today?.why || plan.assessment)+detail('你写的目标',plan.destination && plan.destination!==brief && brief)+
      detail('练习方法',plan.method)+borrow+
      detail('这次的调整',plan.adjustment)+question+'</details>'
  }

  const content=profile ? archive ? timeline() : abilities() : plan ? journey() : welcome()+comparison()
  return '<div class="journey">'+byline()+content+'</div>'
}
