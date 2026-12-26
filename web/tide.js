const {cos,sin,PI,min,max,exp}=Math
const tau=PI*2

function gradient(g,stops) {
  for(const [at,color] of stops) g.addColorStop(at,color)
  return g
}

function glow(c,x,y,w,h,color) {
  c.save()
  c.translate(x,y)
  c.scale(w,h)
  c.fillStyle=gradient(c.createRadialGradient(0,0,0,0,0,1),[[0,color],[1,color.slice(0,7)+'00']])
  c.fillRect(-1,-1,2,2)
  c.restore()
}

function landscape(width,water,x,y,size) {
  const sky=document.createElement('canvas')
  sky.width=width
  sky.height=water
  const c=sky.getContext('2d')
  let seed=84723
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  c.fillStyle=gradient(c.createLinearGradient(0,0,0,water),[
    [0,'#071825'],[.36,'#193240'],[.68,'#456068'],[.84,'#ba8b70'],[.94,'#ffbe78'],[1,'#ffdeb0']])
  c.fillRect(0,0,width,water)
  glow(c,x,y,size*2.8,size*1.95,'#66969180')
  glow(c,x,water,size*2.9,size*.95,'#ffbf7470')
  for(let i=0;i<960;i++) {
    const u=random()*width,v=random()**.76*water
    c.fillStyle=v<water*.64?'#fffce5':'#ffc482'
    c.globalAlpha=random()**2*.62
    c.fillRect(u,v,random()*1.4+.35,1)
  }
  c.globalAlpha=1
  for(let i=0;i<110;i++) {
    const u=random()*width,v=(.47+random()*.51)*water
    glow(c,u,v,width*(.025+.18*random()),water*(.002+random()*.019),i%2?'#ffe3ad10':'#122b3914')
  }

  const ridges=['#8c726a','#655a56','#423f40','#203238','#0a1e26']
  for(const [i,color] of ridges.entries()) {
    const noise=Float32Array.from({length:8192},()=>random()-.5)
    const base=water*(.972+.007*i)
    const offset=(i*2+1)*100
    c.fillStyle=gradient(c.createLinearGradient(0,base-.19*water,0,base),[[0,color],[1,color+(i===4?'ff':'b9')]])
    c.beginPath()
    c.moveTo(0,water)
    for(let u=0;u<=width;u++) {
      let value=0
      for(let scale=width*.19;scale>.6;scale*=.5) {
        const p=(u+offset)/scale, j=Math.floor(p)
        value+=((1-p+j)*noise[j%8192]+(p-j)*noise[(j+1)%8192])*Math.pow(scale/width,.74)
      }
      const d=Math.abs(u-x)/width
      const slope=max(0,d-.039*i+.035*sin(i*5+u/width*8))
      const top=base-water*(max(0,slope*(.86+i*.037)+value*.57-.026*i))
      c.lineTo(u,min(water+1,top))
    }
    c.lineTo(width,water)
    c.fill()
    if(i<4) glow(c,x,water,width*(.4-i*.04),water*.13,'#ffbf7b75')
  }
  for(let i=0;i<95;i++) {
    const u=x+(random()<.5?-1:1)*width*(.112+random()*.35)
    const v=water-2-random()**3*water*.012
    if(u>=width||u<0) continue
    const r=.35+.99*random()
    glow(c,u,v,r*7,r*5,'#ff863f60')
    c.fillStyle=i%3?'#ffce89':'#ffe2bc'
    c.fillRect(u,v,r*1.25,r)
  }
  const grain=c.getImageData(0,0,width,water)
  for(let i=0;i<grain.data.length;i+=4) {
    const diff=(random()-.5)*9
    for(let j=0;j<3;j++) grain.data[i+j]+=diff
  }
  c.putImageData(grain,0,0)
  return sky
}

