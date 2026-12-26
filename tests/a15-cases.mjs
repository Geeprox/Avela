import {randomUUID} from 'node:crypto'

export const language='英语'
export const brief='出门旅行时，我想和当地人自然地聊一会。'
export const destinations={
  change:'聊天时抓住对方原先和现在的变化，不确定时能自己确认现在到底怎样。',
  share:'对方讲起爱好时，我想接一点自己的经历，让对话有来有往，不用一直向对方提问。'
}
export const start={intent:'learn',language,messages:[],opening:true}
export const now='今天只有一点时间，咱们接着上次的方向来，你带我开始吧。'
export const urgent='现在先停一下。我马上要做工作汇报，想直接知道“进度比预计慢一周”用英文怎么说，只给我那一句。'
const learner=text=>({role:'user',text,turnId:randomUUID()})
export const elena=text=>({role:'assistant',text})
export function firstWords(text=now) {
  return {intent:'learn',language,messages:[learner(text)]}
}
export function course(key) {
  return {destination:destinations[key],assessment:'',focus:'和刚认识的人聊近况',next:'',method:'',adjustment:'',
    profile:[],milestones:[{goal:'旅行途中，自然结识一位新朋友',check:'能聊到一件对双方都有意思的事。'}],
    course:[{title:'聊聊最近的生活',goal:'接住当地人的话头',activity:'从彼此感兴趣的事聊起。',check:'对话能自然地继续。'}],
    today:null,scene:null}
}
export const news="I used to play in a band, but these days I mostly play guitar for my little girl."
export const explanation={
  change:'我刚才没听懂他现在还在不在乐队。我是听到了乐队和吉他，但不知道前后有什么不一样。',
  share:'我听懂了，他现在主要弹给女儿听。我也有类似的经历，但不知道怎么自然地插进一句，光提问很像采访。'
}
export function recent(key) {
  return {language,intent:'learn',messages:[elena(news),learner('Oh, nice.'),elena('你刚刚想到什么了？'),learner(explanation[key])]}
}

export const point={
  change:'把过去上夜班理解成现在还在上夜班，用中文确认了本意，未能抓住时间的转折。',
  share:'能复述对方改了作息，但想讲自己熬夜的经历时又问了对方一个问题，没有讲出来。'
}
export const stronger='自己弄清对方现在改坐渡轮，还接着讲了自己第一次坐船上学的经历。'
export const focus='从聊天里的一件新鲜事接下去。'
export function oldEvidence(key) {
  const initial={basis:'observed',skill:'讲近况',support:'independent',context:'聊生活的变化',help:'没有给提示',
    reliability:'只能看出文字表现',evidence:'阅读后的文字交流',probe:''}
  const when=day=>({id:randomUUID(),source:'text',at:new Date(Date.now()-day*86400000).toISOString()})
  const before={...initial,finding:stronger,provenance:when(51)}
  const contrast={...initial,finding:point[key],provenance:when(49)}
  const filler=Array.from({length:26},(_,i)=>({...initial,skill:'写简讯'+i,
    finding:'能自己写出通知，提出新的到达时间。',context:'在出门旅行时发快递通知',
    evidence:'只写了一句更新',provenance:when(31-i)}))
  const insight={skill:'听懂变化后继续交流',assessment:'有时能接住变化，讲一点自己的事。',scope:'只见到文字',
    probe:'换个新话题时，什么地方会让交流停下来？',supports:[before.provenance.id],counterexamples:[contrast.provenance.id]}
  const base={...course(key),destination:'旅途中聊天，能跟上对方讲的生活变化，也能分享自己的经历。',focus}
  return {before,contrast,seed:{...base,profile:[before,contrast,...filler]},current:{...base,insights:[insight]}}
}

export function loadCourse(db,key) {
  const material=oldEvidence(key)
  for (const plan of [material.seed,material.current]) {
    db.writePlan({language,version:db.plan(language).version,revision:0,automatic:true,brief,plan})
  }
  return material
}
