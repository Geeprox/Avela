import {facts,validVisual} from './desk.js'

const $=name=>document.getElementById(name)
const element=(tag,words)=>{
  const el=document.createElement(tag)
  if(words) {el.dir='auto';el.textContent=words}
  return el
}

// A disposable, single-lesson work surface. Never write a pointer or an AI
// suggestion into the learner transcript, assessment or long-term memory.
export function createDesk({api,current,allowed,receipt,update,now=()=>performance.now()}) {
  const holder=$('material'),paper=$('paper'),open=$('showPaper')
  let material=null,point=null,opportunity='',folded=false
  let pointedAt
  let timer,job,epoch=0,budget=0,queued=false,earliest=0,last='',started
  function elapsed() {return started===undefined ? 0 : Math.floor((now()-started)/1000)}
  function begin() {started??=now()}
  function value() {return {material:folded?null:material,point:folded?null:point,opportunity}}
  function notify(pointer=false) {
    const data=facts(value())
    const selection={pointed:data.pointed,visible:data.visible,item:material?.rows[point]}
    update({...pointer?selection:data,elapsedSeconds:elapsed()})
  }
  function mark() {
    for(const [index,button] of [...paper.querySelectorAll('button')].entries())
      button.setAttribute('aria-pressed',String(index===point))
  }
  function draw() {
    holder.hidden=!material || folded
    open.hidden=!material || !folded
    $('studio').classList.toggle('with-paper',!holder.hidden)
    if(holder.hidden) {paper.replaceChildren();return}
    const focus=paper.contains(document.activeElement) ? document.activeElement.dataset.index : undefined
    const title=element('h2',material.title)
    title.id='materialTitle'
    const content=element('div')
    content.className='entries'
    for(const [index,item] of material.rows.entries()) {
      const button=element('button')
      button.dataset.index=index
      button.type='button'
      const copy=element('span')
      copy.append(element('strong',item.label))
      if(item.detail) copy.append(element('small',item.detail))
      button.append(copy,element('em',item.aside))
      button.onclick=()=>{
        point=point===index?null:index
        pointedAt=learner()
        mark()
        stop()
        notify(true)
        // A pointer already has an immediate recipient. No extra request until speech changes.
      }
      content.append(button)
    }
    paper.dataset.layout=material.layout
    paper.replaceChildren(element('p',material.kicker),title,content)
    mark()
    if(focus!==undefined) (content.children[Number(focus)] || $('foldPaper')).focus({preventScroll:true})
    else paper.scrollTop=0
    if(!$('studio').classList.contains('quiet') && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      paper.animate([{opacity:.3,transform:'translateY(7px)'},{}],{duration:300,easing:'ease-out'})
  }
  $('foldPaper').onclick=()=>{folded=true;stop();draw();notify();open.focus({preventScroll:true})}
  open.onclick=()=>{folded=false;draw();notify();$('foldPaper').focus({preventScroll:true});consider()}
  function stop() {
    epoch++
    clearTimeout(timer)
    job?.abort()
    job=null
    queued=false
  }
  function reset(keepSession=false) {
    stop()
    if(!keepSession) {
      started=undefined
      budget=earliest=0
    }
    material=point=null
    last=opportunity=''
    folded=false
    draw()
  }
  function snapshot() {
    const {goal,language,situation,scene,rolePlay,messages}=current()
    // Only the local, visible lesson. No learner name, record, notes or study data.
    return {goal,language,situation,scene,intent:'learn',memoryRevision:null,
      messages:messages.filter(m=>m.rolePlay===rolePlay).slice(-7).map(({role,text})=>({role,text:text.slice(-360)}))}
  }
  function learner() {
    const rows=current().messages.filter(m=>m.role==='user')
    return JSON.stringify([rows.length,rows.at(-1)?.text])
  }
  function consider(immediate=false) {
    if(!allowed() || folded || budget>=36) return
    clearTimeout(timer)
    // Coalesce deltas. This is an API traffic budget, never a turn detector.
    timer=setTimeout(predict,Math.max(immediate?0:520,earliest-now()))
  }
  async function predict() {
    if(!allowed() || folded || budget>=36) return
    if(job) {queued=true;return}
    const input=snapshot()
    const key=JSON.stringify([input,point])
    if(last===key || (!input.messages.length && !input.situation && !input.goal)) return
    const version=epoch
    const atRequest=learner()
    last=key
    budget++
    earliest=now()+4200
    job=new AbortController()
    try {
      const result=await api('visual',{...input,desk:value(),elapsedSeconds:elapsed()},job.signal)
      if(epoch!==version || !allowed() || folded) return
      if(result.usage) receipt({title:'随堂材料',usage:result.usage})
      if(atRequest!==learner()) {queued=true;return}
      const {usage,...reply}=result
      if(!validVisual(reply)) return
      const previous=JSON.stringify(value())
      opportunity=reply.opportunity
      // Keep the target of “this one” still while the learner is pointing.
      if(reply.change!=='keep' && (point===null || pointedAt!==atRequest)) {
        const label=point!==null && material?.rows[point].label
        const next=reply.material
        if(JSON.stringify(material)!==JSON.stringify(next)) {
          material=next
          const match=material?.rows.findIndex(r=>r.label===label)
          point=match>=0?match:null
          draw()
        }
      }
      if(previous!==JSON.stringify(value())) notify()
    } catch(err) {
      // A failed preview must not interrupt a conversation or post into a new one.
      if(epoch===version) {
        last=''
        if([401,403,429].includes(err.status)) budget=36
        if(!material && budget===1) update({visible:null,unavailable:true})
      }
    } finally {
      if(version===epoch) {
        job=null
        if(queued) {queued=false;consider(true)}
      }
    }
  }
  return {begin,elapsed,consider,notify,stop,reset,value}
}
