// Use a bundled preview solely to exercise the browser decoder. The provider
// transcript and classroom facts are synthetic and tested separately.
import {readFileSync} from 'node:fs'
export const clip={speaker:'站台广播',line:'Five minutes late.',voice:'coral',speed:0.85}
export const mp3=readFileSync(new URL('../web/voices/bailin.mp3',import.meta.url)).toString('base64')
export const forecast={change:'keep',brief:'',background:{change:'keep',view:''},highlight:'',opportunity:''}
export const take=(transcript=clip.line,data=mp3)=>({choices:[{finish_reason:'stop',message:{audio:{transcript,data}}}]})
