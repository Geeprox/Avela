import {isVoice} from './live-voices.js'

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
  return next
}

// Everything the speaker gets about the situation is also visible to the learner.
export function sharedGuest({partner,opening,voice}) {
  return {partner,opening,voice}
}
