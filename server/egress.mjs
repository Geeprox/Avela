import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import {Readable} from 'node:stream'

function refused() {
  return Object.assign(new Error('代理暂时无法连接。'),{code:'AVELA_TUNNEL_REFUSED'})
}

// The proxy only sees CONNECT. The model request, including the bearer and
// multipart boundaries, is sent inside a certificate-checked TLS connection.
function connect(proxy,signal) {
  return new Promise((resolve,reject)=>{
    const tunnel=http.request(proxy,{method:'CONNECT',path:'api.openai.com:443',
      headers:{host:'api.openai.com:443'},agent:false,signal})
    tunnel.once('error',()=>reject(refused()))
    tunnel.once('connect',(res,socket,head)=>{
      if(res.statusCode!==200 || head.length || signal?.aborted) {
        socket.destroy()
        return reject(refused())
      }
      resolve(socket)
    })
    tunnel.end()
  })
}

export function serverFetch(address) {
  const proxy=address ? new URL(address) : null
  if(proxy && (proxy.protocol!=='http:' || proxy.pathname!=='/' ||
    proxy.username || proxy.password || proxy.search || proxy.hash)) throw TypeError('请输入 HTTP 代理地址。')
  return async (url,options={})=>{
    const target=new URL(url)
    if(target.origin!=='https://api.openai.com' || !target.pathname.startsWith('/v1/') ||
      target.username || target.password) throw TypeError('不支持的模型地址。')
    if(!proxy) return fetch(target,{...options,redirect:'error'})
    const request=new Request(target,options)
    const signal=request.signal
    const headers=Object.fromEntries(request.headers)
    const body=request.body ? Buffer.from(await request.arrayBuffer()) : undefined
    if(body) headers['content-length']=String(body.length)
    headers['accept-encoding']='identity'
    signal.throwIfAborted()
    const socket=await connect(proxy,signal)
    try {
      signal.throwIfAborted()
      const agent=new https.Agent({keepAlive:false})
      agent.createConnection=()=>tls.connect({socket,servername:target.hostname,rejectUnauthorized:true,signal})
      return await new Promise((resolve,reject)=>{
        const req=https.request(target,{agent,method:request.method,headers,signal},res=>{
          const status=res.statusCode
          if(status<200 || status>=300) {
            res.destroy()
            return resolve(new Response(null,{status}))
          }
          const empty=status===204 || status===205
          if(empty) res.resume()
          resolve(new Response(empty?null:Readable.toWeb(res),{status}))
        })
        req.once('error',reject)
        req.end(body)
      })
    } catch(err) {
      socket.destroy()
      throw err
    }
  }
}
