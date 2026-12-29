import {restrictions} from '../web/thread.js'
import {macFetch} from './network.mjs'
import {request} from 'node:https'
import {createProvider} from '../server/provider.mjs'

export const routes=new Set(['/api/chat','/api/clip','/api/reflect','/api/transfer','/api/live','/api/plan','/api/scenario','/api/check','/api/backdrop','/api/visual','/api/coach','/api/connectivity'])
export const teacher=createProvider({fetchImpl:macFetch(),liveModel:process.env.AVELA_LIVE_MODEL,model:process.env.AVELA_TEACHER_MODEL,imageModel:process.env.AVELA_IMAGE_MODEL,studioModel:process.env.AVELA_STUDIO_MODEL})

export function pairedRequest({tls,headers,path,signal},phase,input) {
  return new Promise((resolve,reject)=>{
    const outgoing=request({...tls,signal,path,method:'POST',headers:{...headers,'x-avela-classroom':phase},agent:false},res=>{
      const chunks=[]
      res.on('error',reject)
      res.on('data',x=>chunks.push(x))
      res.on('end',()=>{
        try {
          const data=JSON.parse(Buffer.concat(chunks).toString())
          if (res.statusCode!==200) return reject({status:res.statusCode,safeMessage:data.error})
          if (data.phase!==phase) throw new Error()
          resolve(data)
        } catch {reject(new Error('NAS response'))}
      })
    })
    outgoing.on('error',reject)
    outgoing.setTimeout(12000,()=>outgoing.destroy(new Error('NAS timeout')))
    outgoing.end(JSON.stringify(input))
  })
}

// Only the paired process can set the internal phase header. No credential crosses this boundary.
export async function teach({path,input,signal,vault,exchange,provider=teacher}) {
  if (!routes.has(path)) throw new Error()
  if (path==='/api/connectivity') return provider.connectivity(signal)
  const {learnerSession,...lesson}=input
  const limits=restrictions(lesson.messages)
  if (limits.privateSession) lesson.memoryRevision=null
  if (limits.noAssessment) lesson.intent='free'
  if (limits.stopComparison) lesson.comparison=false
  const {language,version,memoryRevision,auto,phase}=lesson
  const guard={learnerSession,language,version,memoryRevision,auto,phase,operation:lesson.operation,intent:lesson.intent,background:lesson.background}
  const prepared=await exchange('prepare',input)
  if (prepared.replayed) return prepared
  const followUp=path==='/api/transfer' && lesson.sourceId!==undefined
  lesson.comparison=prepared.comparison===true
  if (lesson.comparison) Object.assign(guard,{comparison:true,studyId:lesson.studyId})
  if (followUp) {
    if (!lesson.comparison || (phase==='assess' && !prepared.verified))
      throw {status:409,safeMessage:'请重新打开这次练习。'}
    const {challenge,sourceId,support,elapsedMs}=lesson
    Object.assign(guard,{challenge,sourceId,support,elapsedMs})
    if (prepared.verified) Object.assign(lesson,prepared.verified)
  }
  const {context,prior}=prepared
  signal.throwIfAborted()
  let answer
  try {
    const key=await vault.get()
    if (!key) throw {status:401,message:'请先配置 Avela 项目密钥。'}
    answer=await provider[path.slice(5)](lesson,key,signal,context,prior)
  } catch(err) {
    if (path==='/api/plan' && lesson.background===true) await exchange('failed',guard).catch(()=>{})
    if (Number.isInteger(err.status) && err.status>=400 && err.status<=599)
      throw {status:err.status,safeMessage:err.message}
    throw {status:502,safeMessage:'暂时无法联系老师。'}
  }
  signal.throwIfAborted()
  if (path==='/api/plan') {
    const {record}=await exchange('finish',{...guard,plan:answer.plan,unchanged:answer.unchanged})
    return {record,usage:answer.usage}
  }
  if (followUp) {
    const {task,usage,status,feedback,medium,exchange:outcome}=answer
    const {result}=await exchange('finish',{...guard,checked:prior.version,result:{task,usage,status,feedback,
      ...medium && {medium,exchange:outcome}}})
    return result
  }
  if (learnerSession || Number.isSafeInteger(memoryRevision))
    await exchange('finish',{...guard,checked:prior?.version})
  return answer
}

export async function handleTeacher({req,res,path,headers,tls,vault,reply}) {
  const abort=new AbortController()
  let background=false
  res.once('close',()=>{if (!res.writableFinished && !background) abort.abort()})
  const signal=abort.signal
  const exchange=(phase,input)=>pairedRequest({tls,headers,path,signal},phase,input)
  try {
    const chunks=[]
    let length=0
    for await (const chunk of req) {
      length+=chunk.length
      if (length>512*1024) return reply(413,{error:'内容过长，请分段发送。'})
      chunks.push(chunk)
    }
    let input
    try {input=JSON.parse(Buffer.concat(chunks).toString())} catch {}
    if (!input || typeof input!=='object' || Array.isArray(input)) return reply(400,{error:'请求格式无效。'})
    // The NAS must still approve the operation before the Mac contacts the model.
    background=path==='/api/plan' && input.auto===true && input.background===true
    const answer=await teach({path,input,signal,exchange,vault})
    reply(200,answer)
  } catch(err) {
    if (err.safeMessage) return reply(err.status,{error:err.safeMessage})
    reply(503,{error:'暂时无法连接家庭课堂，请检查 NAS 和本机钥匙串。'})
  }
}