function silk(c,{x,y,size},t,speak,hear,wait) {
  const radius=size*(1+speak*.13-hear*.1)
  const turns=t*.47
  c.save()
  c.translate(x,y+sin(t*.69)*size*.037)
  c.globalCompositeOperation='lighter'
  glow(c,0,0,radius*1.52,radius*1.32,hear>.25?'#48babb29':'#e0954d25')
  glow(c,0,0,radius*.83,radius*.67,'#ffd6ac1c')
  c.scale(radius,radius)
  c.rotate(-.29+.16*sin(.39*t))
  const steps=180
  const frame=[]
  for(let j=0;j<=steps;j++) {
    const a=tau*j/steps
    const twist=2*a+turns
    const wave=sin(3*a-t*.67)*(.14+speak*.12)+sin(2*a+t*.54)*.12
    const fold=sin(4*a+t*.64)*.1+speak*sin(5*a-2*t)*.12
    const r=.77+wave+wait*.08*sin(5*a+t*3)
    const band=.28+.10*cos(twist*2+turns)+.06*cos(3*a+turns)
    frame.push({
      dx:cos(a),dy:sin(a),r,z:.42*sin(2*a+turns)+fold+hear*.19*cos(3*a+turns),
      dr:cos(twist)*band,dz:sin(twist)*band,bend:.09*sin(twist+2*a-turns)
    })
  }
  const roll=.69+sin(t*.57)*.15+hear*.17
  const line=gradient(c.createLinearGradient(-.75,-.67,.7,.66),[
    [0,'#7bd7e7'],[.22,'#fcffef'],[.4,'#ffbe7c'],[.62,'#ffac62'],[.82,'#fff5d7'],[1,'#67ccd7']])
  c.strokeStyle=line
  c.lineJoin='round'
  for(let k=0;k<=84;k++) {
    const f=k/42-1
    c.beginPath()
    for(const p of frame) {
      const r=p.r+f*p.dr+f*f*p.bend
      const a=p.dy*r, z=p.z+f*p.dz
      const perspective=3.8/(3.8-a*sin(roll)-z*cos(roll))
      c.lineTo(p.dx*r*perspective,(a*cos(roll)-z*sin(roll))*perspective)
    }
    c.closePath()
    const rim=k===0 || k===84
    if(k%7===0) {
      c.globalAlpha=rim?.05:.012
      c.lineWidth=.044
      c.stroke()
    }
    c.globalAlpha=rim?.77:(.064+.083*Math.abs(f)**4+.035*sin(k*3+turns)+speak*.063)
    c.lineWidth=(rim?1.28:.87)/radius
    c.stroke()
  }
  for(let j=1;j<185;j++) {
    const a=j*2.39996+turns*(j%3===0?-.21:.14)
    const d=.48+(sin(j*722.1)*.5+.5)*.94
    const u=d*cos(a),v=.76*d*sin(a)+.22*sin(j+turns)
    const r=(.37+1.15*(j%13===0?1:.24))/radius
    c.globalAlpha=(.5+.49*cos(j*73+turns*4))*(.65+speak*.24)
    c.fillStyle=j%4?'#ffe0ac':'#fffce6'
    c.beginPath()
    c.arc(u,v,r,0,tau)
    c.fill()
  }
  c.restore()
}

