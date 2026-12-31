import {spreads,paginate,notebook} from './spreads.js'

const $=id=>document.getElementById(id)
export function createFolio({read,history,change}) {
  const work=$('worktop'),book=$('folio'),controls=$('bookControls'),opener=$('openBook')
  const papers=work.querySelectorAll('.paper')
  const title=controls.querySelector('h2')
  const desk=new Image()
  desk.addEventListener('load',()=>work.classList.add('painted'))
  desk.src='scenes/desk.webp'

  let index=0,scrollTop=0,anchor=null,pages=[],dimensions='',single=false,allowed=false
  let archive,frame=0
  const cache=new Map()
  function page(paper,entry) {
    const label=paper.querySelector('h3'),body=paper.querySelector('p')
    label.textContent=entry?.title || ''
    paper.classList.toggle('landscape',!entry)
    if(body.textContent!==(entry?.text || '')) body.textContent=entry?.text || ''
    paper.querySelector('small').textContent=entry?String(entry.number).padStart(2,'0'):''
  }

  // Measure with the real typography, gutters and footer in this book. The
  // probe is detached after each layout and never exposed to screen readers.
  function layOut({items,notes}) {
    const size=getComputedStyle(book).width+'x'+getComputedStyle(book).height+':'+getComputedStyle(papers[1].querySelector('p')).font
    if(dimensions!==size) {cache.clear();dimensions=size}
    single=getComputedStyle(papers[0]).display==='none'
    const probe=papers[1].cloneNode(true)
    probe.setAttribute('aria-hidden','true')
    probe.classList.add('probe')
    probe.inert=true
    const body=probe.querySelector('p')
    const used=new Set(),result=[]
    let number=0
    function split(entry) {
      if(!entry)return []
      const {text,id,title}=entry
      used.add(id)
      let previous=cache.get(id)
      if(previous?.text!==text || previous.title!==title) {
        if(!probe.isConnected) book.append(probe)
        page(probe,{...entry,number:1})
        const chunks=paginate(text,part=>{
          body.textContent=part
          return body.scrollHeight<=body.clientHeight && body.scrollWidth<=body.clientWidth
        })
        previous={text,title,chunks}
        cache.set(id,previous)
      }
      let offset=0
      return previous.chunks.map(part=>{
        const leaf={id,title,text:part,offset,number:++number}
        offset+=part.length
        return leaf
      })
    }
    function bind(leaves,rightOnly=false) {
      if(single) for(const right of leaves)result.push({right})
      else if(rightOnly && leaves.length===1)result.push({right:leaves[0]})
      else for(let i=0;i<leaves.length;i+=2)result.push({left:leaves[i],right:leaves[i+1]})
    }
    try {
      const saved=notebook(notes,archive?.items || [])
      bind(saved.flatMap(split),true)
      let latest=saved.at(-1)?.id
      if(items.length) {
        for(const [i,{left,right}] of spreads(items).entries()) {
          const dialogue=entry=>entry && {id:'talk:'+i+':'+entry.role,text:entry.text,
            title:(entry.role==='user'?'我':'Elena')+(entry.voice?' · 转写':'')}
          bind([...split(dialogue(left)),...split(dialogue(right))])
        }
        latest=undefined
      } else if(!saved.length) {
        bind(split({id:'archive',title:'学习记录',text:archive.done?'暂时没有可读的记录。':'正在读取记录…'}),true)
      }
      pages=result
      const target=anchor || (latest && {id:latest,offset:0})
      const found=target ? pages.findIndex(({left,right})=>[left,right].some(p=>p && p.id===target.id &&
        p.offset<=target.offset && p.offset+Math.max(1,p.text.length)>target.offset)) : -1
      index=found<0?pages.length-1:found
      if(found<0)anchor=null
    } finally {
      probe.remove()
      for(const id of cache.keys())if(!used.has(id))cache.delete(id)
    }
  }

  function cancelFlip() {
    const leaf=work.querySelector('.leaf')
    for(const animation of leaf.getAnimations()) animation.cancel()
    leaf.replaceChildren()
    book.querySelector('.underleaf')?.remove()
    return leaf
  }
  function flip(old,forward) {
    const leaf=cancelFlip()
    if ($('studio').classList.contains('quiet') || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const front=forward?old[1]:papers[1].cloneNode(true)
    const back=single?papers[0].cloneNode(true):forward?papers[0].cloneNode(true):old[0]
    const under=old[forward?0:1]
    if(!single || !forward) {
      under.classList.add('underleaf',forward?'left':'right')
      under.inert=true
      under.setAttribute('aria-hidden','true')
      book.insertBefore(under,leaf)
    }
    leaf.append(front,back)
    leaf.inert=true
    const animation=leaf.animate([
      {transform:'rotateY(0deg)',offset:0},
      {transform:'rotateY(-26deg) skewY(-1.2deg)',offset:.2},
      {transform:'rotateY(-90deg) skewY(-2deg)',offset:.5},
      {transform:'rotateY(-156deg) skewY(-.7deg)',offset:.8},
      {transform:'rotateY(-180deg)',offset:1}
    ],{duration:single?390:540,easing:'cubic-bezier(.36,.06,.28,1)',direction:forward?'normal':'reverse'})
    animation.onfinish=()=>{if(leaf.firstChild===front)cancelFlip()}
  }
  function paint() {
    const spread=pages[index]
    page(papers[0],spread.left)
    page(papers[1],spread.right)
    controls.querySelector('.paging').hidden=pages.length<=1
    controls.querySelector('[role=status]').textContent=(index+1)+' / '+pages.length
    $('earlier').disabled=index===0
    $('later').disabled=index===pages.length-1
  }
  function resetArchive() {
    archive?.controller.abort()
    archive=null
  }
  async function loadEarlier() {
    const current=archive
    if(!current || current.busy || current.done)return
    current.busy=true
    const {scope,before,controller}=current
    try {
      const data=await history({...scope,before},controller.signal)
      if(current!==archive || controller.signal.aborted || JSON.stringify(read().scope)!==current.key)return
      if(data.version!==scope.version) {current.items=[];current.done=true}
      else {
        current.items.push(...data.items)
        current.done=data.before==null || data.before===before || !data.items.length
        current.before=data.before
      }
      refresh()
    } catch(error) {
      if(current!==archive || controller.signal.aborted)return
      current.done=true
      if([401,403,409].includes(error.status))current.items=[]
      refresh()
    } finally {current.busy=false}
  }
  function refresh(hasDialogue=false) {
    if(work.hidden && allowed && hasDialogue) {
      opener.hidden=false
      return
    }
    const state=allowed && read()
    const available=state && (state.items.length || state.scope || state.notes.some(note=>note.text))
    if(!available) close()
    opener.hidden=!available || !work.hidden
    if(work.hidden)return
    const key=JSON.stringify(state.scope)
    if(archive?.key!==key) {
      resetArchive()
      if(state.scope)archive={key,scope:state.scope,controller:new AbortController(),items:[]}
    }
    layOut(state)
    paint()
    if(archive && (!archive.items.length || index<=1)) void loadEarlier()
  }
  function reflow() {
    if(work.hidden)return
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>{if(!work.hidden){dimensions='';cancelFlip();refresh()}})
  }
  new ResizeObserver(reflow).observe(book)
  document.fonts.addEventListener('loadingdone',reflow)
  window.addEventListener('resize',reflow)
  function close() {
    if(work.hidden) return
    work.hidden=controls.hidden=true
    cancelAnimationFrame(frame)
    cancelFlip()
    resetArchive()
    cache.clear()
    pages=[]
    anchor=null
    opener.hidden=false
    $('studio').classList.remove('reading')
    $('content').scrollTop=scrollTop
    for(const paper of papers) page(paper,null)
    change(false)
  }
  function returnToClass() {
    close()
    if(!opener.hidden) opener.focus({preventScroll:true})
  }
  function turn(delta) {
    const n=index+delta
    if(n<0 || n>=pages.length) return
    const old=Array.from(papers,paper=>paper.cloneNode(true))
    index=n
    const {id,offset}=pages[n].left || pages[n].right
    anchor=n===pages.length-1 && id.startsWith('talk:')?null:{id,offset}
    paint()
    flip(old,delta>0)
    if(index<=1)void loadEarlier()
    change(true)
  }
  opener.addEventListener('click',()=>{
    opener.hidden=true
    scrollTop=$('content').scrollTop
    work.hidden=controls.hidden=false
    $('studio').classList.add('reading')
    refresh()
    change(true)
    title.focus({preventScroll:true})
  })
  $('putAway').addEventListener('click',returnToClass)
  $('earlier').addEventListener('click',()=>turn(-1))
  $('later').addEventListener('click',()=>turn(1))
  let touch,swiped=-Infinity
  book.addEventListener('click',e=>{
    if(performance.now()-swiped<380 || document.getSelection()?.toString())return
    const box=book.getBoundingClientRect()
    const at=(e.clientX-box.left)/box.width
    if(at<.26 || at>.74)turn(at<.26?-1:1)
  })
  work.addEventListener('touchstart',e=>{touch=e.touches.length===1?e.touches[0]:null},{passive:true})
  work.addEventListener('touchend',e=>{
    if(!touch || e.touches.length || document.getSelection()?.toString()) return
    const dx=e.changedTouches[0].clientX-touch.clientX
    const dy=e.changedTouches[0].clientY-touch.clientY
    if(Math.abs(dx)>44 && Math.abs(dx)>Math.abs(dy)*2) {swiped=performance.now();turn(dx<0?1:-1)}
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
    close,refresh,
    open:()=>!work.hidden,
    showingEarlier:()=>!work.hidden && index<pages.length-1,
    update(enabled,hasDialogue) {
      allowed=enabled
      refresh(hasDialogue)
    }
  }
}
