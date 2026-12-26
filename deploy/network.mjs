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
export async function transport(url,options,execute=spawn,proxy) {
  const input=new Request(url,options)
  const headers=Array.from(input.headers,([name,value])=>name+': '+value+'\n').join('')
  const body=input.body && Buffer.from(await input.arrayBuffer())
  const args=['-q','--silent','--connect-timeout','10','--max-time','190','--proto','=https',
    '--header','@-','--write-out','\n%{http_connect} %{response_code} %{size_upload}','--request',input.method]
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
      if (proxy && code===56 && /^[45]\d{2} 000 0$/.test(info))
        return reject(Object.assign(new Error('Proxy refused tunnel'),{code:'AVELA_TUNNEL_REFUSED'}))
      const match=/^\d{3} ([2-5]\d{2}) \d+$/.exec(info)
      if (code!==0 || !match) return fail()
      const status=Number(match[1])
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

export function macFetch() {
  if (process.platform!=='darwin') return globalThis.fetch
  return async (url,options)=>{
    if (new URL(url).origin!=='https://api.openai.com') throw new Error('Unexpected model host')
    const {stdout}=await run('/usr/sbin/scutil',['--proxy'],{encoding:'utf8',timeout:2500})
    return transport(url,options,spawn,loopbackProxy(stdout))
  }
}
