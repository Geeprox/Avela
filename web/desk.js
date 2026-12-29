// Plain data is the only surface shared by the planner, teacher and renderer.
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const text={type:'string'}
const choices=values=>({type:'string',enum:values})
const layouts=['list','route','note','board','ticket','ledger']
const changes=['show','keep','clear','prepare','reveal','discard']
const maxRows=32
export const ideasSchema={type:'array',maxItems:3,items:{type:'string'}}
export function teachingIdeas(rows) {
  if(Array.isArray(rows) && rows.length<=ideasSchema.maxItems &&
    rows.every(s=>line(s,120,true) && !/[\p{Bidi_Control}\p{Cc}]/u.test(s))) return rows
}
export function observedSpeech(message) {
  const copy={role:message.role,text:message.text.slice(-360)}
  if(message.voice===true) copy.voice=true
  if(message.gapBefore===true || message.text.length>360)copy.gapBefore=true
  if(message.role==='user') {
    for(const k of ['afterHint','possibleRepeat','overlapAfter','afterSpace','leftSpace','hintAvailable']) {
      if(message[k]===true)copy[k]=true
    }
    if(copy.afterHint)delete copy.hintAvailable
  }
  return copy
}
export const forecastSchema=object({
  change:choices(changes),brief:text,
  background:object({change:choices(changes),view:text}),
  highlight:text,opportunity:text
})
const materialSchema=object({layout:choices(layouts),kicker:text,title:text,
  rows:{type:'array',minItems:1,maxItems:maxRows,items:object({section:text,label:text,detail:text,aside:text})}})
const integer=(minimum,maximum)=>({type:'integer',minimum,maximum})
const maxQuotes=6
export const continuitySchema={
  remember:{type:'array',maxItems:maxQuotes,items:integer(0,17)},
  revise:{type:'array',maxItems:8,items:object({index:integer(0,maxRows-1),was:text,label:text,detail:text,aside:text})}
}
function quote(m) {
  return m && ['assistant','user'].includes(m.role) && !m.gapBefore && line(m.text,200,true)
}
function validQuotes(rows) {
  return Array.isArray(rows) && rows.length<=maxQuotes && rows.every(m=>exact(m,['text','role']) && quote(m))
}
// References can select complete lines, never generate commitments or attach private fields.
export function carryQuotes(indices,prior=[],recent=[]) {
  if(!Array.isArray(indices) || indices.length>maxQuotes || new Set(indices).size!==indices.length ||
    !validQuotes(prior) || !Array.isArray(recent))return
  const pool=[...prior,...recent]
  if(!indices.every(i=>within(i,0,pool.length-1) && quote(pool[i])))return
  const chosen=[]
  for(const index of [...indices].sort((a,b)=>a-b)) {
    const {role,text}=pool[index]
    if(!chosen.some(item=>item.role===role && item.text===text))chosen.push({role,text})
  }
  return chosen
}
export function amendment(material,edits) {
  if(!validMaterial(material) || !Array.isArray(edits) || !within(edits.length,1,8))return
  const rows=material.rows.slice(),seen=new Set()
  for(const edit of edits) {
    if(!exact(edit,['index','was','label','detail','aside']))return
    const {index,was,label,detail,aside}=edit
    if(!within(index,0,rows.length-1) || seen.has(index) || rows[index].label!==was)return
    seen.add(index)
    rows[index]={...rows[index],label,detail,aside}
  }
  const result={...material,rows}
  if(validMaterial(result))return result
}
const canvasSchema=object({
  drawing:object({height:integer(260,1100),paper:text,
    paths:{type:'array',minItems:1,maxItems:56,items:object({d:text,fill:text,stroke:text,width:integer(0,32),target:integer(0,maxRows)})}}),
  layout:choices(['canvas']),kicker:text,title:text,
  rows:{type:'array',minItems:1,maxItems:maxRows,items:object({label:text,detail:text,aside:text,
    x:integer(0,800),y:integer(0,1100)})}
})
export const visualSchema=object({change:choices(['show','keep','clear','prepare']),
  material:{anyOf:[materialSchema,canvasSchema,{type:'null'}]},opportunity:text})