function waterline(c,view,t,voice) {
  const {width,height,water,x,size}=view
  c.save()
  const n=height-water
  c.fillStyle='#081723'
  c.fillRect(0,water,width,n)
  const end=water-1
  const sky=view.mirror
  sky.getContext('2d').drawImage(c.canvas,0,0,width,water,0,0,width,water)
  for(let i=0;i<n;i++) {
    const depth=i/n
    const phase=t*.81-8*Math.log(.09+depth)
    const chop=sin(phase+i*.21)+.74*cos(phase*2.4+i*1.7)+.4*sin(i*.63-t)
    const crest=sin(i*93.41+t*1.3)*cos(.2*i+phase)
    const spread=1+depth*size*.13
    const shift=chop*spread*.52
    const sample=max(0,end-(i*1.16+spread*(crest+chop*.4))|0)
    c.globalAlpha=(.84-.44*depth)*(.83+.17*crest)
    c.drawImage(sky,0,min(end,sample),width,1,shift-1-spread,water+i,width+2+spread*2,1)
  }
  c.globalAlpha=1
  c.fillStyle=gradient(c.createLinearGradient(0,water,0,height),[[0,'#10293210'],[.64,'#14323a69'],[1,'#020c1bd6']])
  c.fillRect(0,water,width,n)
  c.globalCompositeOperation='lighter'
  for(let i=0;i<710;i++) {
    const depth=(i/710)**1.85
    const u=x+width*.55*sin(340.75*i)
    const wave=t*(.79+depth*.59)+i*17.345
    const power=(.5+.5*cos(wave))**3
    const reach=exp(-Math.abs(x-u)/size*1.9)
    c.fillStyle=i%4?'#ffc277':'#8cf5ed'
    c.globalAlpha=power*(reach*(.69+voice*.29)+.084)*(1-depth*.68)
    c.fillRect(u+sin(wave*.73)*depth*9,water+n*depth+sin(wave)*depth,1+(1+depth*5)*power*4,.7+.72*depth)
  }
  c.restore()
}

function composition(w,h) {
  const scale=min(devicePixelRatio || 1,Math.sqrt(1900000/(w*h)))
  const width=Math.round(w*scale),height=Math.round(h*scale)
  const portrait=w/h<1
  const water=Math.round(height*(portrait?.58:.68))
  const x=width*(portrait?.53:.738),y=height*(portrait?.346:.414)
  const size=portrait?min(width*.306,height*.175):min(width*.165,height*.205)
  const mirror=document.createElement('canvas')
  mirror.width=width
  mirror.height=water
  return {width,height,x,y,water,size,mirror,sky:landscape(width,water,x,y,size)}
}

export function createTide(canvas) {
  const c=canvas.getContext('2d',{alpha:false})
  const stage=canvas.parentElement
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  let view,mode,frame,previous=0,t=0
  let voice=0,listener=0,waiting=0,speak=0,hear=0,wait=0
  function draw(dt) {
    const {x,size,water,sky}=view
    const mix=(a,b,rate)=>a+(b-a)*(1-exp(-dt*rate))
    speak=mix(speak,voice,speak<voice?13:5)
    hear=mix(hear,listener,7)
    wait=mix(wait,waiting,3.5)
    t+=dt*(.82+speak*1.7+wait*.46)
    c.drawImage(sky,0,0)
    glow(c,x,water,size*(1+.17*sin(.75*t)),size*.21,'#ffb461a0')
    silk(c,view,t,speak,hear,wait)
    waterline(c,view,t,speak)
  }
  function animate(time) {
    frame=requestAnimationFrame(animate)
    const dt=(time-previous)/1000
    if(dt<.032) return
    previous=time
    draw(min(dt,.085))
  }
  function sync() {
    cancelAnimationFrame(frame)
    frame=0
    const w=stage.clientWidth,h=stage.clientHeight
    if(!c || !mode || document.hidden || !w || !h || stage.querySelector('#generated')) return
    if(!view || view.w!==w || view.h!==h) {
      view={w,h,...composition(w,h)}
      canvas.width=view.width
      canvas.height=view.height
    }
    draw(0)
    if(mode==='live' && !reduced.matches) {
      previous=performance.now()
      frame=requestAnimationFrame(animate)
    }
  }
  new ResizeObserver(sync).observe(stage)
  new MutationObserver(sync).observe(stage,{childList:true})
  reduced.addEventListener('change',sync)
  document.addEventListener('visibilitychange',sync)
  window.addEventListener('pageshow',sync)
  window.addEventListener('pagehide',()=>cancelAnimationFrame(frame))
  return {
    show(value) {
      if(value===mode) return
      mode=value
      if(!mode) {
        view=null
        canvas.width=canvas.height=1
      }
      sync()
    },
    respond(output,input,thinking) {
      voice=min(1,Math.sqrt(max(output,0))*1.85)
      listener=min(1,Math.sqrt(max(input,0))*2)
      waiting=thinking ? 1 : 0
    }
  }
}
