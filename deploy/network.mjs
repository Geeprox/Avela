import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'

const run=promisify(execFile)

// Follow the system's local HTTPS proxy across network changes.
// Do not send a failed proxy request a second time via another route.
export function loopbackProxy(settings) {
  const read=key=>settings.match(new RegExp('^\\s*'+key+'\\s*:\\s*([^\\s]+)\\s*$','m'))?.[1]
  const host=read('HTTPSProxy'),port=Number(read('HTTPSPort'))
  if (read('HTTPSEnable')==='1' && ['localhost','127.0.0.1'].includes(host) &&
      Number.isInteger(port) && port>0 && port<=65535) return 'http://'+host+':'+port
}

// macOS curl reads the headers and body on separate anonymous pipes. No secret,
// dialog text or image goes to argv, environment, a temporary file or a log.
export async function transport(url,options,execute=spawn,proxy,measure) {
  const input=new Request(url,options)
  const headers=Array.from(input.headers,([name,value])=>name+': '+value+'\n').join('')
  const body=input.body && Buffer.from(await input.arrayBuffer())
  const args=['-q','--silent','--connect-timeout','10','--max-time','190','--proto','=https',
    '--header','@-','--write-out','\n%{http_connect} %{response_code} %{size_upload} %{time_connect} %{time_appconnect} %{time_starttransfer} %{time_total}','--request',input.method]
  if (proxy) args.push('--proxy',proxy)
  if (body) args.push('--data-binary','@/dev/fd/3')
  args.push('--url',input.url)
  input.signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const process=execute('/usr/bin/curl',args,{env:{PATH:'/usr/bin:/bin'},stdio:['pipe','pipe','ignore',body?'pipe':'ignore'],signal:input.signal})
    const chunks=[]
    let size=0
    const fail=()=>reject(new Error('Model transport unavailable'))
    process.once('error',fail)
    process.stdout.once('error',fail)
    process.stdout.on('data',chunk=>{
      size+=chunk.length
      if (size>18*1024*1024) {process.kill();fail()}
      else chunks.push(chunk)
    })
    process.once('close',code=>{
      const response=Buffer.concat(chunks)
      const end=response.lastIndexOf(10)
      if (end<0) return fail()
      const info=response.subarray(end+1).toString()
      if (!/^\d{3} \d{3} \d+(?: \d+\.\d+){4}$/.test(info)) return fail()
      const [tunnel,status,uploaded,tcp,tls,firstByte,total]=info.split(' ').map(Number)
      const refused=proxy && code===56 && tunnel>=400 && tunnel<=599 && status===0 && uploaded===0 && tls===0
      if (measure) {
        const ms=value=>Math.round(value*1000)
        measure({tunnel,status,uploaded,tcpMs:ms(tcp),tlsMs:ms(tls),firstByteMs:ms(firstByte),totalMs:ms(total)})
      }
      if (proxy && code===28 && tunnel===200 && status===0 && uploaded===0 && tls===0 && firstByte===0)
        return reject(Object.assign(new Error('Handshake timeout'),{code:'AVELA_BEFORE_TLS'}))
      if (refused)
        return reject(Object.assign(new Error('Proxy refused tunnel'),{code:'AVELA_TUNNEL_REFUSED',tunnel}))
      if (code!==0 || status<200 || status>=600) return fail()
      // Live creates a session with 201, while Responses and Images return 200.
      const hasBody=status<300 && status!==204 && status!==205
      resolve(new Response(hasBody?response.subarray(0,end):null,{status}))
    })
    process.stdin.on('error',fail)
    process.stdin.end(headers)
    if (body) {
      process.stdio[3].on('error',fail)
      process.stdio[3].end(body)
    }
  })
}

function studioRequest(url,body) {
  if(url==='https://api.openai.com/v1/images/generations') return true
  if(url==='https://api.openai.com/v1/chat/completions') {
    try {return JSON.parse(body)?.model==='gpt-audio-1.5'} catch {return false}
  }
  if(url!=='https://api.openai.com/v1/responses') return false
  try {return ['avela_scenario','avela_visual'].includes(JSON.parse(body)?.text?.format?.name)}
  catch {return false}
}
export async function throughProxy(url,options,proxy,{execute,measure}={}) {
  const live=proxy && url==='https://api.openai.com/v1/live/sessions' &&
    options.method==='POST' && typeof options.body==='string'
  // Retry only known studio requests before a TLS session or payload exists.
  const studio=proxy && options.method==='POST' && typeof options.body==='string' &&
    studioRequest(url,options.body)
  for (let attempt=1;;attempt++) {
    options.signal?.throwIfAborted()
    try {
      return await transport(url,options,execute,proxy,measure)
    } catch (error) {
      const rejected=error.code==='AVELA_TUNNEL_REFUSED' && [502,503,504].includes(error.tunnel)
      if (live && attempt<3 && rejected) continue
      if (studio && attempt<2 && (rejected || error.code==='AVELA_BEFORE_TLS')) continue
      throw error
    }
  }
}

export function macFetch() {
  if (process.platform!=='darwin') return globalThis.fetch
  return async (url,options)=>{
    if (new URL(url).origin!=='https://api.openai.com') throw new Error('Unexpected model host')
    const {stdout}=await run('/usr/sbin/scutil',['--proxy'],{encoding:'utf8',timeout:2500})
    return throughProxy(url,options,loopbackProxy(stdout))
  }
}