function exact(value,names) {
  return value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===names.length && names.every(k=>Object.hasOwn(value,k))
}
function line(s,max,required=false) {
  return typeof s==='string' && (!required || !!s.trim()) && s.length<=max &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s) && s.isWellFormed()
}
const within=(n,min,max)=>Number.isInteger(n) && min<=n && n<=max
const paint=v=>typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v)
function validPath(d) {
  if(!line(d,520,true) || !/^M[0-9 ,MLHVQCZ.]+$/.test(d))return false
  const arity={M:2,L:2,H:1,V:1,Q:4,C:6,Z:0}
  for(const [,op,s] of d.matchAll(/([MLHVQCZ])([^MLHVQCZ]*)/g)) {
    const args=s.trim()?s.trim().split(/[, ]+/):[]
    if(!arity[op]) {if(args.length)return false;continue}
    if(!args.length || args.length%arity[op] || args.some(t=>!/^\d{1,4}(?:\.\d{1,3})?$/.test(t) || Number(t)>1400))return false
  }
  return true
}
function validDrawing({drawing:d,rows}) {
  return !!exact(d,['height','paper','paths']) && within(d.height,260,1100) && paint(d.paper) &&
    Array.isArray(d.paths) && within(d.paths.length,1,56) &&
    d.paths.every(p=>exact(p,['d','fill','stroke','width','target']) && validPath(p.d) &&
      [p.fill,p.stroke].every(v=>v==='none'||paint(v)) && within(p.width,0,32) && within(p.target,0,rows.length)) &&
    rows.every(r=>exact(r,['label','detail','aside','x','y']) && within(r.x,0,800) && within(r.y,0,d.height))
}
export function validMaterial(m) {
  if(!m || !line(m.title,62,true) || !line(m.kicker,48) || !Array.isArray(m.rows) || !within(m.rows.length,1,maxRows) ||
    !m.rows.every(r=>r && line(r.label,66,true) && line(r.detail,100) && line(r.aside,64)))return false
  if(m.layout==='canvas')return !!exact(m,['title','layout','kicker','rows','drawing']) && validDrawing(m)
  return !!exact(m,['title','layout','kicker','rows']) && layouts.includes(m.layout) &&
    m.rows.every(r=>exact(r,['label','detail','aside']) || exact(r,['section','label','detail','aside']) && line(r.section,56))
}
export function validVisual(r) {
  return !!exact(r,['change','material','opportunity']) && line(r.opportunity,180) &&
    (['show','prepare'].includes(r.change) ? validMaterial(r.material) : ['keep','clear'].includes(r.change) && r.material===null)
}
export function validForecast(r) {
  const proposal=(action,text,max)=>changes.includes(action) && line(text,max,['show','prepare'].includes(action))
  return !!exact(r,['change','brief','background','highlight','opportunity']) &&
    proposal(r.change,r.brief,520) && line(r.highlight,66) && line(r.opportunity,180) &&
    exact(r.background,['change','view']) && proposal(r.background.change,r.background.view,480)
}

export function checkedDesk(value) {
  if (!value || !line(value.opportunity,180)) return
  const {material,point,opportunity}=value
  if (material!==null && !validMaterial(material)) return
  if (point!==null && !(material && Number.isInteger(point) && point>=0 && point<material.rows.length)) return
  return {material,point,opportunity,...validQuotes(value.quotes) && {quotes:value.quotes},
    ...within(value.edition,1,1e9) && {edition:value.edition}}
}
// Live context events have a separate small token budget. Keep each event bounded,
// and refer to selections by their exact visible label even after a replacement.
export function facts({material:m,point,opportunity,quotes,edition},limit=4600) {
  const selected=point===null?null:m?.rows[point]
  const data={visible:m?.title||null,pointed:selected?.label??null,opportunity,...validQuotes(quotes) && {quotes}}
  if(edition)data.edition=edition
  if(!m)return data
  if(selected)data.item=selected
  if(m.drawing)data.map={size:[800,m.drawing.height],positions:m.rows.map(r=>[r.x,r.y])}
  const size=obj=>new TextEncoder().encode(JSON.stringify(obj)).length
  const rows=m.rows.map(({section,label,detail,aside})=>[section||'',label,detail,aside])
  const full={...data,kicker:m.kicker,rows}
  if(size(full)<=limit)return full
  // Preserve the exact item under the finger. Mark omitted details explicitly.
  const brief={...data,partial:true,rows:[]}
  for(const [section,label,,aside] of rows) {
    const row=[section,label,aside]
    if(size(brief)+size(row)+1>limit)break
    brief.rows.push(row)
  }
  return brief
}
