import {facts,validForecast,validVisual,observedSpeech,teachingIdeas,amendment,carryQuotes} from './desk.js'

const $=name=>document.getElementById(name)
const element=(tag,words)=>{
  const el=document.createElement(tag)
  if(words) {el.dir='auto';el.textContent=words}
  return el
}

// Only these SVG nodes and attributes are created. No markup, remote assets,
// custom styles, event bodies or executable code are accepted from the model.
function illustration({drawing,rows,title},select) {
  const svg=(name,attrs)=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',name)
    for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v)
    return node
  }
  const {height,paper,paths}=drawing
  const canvas=svg('svg',{viewBox:'0 0 800 '+height,role:'group','aria-label':title,class:'illustration'})
  canvas.append(svg('rect',{width:800,height,fill:paper}))
  for(const {d,stroke,width,fill,target} of paths) {
    const shape=svg('path',{d,stroke,fill,'stroke-width':width,'stroke-linejoin':'round','stroke-linecap':'round'})
    if(target) {
      shape.setAttribute('data-region',target-1)
      shape.addEventListener('click',()=>select(target-1))
    }
    canvas.append(shape)
  }
  for(const [index,{x,y,label,detail,aside}] of rows.entries()) {
    const group=svg('g',{role:'button',tabindex:0,'data-pin':index,'aria-pressed':'false',
      'aria-label':[label,detail,aside].filter(Boolean).join(' · ')})
    const name=Array.from(label)
    const tag=name.length<=17?label:String(index+1)
    const width=Math.min(286,42+Array.from(tag).reduce((n,c)=>n+(c.codePointAt(0)>255?27:14),0))
    const px=Math.min(792-width/2,Math.max(8+width/2,x)),py=Math.min(height-32,Math.max(32,y))
    const caption=svg('text',{x:px,y:py+9,'text-anchor':'middle',dir:'auto'})
    caption.textContent=tag
    group.append(svg('rect',{x:px-width/2,y:py-25,width,height:50,rx:8}),caption)
    group.addEventListener('click',()=>select(index))
    group.addEventListener('keydown',event=>{
      if(event.key==='Enter'||event.key===' ') {
        event.preventDefault()
        select(index)
      }
    })
    canvas.append(group)
  }
  return canvas
}

// A disposable, single-lesson work surface. Never write a pointer or an AI
// suggestion into the learner transcript, assessment or long-term memory.
// Browser-local engineering signals. Never include content, identity or speech.
export function paceMark(name,start) {
  const key='avela.'+name
  if(start===undefined) {
    performance.clearMarks?.(key)
    performance.mark?.(key)
  } else {
    performance.clearMeasures?.(key)
    performance.measure?.(key,{start})
  }
}

