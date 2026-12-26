const {sin,cos,PI,floor,min,max}=Math
const width=1672,height=941
const pane=new Path2D('M 478 202 Q 480 113 580 111 L 1465 105 Q 1557 107 1559 192 L 1559 388 L 1511 500 L 1560 511 L 1560 559 Q 1558 640 1488 641 L 548 642 Q 477 641 477 564 Z')
function light(c,x,y,r,color,opacity) {
  c.globalAlpha=opacity
  const g=c.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,color)
  g.addColorStop(.28,color+'66')
  g.addColorStop(1,color+'00')
  c.fillStyle=g
  c.fillRect(x-r,y-r,r*2,r*2)
}
function grove(seed) {
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const sprite=document.createElement('canvas')
  sprite.width=470
  sprite.height=380
  const c=sprite.getContext('2d')
  function cypress(x,h,w,lit) {
    const lean=(random()-.5)*.05
    c.fillStyle='#06131f'
    c.fillRect(x-1.6,380-h,h*.018,h)
    for(let i=0;i<1550;i++) {
      const ratio=random()*.91
      const v=380-h+h*ratio
      const spread=(random()+random()-1)*w*(sin(ratio*3.4)**.61)
      const u=x+lean*h*(1-ratio)+spread
      const r=(1.4+random()*4.4)*(.4+sin(ratio*2.9))
      c.fillStyle=lit && spread<-w*.26 && random()>.6?'#21252a':random()>.6?'#091922':'#06121d'
      c.beginPath()
      c.arc(u,v,r,0,PI*2)
      c.fill()
    }
  }
  for(let i=0;i<7;i++) cypress(65+random()*344,104+random()*246,16+random()*25,i<4)
  for(let i=0;i<2400;i++) {
    const x=random()*470,d=sin(x/470*PI)
    c.fillStyle=i%3?'#09161e':'#071421'
    c.beginPath()
    c.arc(x,394-(random()*78+24*cos(x*.04))*d,1+random()*11,0,PI*2)
    c.fill()
  }
  return sprite
}

function passing(c,trees,t) {
  const distance=t*14
  function project(depth,repeat,origin,margin,paint) {
    const scale=1190/depth
    let x=1015+((origin-distance)%repeat)*scale
    while(x>470-margin) x-=repeat*scale
    for(;x<1562+margin;x+=repeat*scale) if(x>470-margin) paint(x,scale)
  }
  project(185,490,89,235,(x,s)=>{
    c.globalAlpha=.8
    c.drawImage(trees[1],x-18*s,678-32*s,40*s,32*s)
  })
  project(86,293,93,280,(x,s)=>{
    c.globalAlpha=.95
    c.drawImage(trees[0],x-16*s,684-25*s,31*s,25*s)
  })
  project(57,319,-19,255,(x,s)=>{
    c.globalAlpha=.97
    c.drawImage(trees[2],x-10*s,715-20*s,22*s,20*s)
  })
  project(31,146,27,85,(x,s)=>{
    c.globalAlpha=.78
    c.fillStyle='#0a1421'
    const y=474-5.3*s
    c.fillRect(x-4,y,8,391)
    c.fillRect(x-19,y-1,38,4)
    c.fillRect(x-8,y-5,16,11)
    light(c,x,y+2,65,'#ff9f43',.46)
    light(c,x,y+2,18,'#ffcf80',.88)
    c.fillStyle='#fff1bb'
    c.fillRect(x-6,y+3,12,3)
    light(c,x,630,390,'#c35f23',.08)
  })
  c.globalAlpha=.71
  c.fillStyle='#08131f'
  c.fillRect(470,620,1100,6)
  c.fillRect(470,636,1100,7)
  project(18,5,0,30,x=>{
    c.fillStyle='#091521'
    c.fillRect(x-6,616,12,29)
    c.fillStyle='#5e6264'
    c.fillRect(x-6,616,2,25)
  })
}

function water(c,t) {
  c.save()
  c.globalCompositeOperation='lighter'
  for(let i=1;i<570;i++) {
    const amber=i%3===0
    const d=(i*.61803398875)%1
    const v=510+129*d
    const phase=t*(1+d)+i*3.456
    const u=(amber?1381:791)+(amber?146:89)*sin(i*333.13)*cos(i*4.18)
    const glint=(.5+.5*sin(phase))**5
    c.globalAlpha=glint*(amber?.45:.25)*(1-d*.76)
    c.fillStyle=amber?'#ff9b37':'#ffbea6'
    c.fillRect(u+2*cos(phase),v+sin(phase)*d,1+glint*(3+d*8),.64+d)
  }
  c.restore()
}

function coffee(c,t) {
  c.save()
  c.globalCompositeOperation='screen'
  for(let i=0;i<3;i++) {
    for(let j=0;j<42;j++) {
      const age=(t*.245+j/42+i*.31)%1
      const v=700-120*age
      const x=1212+i*13+age*(10*sin(v*.065+t*1.7+i)+14*cos(t*1.2+2*age))
      light(c,x,v,6+age*15,'#ffe7c8',.029*sin(PI*age)*(1.4-age))
    }
  }
  c.restore()
}

export function createCoast(canvas) {
  const c=canvas.getContext('2d')
  const stage=canvas.closest('#stage')
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  let trees,frame,mode,previous,t=0,voice=0,glow=0
  function paint(dt) {
    t+=dt
    glow+=(voice-glow)*(1-Math.exp(-dt*6))
    c.clearRect(0,0,width,height)
    c.save()
    c.clip(pane)
    water(c,t)
    passing(c,trees,t)
    c.restore()
    coffee(c,t)
    c.save()
    c.globalCompositeOperation='screen'
    light(c,1614,466,358,'#ff912a',.09+glow*.26)
    light(c,1484,753,218,'#ffaf50',.026+glow*.13)
    light(c,1118,793,108,'#ffce8f',.027+glow*.05)
    c.restore()
  }
  function animate(time) {
    frame=requestAnimationFrame(animate)
    const dt=(time-previous)/1000
    if(dt<.016) return
    previous=time
    paint(min(dt,.068))
  }
  function sync() {
    cancelAnimationFrame(frame)
    if (!c || document.hidden || !mode || stage.querySelector('#generated')) return
    if (mode==='still' || reduced.matches) {
      c.clearRect(0,0,width,height)
      return
    }
    trees??=[grove(31),grove(5),grove(421)]
    previous=performance.now()
    frame=requestAnimationFrame(animate)
  }
  new MutationObserver(sync).observe(stage,{childList:true})
  reduced.addEventListener('change',sync)
  document.addEventListener('visibilitychange',sync)
  window.addEventListener('pageshow',sync)
  window.addEventListener('pagehide',()=>cancelAnimationFrame(frame))
  return {
    show(value) {
      if (mode===value) return
      mode=value
      sync()
    },
    respond(output) {
      voice=min(1,Math.sqrt(max(output,0))*1.85)
    }
  }
}
