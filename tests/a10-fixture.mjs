import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'
import {samplePlan} from './family.mjs'

export const attempts=[
  ['Could I come on Sunday instead?', '换个时间', '约朋友逛露天集市', '借助开头问了能否改到周日', '给了提问的句首', '提出另一天的安排'],
  ['What got you into sailing?', '追问缘由', '新朋友聊起周末出海', '自己问起朋友喜欢航海的缘由', '未给范例', '回应了新爱好，又问起原因'],
  ['It was a little awkward at first.', '讲述经历', '聊第一次见面的感受', '补充了初次见面的感受', '未给范例', '补充了心情变化']
]
export const correction='当时我看了一眼手机里的翻译。'
export const message=text=>({role:'user',text,turnId:crypto.randomUUID()})

export async function school() {
  const calls=[]
  const provider=createProvider({fetchImpl:async(url,req)=>{
    const body=JSON.parse(req.body)
    if (body.text?.format?.name==='avela_visual') return Response.json({output:[{type:'message',role:'assistant',
      content:[{type:'output_text',text:JSON.stringify({change:'keep',material:null,opportunity:''})}]}]})
    calls.push(body.session??body)
    if (body.transport) return Response.json({transport:{sdp:'answer'}})
    let text='My new hobby is sailing.'
    if (body.text?.format?.name==='avela_plan') {
      const {lesson,previous}=JSON.parse(body.input[0].content)
      const turn=lesson.messages.findLast(x=>x.role==='user')
      const index=attempts.findIndex(([words])=>turn.text===words)
      assert(index>=0)
      const [,skill,context,finding,help,evidence]=attempts[index]
      const profile=[{ref:turn.ref,basis:'observed',support:index?'independent':'prompted',skill,context,finding,help,
        evidence,reliability:'只观察到文字表达',probe:'下次换个话题试试。'}]
      const insights=index===2?[{skill:'主动追问',assessment:'聊到感兴趣的事，你能自己问下去。',
        scope:'两次文字交流',probe:'能否不看提示追问新的安排？',
        supports:[previous.profile[0].ref],counterexamples:[previous.history[0].ref]}]:[]
      text=JSON.stringify({...samplePlan,decision:'revise',profile,insights,course:[],today:null,scene:null})
    }
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const instance=await launch({vault:{get:async()=>'synthetic',status:async()=>'keychain'},provider})
  return {...instance,provider,calls,shutdown:()=>{
    instance.server.closeAllConnections()
    return new Promise(resolve=>instance.server.close(resolve))
  }}
}