export function createDesk({api,current,recentSpeakers,allowed,receipt,update,art,focus,listening,now=()=>performance.now()}) {
  const holder=$('material'),paper=$('paper'),open=$('showPaper')
  let material=null,point=null,opportunity='',folded=false
  let suggestions,quotes=[]
  let optional
  function suggest(scene) {
    if(!allowed() || folded || recentSpeakers().length || current().rolePlay)return
    const idea='可放弃的备课想法，尚未发生。'+scene.title+' · '+scene.situation
    if(teachingIdeas([idea])) {
      optional=[idea]
      update({ideas:optional})
      paceMark('lateIdea')
    }
  }
  let utterance,serial=0,edition=0
  function ideas() {
    if(!allowed() || folded)return
    const {rolePlay,language,messages}=current()
    if(!suggestions) {
      if(optional && !rolePlay && (!recentSpeakers().length ||
        recentSpeakers().length===1 && messages.at(-1)?.role==='user'))return optional
      optional=undefined
      return
    }
    // Object identity stays local. A later "Nice" cannot revive an old idea.
    const {last,options,source}=suggestions
    const speakers=recentSpeakers()
    const offset=speakers.indexOf(source)-speakers.length
    if(offset!==-1 && !(offset===-2 && messages.at(-1)?.role==='user')) return
    const origin=messages.filter(m=>m.role==='user').at(offset)
    if(rolePlay!==suggestions.rolePlay || language!==suggestions.language || !origin || origin.gapBefore ||
      JSON.stringify(observedSpeech(origin))!==last)return
    return options
  }
  let pointedAt,standby,highlight,scroll=0
  let timer,job,epoch=0,budget=0,queued=false,earliest=0,last='',started
  function elapsed() {return started===undefined ? 0 : Math.floor((now()-started)/1000)}
  function begin() {started??=now()}
  function value() {return {material:folded?null:material,point:folded?null:point,opportunity,...quotes.length && {quotes},
    ...material && !folded && {edition}}}
  function notify(pointer=false) {
    const data=facts(value())
    const selection={pointed:data.pointed,visible:data.visible,item:material?.rows[point]}
    update({...pointer?selection:data,elapsedSeconds:elapsed()})
  }
  function edges() {
    paper.classList.toggle('more-above',paper.scrollTop>2)
    paper.classList.toggle('more-below',paper.scrollHeight>paper.scrollTop+paper.clientHeight+2)
  }
  paper.addEventListener('scroll',edges,{passive:true})
  new ResizeObserver(edges).observe(paper)
  function mark() {
    for(const button of paper.querySelectorAll('button,[data-pin]'))
      button.setAttribute('aria-pressed',String(Number(button.dataset.index??button.dataset.pin)===point))
    for(const shape of paper.querySelectorAll('[data-region]'))
      shape.classList.toggle('pointed',Number(shape.dataset.region)===point)
    const detail=paper.querySelector('.map-detail')
    if(detail) {
      const row=material.rows[point]
      detail.textContent=row?[row.label,row.detail,row.aside].filter(Boolean).join(' · '):''
    }
  }
  function illuminate(label) {
    const target=label && material?.rows.findIndex(row=>row.label===label)
    if(highlight===target)return
    highlight=target
    for(const pin of paper.querySelectorAll('[data-pin]'))
      pin.classList.toggle('indicated',Number(pin.dataset.pin)===target)
    for(const button of paper.querySelectorAll('button')) {
      const on=Number(button.dataset.index)===target
      button.classList.toggle('indicated',on)
      if(on && point===null && !paper.matches(':focus-within,:hover')) {
        const rect=button.getBoundingClientRect(),area=paper.getBoundingClientRect()
        if(rect.top<area.top || rect.bottom>area.bottom)
          paper.scrollTop+=rect.top-area.top-(area.height-rect.height)/2
      }
    }
  }
  function draw(edited) {
    holder.hidden=!material || folded
    open.hidden=!material || !folded
    $('studio').classList.toggle('with-paper',!holder.hidden)
    if(holder.hidden) {paper.replaceChildren();return}
    holder.dataset.layout=material.layout
    const focused=paper.contains(document.activeElement) ? document.activeElement.dataset.index : undefined
    const title=element('h2',material.title)
    title.id='materialTitle'
    const content=element('div')
    content.className='entries'
    const select=index=>{
      point=point===index?null:index
      suggestions=undefined
      listening?.repoint()
      pointedAt=learner()
      mark()
      pause()
      notify(true)
      consider(true)
    }
    let group,name
    for(const [index,item] of material.rows.entries()) {
      if(!group || item.section && name!==item.section) {
        group=element('section')
        name=item.section
        if(name) {
          const h=element('h3',name)
          h.id='part-'+index
          group.append(h)
          group.setAttribute('aria-labelledby',h.id)
        }
        content.append(group)
      }
      const button=element('button')
      button.dataset.index=index
      button.type='button'
      const copy=element('span')
      copy.append(element('strong',item.label))
      if(item.detail) copy.append(element('small',item.detail))
      button.append(copy,element('em',item.aside))
      button.onclick=()=>select(index)
      group.append(button)
    }
    holder.classList.toggle('spread',content.childElementCount>1 && material.rows.length>7)
    paper.dataset.layout=material.layout
    const surface=[element('p',material.kicker),title]
    if(material.drawing) {
      const detail=element('div')
      detail.className='map-detail'
      detail.setAttribute('aria-live','polite')
      surface.push(illustration(material,select),detail)
    }
    paper.replaceChildren(...surface,content)
    mark()
    paper.scrollTop=scroll
    if(focused!==undefined) (content.querySelector('[data-index="'+Number(focused)+'"]') || $('foldPaper')).focus({preventScroll:true})
    edges()
    if(!$('studio').classList.contains('quiet') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if(edited)for(const {index} of edited)
        content.querySelector('[data-index="'+index+'"]').animate([{backgroundColor:'#c38e433b'},{}],{duration:720,easing:'ease-out'})
      else paper.animate([{opacity:.3,transform:'translateY(7px)'},{}],{duration:300,easing:'ease-out'})
    }
  }
  $('foldPaper').onclick=()=>{scroll=paper.scrollTop;folded=true;stop();draw();notify();open.focus({preventScroll:true})}
  open.onclick=()=>{folded=false;draw();notify();$('foldPaper').focus({preventScroll:true});consider()}
  function pause() {
    epoch++
    clearTimeout(timer)
    job?.abort()
    job=null
    queued=false
  }
  function forget() {
    if(standby)paceMark(standby.requested?'missed':'unused')
    standby?.job?.abort()
    standby=null
  }
  function stop() {
    suggestions=undefined
    optional=undefined
    quotes=[]
    utterance=undefined
    listening?.clear()
    pause()
    forget()
    art().discard()
  }
  function reset(keepSession=false) {
    stop()
    if(!keepSession) {
      started=undefined
      budget=earliest=0
    }
    material=point=highlight=null
    scroll=0
    last=opportunity=''
    folded=false
    draw()
  }
  function snapshot() {
    const {goal,language,situation,scene,rolePlay,messages}=current()
    // Only the authorized focus and the present encounter, never the entire plan.
    return {goal,language,situation,scene,focus:focus(),intent:'learn',memoryRevision:null,
      messages:messages.filter(m=>m.rolePlay===rolePlay).slice(-12).map(observedSpeech)}
  }
  function learner() {
    const last=recentSpeakers().at(-1)
    if(last!==utterance) {utterance=last;serial++}
    const rows=current().messages.filter(m=>m.role==='user')
    return JSON.stringify([serial,rows.length,rows.at(-1)?.text])
  }
  function consider(immediate=false) {
    if(!allowed() || folded || budget>=36) return
    clearTimeout(timer)
    // Coalesce deltas. This is an API traffic budget, never a turn detector.
    timer=setTimeout(predict,Math.max(immediate?0:520,earliest-now()))
  }
  const fresh=at=>allowed() && !folded && at===learner() && (point===null || pointedAt!==at)
  function show(next) {
    if(JSON.stringify(material)===JSON.stringify(next))return
    edition++
    const prior=point!==null && material?.rows[point]
    material=next
    const match=prior ? material?.rows.findIndex(r=>r.label===prior.label && r.aside===prior.aside) : -1
    point=match>=0?match:null
    scroll=0
    highlight=null
    draw()
  }
  function reviseSheet(change,sent) {
    if(!allowed() || folded || !material || change?.edition!==edition || change.title!==material.title)return
    const next=amendment(material,change.revise)
    if(!next || JSON.stringify(next)===JSON.stringify(material))return
    forget()
    scroll=paper.scrollTop
    if(point!==null && next.rows[point].label!==material.rows[point].label)point=null
    material=next
    edition++
    draw(change.revise)
    paceMark('revisionToDisplay',sent)
    if(!sent)notify()
    return {displayed:true,edition}
  }
  function reveal(at) {
    if(!standby){paceMark('missed');return}
    standby.requestAt??=performance.now()
    standby.requested=at
    if(standby.material && fresh(at)) {
      show(standby.material)
      paceMark('requestedToDisplay',standby.requestAt)
      standby=null
    }
  }
  function unavailable(err) {
    if([401,403,429].includes(err.status)) budget=36
    if(!material && budget===1)update({visible:null,unavailable:true})
  }
  // A larger document can take longer than a turn. Forecasts stay available
  // while it is being typeset. Only its latest owner can put it on the desk.
  async function build(input,brief,requested) {
    if(!brief || budget>=36)return
    if(standby?.brief===brief && standby.source===learner()) {
      if(requested)reveal(requested)
      return
    }
    forget()
    const slot=standby={brief,source:learner(),requested,requestAt:requested?performance.now():undefined,job:new AbortController()}
    budget++
    try {
      const result=await api('visual',{...input,brief,desk:value(),elapsedSeconds:elapsed()},slot.job.signal)
      if(standby!==slot || !allowed() || folded)return
      const {usage,...reply}=result
      if(usage)receipt({title:'随堂材料',usage})
      if(!validVisual(reply) || !reply.material) {forget();return}
      slot.material=reply.material
      paceMark('materialReady')
      slot.job=null
      if(slot.requested && fresh(slot.requested)) {
        reveal(slot.requested)
        notify()
      }
    } catch(err) {
      if(standby===slot){forget();unavailable(err)}
    }
  }
  async function predict() {
    if(!allowed() || folded || budget>=36) return
    if(job) {queued=true;return}
    const input=snapshot()
    const key=JSON.stringify([input,point])
    if(last===key || (!input.messages.length && !input.situation && !input.goal && !input.focus))return
    const version=epoch
    const at=learner()
    const source=recentSpeakers().at(-1)
    const original=material
    const sent=performance.now()
    last=key
    budget++
    earliest=now()+4200
    job=new AbortController()
    // For an explicit scene the art is already in flight. Start printing
    // directly, without waiting for an additional planning round trip.
    const forecast=!!(material || standby || input.messages.length || !input.situation)
    const soundVersion=listening?.version()
    const reserve=standby && {brief:standby.brief,title:standby.material?.title,building:!!standby.job}
    try {
      const result=await api('visual',{...input,desk:value(),elapsedSeconds:elapsed(),
        ...forecast && {forecast,reserve,canPrepareIdeas:true,canRevise:true,background:art().background(),
          ...listening && {canPrepareClip:true,...listening.facts()}}},job.signal)
      if(epoch!==version || !allowed() || folded)return
      const {usage,sound,ideas:options,remember,revise,...reply}=result
      if(usage)receipt({title:'随堂材料',usage})
      const ahead=validForecast(reply)
      if(!ahead && !validVisual(reply))return
      if(at!==learner() || source!==recentSpeakers().at(-1) || original!==material) {
        paceMark('superseded')
        last=''
        queued=true
        return
      }
      const previous=JSON.stringify(value())
      if(ahead) {
        const next=carryQuotes(remember,quotes,input.messages)
        if(next)quotes=next
        if(reply.change==='keep' && revise && fresh(at))reviseSheet({edition,title:original?.title,revise},sent)
      }
      if(ahead && teachingIdeas(options)) {
        const last=input.messages.findLast(m=>m.role==='user')
        const wasPresent=!!suggestions
        suggestions=source && last && options.length ? {source,last:JSON.stringify(last),options,rolePlay:current().rolePlay,language:input.language} : null
        if(suggestions || wasPresent)update({ideas:ideas()||[]})
      }
      opportunity=reply.opportunity
      if(ahead) {
        if(forecast)listening?.direct(sound,soundVersion)
        art().direct(reply.background,()=>version===epoch && fresh(at))
        illuminate(reply.highlight)
      }
      if(reply.change==='discard')forget()
      if(reply.change==='clear' && fresh(at)){forget();show(null)}
      if(reply.change==='reveal')reveal(at)
      if(['show','prepare'].includes(reply.change)) {
        const requested=reply.change==='show'?at:null
        if(ahead)void build(input,reply.brief,requested)
        else {
          forget()
          standby={material:reply.material,brief:''}
          if(requested)reveal(at)
        }
      }
      if(previous!==JSON.stringify(value()))notify()
    } catch(err) {
      if(epoch===version) {last='';unavailable(err)}
    } finally {
      if(version===epoch) {
        job=null
        if(queued) {queued=false;consider(true)}
      }
    }
  }
  function prime(entry) {
    if(!entry?.preview || !allowed()) {entry?.controller.abort();return false}
    const at=learner(),version=epoch
    const apply=result=>{
      if(epoch!==version || entry.controller.signal.aborted || !allowed() || folded)return
      if(!result) {last='';consider(true);return}
      const {usage,...reply}=result
      if(usage)receipt({title:'随堂材料',usage})
      if(!validVisual(reply) || !reply.material || !fresh(at))return
      if(reply.change==='prepare')standby={material:reply.material,brief:''}
      else {
        paceMark('preparedOnArrival')
        opportunity=reply.opportunity
        show(reply.material)
        notify()
      }
    }
    budget++
    last=JSON.stringify([snapshot(),point])
    if(entry.result)apply(entry.result)
    else {
      job=entry.controller
      entry.preview.then(apply).finally(()=>{
        if(version!==epoch)return
        job=null
        if(queued) {queued=false;consider(true)}
      })
    }
    return true
  }
  return {begin,elapsed,consider,notify,stop,reset,value,prime,ideas,reviseSheet,suggest}
}
