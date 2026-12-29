import {isVoice} from './live-voices.js'
import {validMaterial} from './desk.js'

export const guestBounds={partner:40,opening:400,place:80,skill:100,hint:160}
export function invitation(input) {
  if (!input || !isVoice(input.voice)) return
  const next={voice:input.voice}
  for (const [key,max] of Object.entries(guestBounds)) {
    const value=input[key]
    if (typeof value!=='string' || !value.trim() || value.length>max ||
        !value.isWellFormed() || /[\p{Cc}\p{Bidi_Control}]/u.test(value)) return
    next[key]=value.trim()
  }
  if(input.edition!=null && input.edition!==0) {
    if(!Number.isSafeInteger(input.edition) || input.edition<1)return
    next.edition=input.edition
  }
  return next
}

// Everything the speaker gets about the situation is also visible to the learner.
export function sharedGuest({partner,opening,voice}) {
  return {partner,opening,voice}
}

// Only an explicitly shared, displayed edition. Never send the whole teacher desk.
export function publicPage({material,point,edition}={},reference) {
  if(!Number.isSafeInteger(reference) || reference<=0 || edition!==reference || !validMaterial(material) ||
    point!==null && (!Number.isInteger(point) || !material.rows[point]))return
  return {edition,point,material}
}
export function publicFacts(page) {
  const allowed=publicPage(page,page?.edition)
  if(!allowed)return
  const {material,edition,point}=allowed
  const rows=material.rows.map(({section,label,detail,aside,x,y})=>({section,label,detail,aside,x,y}))
  return {edition,title:material.title,kicker:material.kicker,rows,point}
}
