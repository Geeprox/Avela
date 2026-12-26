import {spreads} from './spreads.js'

const $=id=>document.getElementById(id)
export function createFolio({read,change}) {
  const work=$('worktop'),controls=$('bookControls'),opener=$('openBook')
  const papers=work.querySelectorAll('.paper')
  const title=controls.querySelector('h2')
  let index=null,prior=-1,count=0,scrollTop=0
  const desk=new Image()
  desk.addEventListener('load',()=>work.classList.add('painted'))
  desk.src='scenes/desk.webp'
  function page(paper,entry,number,turning) {
    const label=paper.querySelector('h3'),body=paper.querySelector('p')
    const note=entry?.title || (entry?.role==='user'?'我':'Elena')
    const name=entry ? note+(entry.voice?'　·　含转写':'') : ''
    if(label.textContent!==name) label.textContent=name
    paper.classList.toggle('landscape',!entry)
    const text=entry?.text || ''
    if(body.textContent!==text) {
      const follow=body.scrollHeight-body.scrollTop-body.clientHeight<18
      body.textContent=text
      body.tabIndex=body.scrollHeight>body.clientHeight?0:-1
      if (turning || index!==null) body.scrollTop=0
      else if(follow) body.scrollTop=body.scrollHeight
    }
    paper.querySelector('small').textContent=number?String(number).padStart(2,'0'):''
  }
  function cancelFlip() {
    const leaf=work.querySelector('.leaf')
    leaf.getAnimations().forEach(a=>a.cancel())
    leaf.replaceChildren()
    return leaf
  }
  function flip(front,back,forward) {
    const leaf=cancelFlip()
    if ($('studio').classList.contains('quiet') || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    leaf.append(front,back)
    leaf.inert=true
    const animation=leaf.animate([
      {transform:'rotateY(0deg)',offset:0},
      {transform:'rotateY(-15deg)',offset:.12},
      {transform:'rotateY(-99deg)',offset:.5},
      {transform:'rotateY(-166deg)',offset:.87},
      {transform:'rotateY(-180deg)',offset:1}
    ],{duration:560,easing:'cubic-bezier(.33,.02,.24,1)',direction:forward?'normal':'reverse'})
    animation.onfinish=()=>{if (leaf.firstChild===front) leaf.replaceChildren()}
  }
  function render() {
    const {items,heading,why}=read()
    const pages=spreads(items)
    if(!pages.length) pages.push({right:{title:'Avela',text:[heading,why].filter(Boolean).join('\n\n')}})
    count=pages.length
    const current=index===null ? count-1 : Math.min(index,count-1)
    const forward=current>prior
    const turning=prior>=0 && current!==prior
    const old=turning && papers[forward?1:0].cloneNode(true)
    page(papers[0],pages[current].left,items.length && current*2+1,current!==prior)
    page(papers[1],pages[current].right,items.length && current*2+2,current!==prior)
    if(turning) {
      if(forward) flip(old,papers[0].cloneNode(true),true)
      else flip(papers[1].cloneNode(true),old,false)
    }
    controls.querySelector('.paging').hidden=count<=1
    controls.querySelector('[role=status]').textContent=(current+1)+' / '+count
    $('earlier').disabled=current===0
    $('later').disabled=current===count-1
    prior=current
  }
  function close() {
    if(work.hidden) return
    work.hidden=controls.hidden=true
    cancelFlip()
    opener.hidden=false
    $('studio').classList.remove('reading')
    $('content').scrollTop=scrollTop
    index=null
    prior=-1
    for(const paper of papers) page(paper,null,0)
    change(false)
  }
  function returnToClass() {
    close()
    if(!opener.hidden) opener.focus({preventScroll:true})
  }
  function turn(delta) {
    const n=prior+delta
    if(n<0 || n>=count) return
    index=n===count-1 ? null:n
    render()
    change(true)
  }
  opener.addEventListener('click',()=>{
    opener.hidden=true
    scrollTop=$('content').scrollTop
    work.hidden=controls.hidden=false
    $('studio').classList.add('reading')
    render()
    change(true)
    title.focus({preventScroll:true})
  })
  $('putAway').addEventListener('click',returnToClass)
  $('earlier').addEventListener('click',()=>turn(-1))
  $('later').addEventListener('click',()=>turn(1))
  let touch
  work.addEventListener('touchstart',e=>{touch=e.touches.length===1?e.touches[0]:null},{passive:true})
  work.addEventListener('touchend',e=>{
    if(!touch || e.touches.length || document.getSelection()?.toString()) return
    const dx=e.changedTouches[0].clientX-touch.clientX
    const dy=e.changedTouches[0].clientY-touch.clientY
    if(Math.abs(dx)>50 && Math.abs(dx)>Math.abs(dy)*2) turn(dx<0?1:-1)
    touch=null
  },{passive:true})
  document.addEventListener('keydown',event=>{
    if (work.hidden || $('sheet').open || event.target.matches('input, textarea, select, [contenteditable]') ||
        event.altKey || event.ctrlKey || event.metaKey) return
    if(event.key==='ArrowLeft') turn(-1)
    else if(event.key==='ArrowRight') turn(1)
    else if(event.key==='Escape') returnToClass()
    else return
    event.preventDefault()
  })
  return {
    close,
    open:()=>!work.hidden,
    showingEarlier:()=>!work.hidden && prior<count-1,
    update(allowed) {
      if (!allowed) close()
      opener.hidden=!allowed || !work.hidden
      if (!work.hidden) render()
    }
  }
}
