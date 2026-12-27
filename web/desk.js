// Plain data is the only surface shared by the planner, teacher and renderer.
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const text={type:'string'}
const choices=values=>({type:'string',enum:values})
const layouts=['list','route','note']
const materialSchema=object({layout:choices(layouts),kicker:text,title:text,
  rows:{type:'array',minItems:1,maxItems:6,items:object({label:text,detail:text,aside:text})}})
export const visualSchema=object({change:choices(['show','keep','clear']),
  material:{anyOf:[materialSchema,{type:'null'}]},opportunity:text})

function exact(value,names) {
  return value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===names.length && names.every(k=>Object.hasOwn(value,k))
}
function line(s,max,required=false) {
  return typeof s==='string' && (!required || !!s.trim()) && s.length<=max &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s) && s.isWellFormed()
}
export function validMaterial(m) {
  return !!exact(m,['title','layout','kicker','rows']) && layouts.includes(m.layout) &&
    line(m.title,62,true) && line(m.kicker,48) && Array.isArray(m.rows) && m.rows.length>=1 && m.rows.length<=6 &&
    m.rows.every(r=>exact(r,['label','detail','aside']) && line(r.label,66,true) && line(r.detail,100) && line(r.aside,64))
}
export function validVisual(r) {
  return !!exact(r,['change','material','opportunity']) && line(r.opportunity,180) &&
    (r.change==='show' ? validMaterial(r.material) : ['keep','clear'].includes(r.change) && r.material===null)
}
export function checkedDesk(value) {
  if (!value || !line(value.opportunity,180)) return
  const {material,point,opportunity}=value
  if (material!==null && !validMaterial(material)) return
  if (point!==null && !(material && Number.isInteger(point) && point>=0 && point<material.rows.length)) return
  return {material,point,opportunity}
}
// Live context events have a separate small token budget. Keep each event bounded,
// and refer to selections by their exact visible label even after a replacement.
export function facts(desk) {
  const {material:m,point,opportunity}=desk
  const key=m?.title
  const rows=m?.rows.map(({label,detail,aside})=>[label,detail,aside])
  return {visible:key||null,rows,pointed:point===null ? null : rows?.[point]?.[0],opportunity}
}
