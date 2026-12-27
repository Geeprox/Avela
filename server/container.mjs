import {readFileSync,statSync,mkdirSync,constants,openSync,closeSync,fstatSync} from 'node:fs'
import {isAbsolute} from 'node:path'
import {timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {launch} from './app.mjs'
import {createProvider} from './provider.mjs'
import {serverFetch} from './egress.mjs'

const release=JSON.parse(readFileSync(new URL('../package.json',import.meta.url))).version
function secret(env,name) {
  const file=env[name+'_FILE']
  if(file && env[name]) throw new Error('Choose one secret source')
  let raw=env[name] || ''
  if(file) {
    if(!isAbsolute(file)) throw new Error('Expected absolute path')
    const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    try {
      const st=fstatSync(fd)
      if(!st.isFile() || st.size>16384) throw new Error('Invalid secret file')
      raw=readFileSync(fd,'utf8')
    } finally {closeSync(fd)}
  }
  const value=raw.trim()
  if(!value || !/^[!-~]+$/.test(value)) throw new Error('Invalid secret')
  return value
}

export function deployment(env) {
  const site=new URL(env.AVELA_PUBLIC_URL || 'http://127.0.0.1:41737/')
  const local=['127.0.0.1','localhost','[::1]'].includes(site.hostname)
  if(site.username || site.password || site.search || site.hash ||
    (site.protocol!=='https:' && !(local && site.protocol==='http:')) ||
    !/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(site.pathname))
    throw new Error('Use an HTTPS address ending in /')
  const gate=(!local || env.AVELA_GATEWAY_TOKEN || env.AVELA_GATEWAY_TOKEN_FILE)
    ? Buffer.from(secret(env,'AVELA_GATEWAY_TOKEN')) : null
  if(gate && gate.length<32) throw new Error('Short gateway token')
  const data=env.AVELA_DATA || '/data'
  const port=Number(env.AVELA_PORT || 41737)
  if(!isAbsolute(data) || !Number.isInteger(port) || port<1 || port>65535)
    throw new Error('Invalid application address')
  const key=secret(env,'OPENAI_API_KEY')
  const vault={status:async()=>'env',get:async()=>key}
  const hosted={origin:site.origin,prefix:site.pathname,host:site.host,release,data,
    bind:env.AVELA_BIND || '0.0.0.0',
    accept(req) {
      if(!gate) return true
      const actual=Buffer.from(req.headers['x-avela-gateway'] || '')
      return actual.length===gate.length && timingSafeEqual(actual,gate)
    }}
  const provider=createProvider({fetchImpl:serverFetch(env.AVELA_HTTPS_PROXY),
    liveModel:env.AVELA_LIVE_MODEL,model:env.AVELA_TEACHER_MODEL,
    imageModel:env.AVELA_IMAGE_MODEL,studioModel:env.AVELA_STUDIO_MODEL})
  return {port,hosted,provider,vault}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  try {
    const config=deployment(process.env)
    mkdirSync(config.hosted.data,{recursive:true,mode:0o700})
    if(!statSync(config.hosted.data).isDirectory()) throw new Error()
    const {server}=await launch(config)
    console.log('Avela '+release+' ready · '+(process.env.AVELA_HTTPS_PROXY?'proxy':'direct'))
    const stop=()=>{server.close();server.closeIdleConnections()}
    process.once('SIGTERM',stop)
    process.once('SIGINT',stop)
  } catch {
    console.error('Avela could not start. Check the public URL, port, secrets, data volume and proxy.')
    process.exitCode=1
  }
}
