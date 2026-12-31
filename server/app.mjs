import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomBytes, createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createLearners } from './learners.mjs'
import { pathToFileURL } from 'node:url'
import { createProvider } from './provider.mjs'
import { restrictions } from '../web/thread.js'
import {liveVoices} from '../web/live-voices.js'
import { library, recall, learningClues } from './recall.mjs'
import { createReviews } from './reviews.mjs'
import {createChecks,scopeLesson} from './checks.mjs'
import {createFiles} from './files.mjs'

const assets = new Map([
  ['/', 'text/html; charset=utf-8'],
  ['/favicon.svg', 'image/svg+xml'],
  ['/classroom.css', 'text/css; charset=utf-8'],
  ['/studio.css','text/css; charset=utf-8'],
  ['/carriage.css', 'text/css; charset=utf-8'],
  ['/transfer.css', 'text/css; charset=utf-8'],
  ['/guest.js','text/javascript; charset=utf-8'],
  ['/partner.js','text/javascript; charset=utf-8'],
  ['/learners.css', 'text/css; charset=utf-8'],
  ['/learners.js', 'text/javascript; charset=utf-8'],
  ['/scenarios.js', 'text/javascript; charset=utf-8'],
  ['/journey.js','text/javascript; charset=utf-8'],
  ['/journey.css','text/css; charset=utf-8'],
  ['/today.css','text/css; charset=utf-8'],
  ['/planning.js', 'text/javascript; charset=utf-8'],
  ['/scenes/airport.webp','image/webp'],['/scenes/bookshop.webp','image/webp'],
  ['/memory.css', 'text/css; charset=utf-8'],
  ['/scenes/desk.webp','image/webp'],['/scenes/coast.webp','image/webp'],
  ['/scenes/inlet.svg','image/svg+xml'],
  ...liveVoices.map(({id})=>['/voices/'+id+'.mp3','audio/mpeg']),
  ...['classroom','listening','tide','coast','folio','spreads','voice','audition','live-voices','voice-picker','thread','evidence','icons','memory','schedule','coach','desk','studio','transfer'].map(name => ['/' + name + '.js','text/javascript; charset=utf-8']),
  ...['harbour','train'].flatMap(place => [
    ['/scenes/' + place + '.webp','image/webp'], ['/scenes/' + place + '.mp3','audio/mpeg']
  ])
])
const policy = [
  "default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'",
  "form-action 'none'", "media-src 'self' blob:", "img-src 'self' blob:", "connect-src 'self'"
].join('; ')

function json(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

async function parse(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 512 * 1024) return null
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString())
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {}
  return null
}

export async function launch({port = 0, edge, hosted, vault, memoryFile = ':memory:', provider = createProvider({
  liveModel: process.env.AVELA_LIVE_MODEL, model: process.env.AVELA_TEACHER_MODEL, imageModel:process.env.AVELA_IMAGE_MODEL, studioModel:process.env.AVELA_STUDIO_MODEL
})} = {}) {
  if (hosted && edge) throw new Error('Choose one server mode')
  vault ??= (await import('./credentials.mjs')).credentials
  const local = library(memoryFile)
  const root = hosted?.data ?? edge?.data ?? (memoryFile === ':memory:' ? null : dirname(memoryFile))
  const learners = createLearners(root ? join(root,'learners.sqlite') : ':memory:')
  const files=(edge || hosted) && createFiles({spawn:edge?.spawn})
  const learnerFile=id=>join(root,'learners',id,'teacher.sqlite')
  const ephemeral = new Map()
  const reviews = createReviews()
  const checks=createChecks()
  function personal(id) {
    if (root) return library(learnerFile(id))
    if (!ephemeral.has(id)) ephemeral.set(id,library(':memory:'))
    return ephemeral.get(id)
  }
  const listen = edge?.listen ?? createServer
  const ticket = randomBytes(32).toString('base64url')
  let configuring = false
  const server = listen({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const host = hosted?.host ?? edge?.host ?? '127.0.0.1:' + server.address()?.port
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy', policy)
    res.setHeader('Permissions-Policy','microphone=(self), camera=(), geolocation=()')
    const fail = (code, error) => json(res, code, {error})
    if (hosted && !hosted.accept(req)) return fail(403,'请从已授权的课堂入口进入。')
    if (req.headers.host !== host) return fail(403,'请在本机打开课堂。')
    if (edge && !req.socket.authorized) return fail(403,'需要已配对的客户端。')
    if (edge || hosted) res.setHeader('X-Avela-Release',(edge || hosted).release)
    const path = req.url.split('?')[0]
    if (hosted && !path.startsWith(hosted.prefix)) return fail(404,'找不到此页面。')
    const pathname = hosted ? path.slice(hosted.prefix.length-1) : path
    const route = pathname==='/favicon.ico' ? '/favicon.svg' : pathname
    const abort = new AbortController()
    let job,review
    res.on('close', () => { if (!res.writableFinished && !job) abort.abort() })
    let memories = local
    let person = null
    let session
    try {
      if (req.method === 'GET' && assets.has(route)) {
        const file = route === '/' ? '/index.html' : route
        const bytes = await readFile(new URL('../web' + file, import.meta.url))
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
        const headers = { 'Content-Type':assets.get(route), 'Accept-Ranges':'bytes' }
        if (route.startsWith('/voices/')) headers['Cache-Control']='private, max-age=604800'
        if (range) {
          const start = Number(range[1]), last = Math.min(Number(range[2] || bytes.length - 1), bytes.length - 1)
          if (start > last) return fail(416, '片段超出范围。')
          res.writeHead(206, {...headers,'Content-Range': 'bytes '+start+'-'+last+'/'+bytes.length,'Content-Length': last-start+1})
          return res.end(bytes.subarray(start, last+1))
        }
        res.writeHead(200, {...headers,'Content-Length':bytes.length})
        return res.end(bytes)
      }
      if (req.method !== 'POST' || !route.startsWith('/api/')) return fail(404, '找不到此页面。')
      const bearer = req.headers.authorization
      const allowed = hosted ? req.headers['x-avela-request']==='1' : edge ? /^Bearer [a-f0-9]{64}$/.test(bearer) : bearer === 'Bearer ' + ticket
      if (req.headers.origin !== (hosted?.origin ?? 'http://' + host) || !allowed)
        return fail(403, '请从启动 Avela 时打开的窗口进入。')
      if (req.headers['content-type'] !== 'application/json') return fail(415,'请求格式无效。')
      const body = await parse(req)
      if (!body) return fail(400,'内容过长或无法读取。')
      session = body.learnerSession
      delete body.learnerSession
      try {
        if (route==='/api/learners/list') return json(res,200,learners.list())
        if (route==='/api/learners/enter') {
          const account=await learners.enter(body)
          return json(res,200,{...account,voiceId:learners.voice(account.token)})
        }
        if (route==='/api/learners/voice') return json(res,200,learners.setVoice(session,body.voiceId))
        if (route==='/api/learners/leave') {
          if (files) {
            try {memories=await files.open(learnerFile(learners.resolve(session).id))}
            catch(err) {
              if (err.status===401) return json(res,200,{ok:false})
              throw err
            }
          }
          const ok=learners.leave(session)
          if (ok) {
            reviews.revoke({session})
            checks.revoke({session})
          }
          return json(res,200,{ok})
        }
        if (session !== undefined) person=learners.resolve(session)
        if (route==='/api/learners/current') return json(res,200,person && {...person,voiceId:learners.voice(session)})
        if (route==='/api/live' && person) body.voiceId=learners.voice(session)
      } catch(error) {
        if ([400,401,409].includes(error.status)) return fail(error.status,error.message)
        return fail(503,'学习档案暂不可用。')
      }
      const phase=edge && req.headers['x-avela-classroom']
      if (hosted) {
        if (route==='/api/status') return json(res,200,{
          key:await vault.status(),models:provider.models,hosted:true,mac:false
        })
        if (route==='/api/configure' || route==='/api/remove') return fail(404,'请由服务管理员管理密钥。')
        if (!person) return fail(401,'请选择学习者。')
        memories=files.access(learnerFile(person.id),()=>learners.resolve(session))
      } else if (edge) {
        if (route === '/api/status') return json(res,200,{
          key:req.headers['x-avela-status'] || 'missing', models:provider.models, mac:true, nas:true
        })
        if (route === '/api/configure' || route === '/api/remove') return fail(404,'请在本机管理密钥。')
        const file=person ? learnerFile(person.id) :
          join(edge.data,createHash('sha256').update(bearer).digest('hex'),'teacher.sqlite')
        try {
          memories=await files.open(file)
          if (abort.signal.aborted) return
          if (person) learners.resolve(session)
        } catch(err) {
          if (err.status===401) return fail(401,err.message)
          return fail(503,'档案暂不可用。')
        }
      } else if (person) memories=personal(person.id)
      if (route === '/api/status')
        return json(res,200,{key:await vault.status(),models:provider.models,mac:process.platform === 'darwin'})
      if (route === '/api/configure' || route === '/api/remove') {
        if (configuring) return fail(409,'请先处理 Mac 上的密钥窗口。')
        configuring = true
        try {
          const changed = route === '/api/configure' ? await vault.configure() : await vault.remove()
          return json(res,200,{changed,key:await vault.status()})
        } catch {
          return fail(503,'无法修改钥匙串。请检查 Mac 授权或用环境变量配置。')
        } finally { configuring = false }
      }
      if (route === '/api/memory' || route === '/api/memory/commit') {
        try {
          if (route==='/api/memory') return json(res,200,await memories.read())
          const changed=await memories.commit(body)
          if (person) {
            reviews.revoke({id:person.id})
            checks.revoke({id:person.id})
          }
          return json(res,200,changed)
        } catch (err) {
          if ([400,404,409,422].includes(err.status)) return fail(err.status,err.message)
          return fail(503,'本机教师记忆暂时不可用。仍可选择本次不记，继续聊天。')
        }
      }
      const limits=restrictions(body.messages)
      if (route==='/api/coach' && (limits.noAssessment || limits.privateSession || body.comparison))
        return fail(403,'本次不备课。')
      if (limits.privateSession) body.memoryRevision=null
      if (limits.noAssessment) body.intent='free'
      if (limits.stopComparison) body.comparison=false
      if (body.intent==='free' && (route==='/api/plan' || (route==='/api/reflect' && !body.manual)))
        return fail(403,'本次不自动评估。')
      const revision = body.memoryRevision
      const useMemory = Number.isSafeInteger(revision) && revision >= 0
      const user={id:person?.id,session}
      if (!useMemory || !person || body.intent!=='learn') body.comparison=false
      const followUp=route==='/api/transfer' && body.sourceId!==undefined
      if (followUp && body.comparison!==true) return fail(403,'本次未允许比较。')
      const planning = ['/api/plan','/api/plan/study','/api/plan/read','/api/plan/history','/api/plan/save','/api/plan/forget','/api/plan/correct','/api/plan/retract','/api/plan/cancel'].includes(route)
      const language = body.language===undefined ? '英语' : body.language
      const {version,brief,automatic}=body
      async function currentDraft(plan,expected,sourceRevision) {
        if(!person || !plan?.automatic || !plan.plan || plan.version!==expected || !Number.isSafeInteger(sourceRevision))return false
        await memories.current(sourceRevision)
        return true
      }
      if (route==='/api/lesson/recall') {
        if (!person || !useMemory || body.intent!=='learn') return fail(403,'本次不查询个人学习记录。')
        const query=body.query
        if (typeof query!=='string' || !query.trim() || query.length>200 || !query.isWellFormed()) return fail(400,'需要简短的查找内容。')
        try {
          const record=await memories.lesson(language,{query})
          if (record.version!==version) return fail(409,'计划已变化。')
          return json(res,200,learningClues(query,record,(await memories.current(revision)).items))
        } catch(err) {
          return fail(err.status===409?409:400,'暂时无法核实这些资料。')
        }
      }
      if (edge && route==='/api/plan' && !['prepare','finish','failed'].includes(phase)) return fail(403,'请更新 Mac 上的 Avela 连接程序。')
      const operation=['/api/plan','/api/plan/cancel','/api/plan/read'].includes(route) ? body.operation : undefined
      if (operation!==undefined && (typeof operation!=='string' || !/^[a-f0-9-]{36}$/.test(operation)))
        return fail(400,'无效的操作标识。')
      if (planning) {
        if (!person) return fail(403,'请先进入个人档案。')
        try {
          const previous=await memories.plan(language)
          review=reviews.scope(person.id,previous.language)
          if(route==='/api/plan/read' && body.checkPreparation===true) {
            if(!useMemory)return fail(403,'本次不使用备课。')
            return json(res,200,{current:await currentDraft(previous,version,revision)})
          }
          if (route==='/api/plan/read' && operation===undefined)
            return json(res,200,{...previous,review:review.status(previous.version)})
          if (route==='/api/plan/cancel') {
            if (!operation) return fail(400,'缺少操作标识。')
            review.cancel(operation)
            return json(res,200,{ok:true})
          }
          if (!useMemory) return fail(400,'请先开启教师记忆。')
          const committed=operation && previous.version===version+1 && [previous.plan,previous.study].some(
            item=>item?.operation===operation && item.fromVersion===version)
          if (route==='/api/plan/read') {
            if (!Number.isSafeInteger(version) || version<0) return fail(400,'缺少原计划版本。')
            await memories.current(revision)
            const receipt=review.status(version,body)
            const current=receipt?.state==='saved' ? committed : previous.version===version
            return json(res,200,{...previous,review:current ? receipt : undefined})
          }
          if (committed) {
            await memories.current(revision)
            return json(res,200,{record:previous,replayed:true,phase})
          }
          if (previous.version!==version) return fail(409,'计划已更新，请重新打开。')
          if (route==='/api/plan/history') {
            await memories.current(revision)
            const page=await memories.history(language,{before:body.before})
            if (page.version!==version) return fail(409,'学习记录已变化，请重新打开。')
            return json(res,200,page)
          }
          function saved(value) {
            reviews.revoke({id:person.id,language})
            checks.revoke({id:person.id,language})
            return json(res,200,value)
          }
          if (route==='/api/plan/study') {
            await memories.current(revision)
            const {studyId:id,action}=body
            if (['accept','resume','hint','save'].includes(action) && (body.intent==='free' || limits.stopComparison))
              return fail(403,'这次不进行比较。')
            const request={language,version,revision,id,action}
            if (action==='hint') return json(res,200,checks.hint(user,previous,body))
            if (action==='save') {
              const active={...body,intent:'learn',comparison:true}
              return saved(await checks.save(user,previous,active,check=>memories.changeStudy({...request,check})))
            }
            if (!['accept','pause','resume','discard'].includes(action)) return fail(400,'请重新打开比较。')
            return saved(await memories.changeStudy(request))
          }
          if (route==='/api/plan/forget') return saved(await memories.forgetPlan({language,revision,version}))
          if (route==='/api/plan/retract' || route==='/api/plan/correct') {
            const correct=route==='/api/plan/correct'
            if (correct && typeof body.correction!=='string') return fail(400,'请写下你想更正的内容。')
            return saved(await memories.reviseEvidence({language,revision,version,id:body.evidenceId,
              ...correct && {correction:body.correction}}))
          }
          if (route==='/api/plan/save') {
            const plan=previous.brief===brief ? previous.plan : null
            return saved(await memories.writePlan({language,version,revision,brief,automatic,plan}))
          }
          if (phase==='failed') {
            reviews.finish(review.confirm(body,session),'failed')
            return json(res,200,{phase})
          }
          if (body.auto && !previous.automatic) {
            const first=version===0 && body.background===true && body.auto===true &&
              (phase==='finish' ? review.confirm(body,session).firstReview : body.firstReview===true)
            if (!first) return fail(409,'已关闭自动调整。')
          }
          if (body.background===true) {
            if (body.auto!==true || !operation || body.intent!=='learn') return fail(400,'缺少课后整理授权。')
            await memories.current(revision)
            if (phase==='finish') {
              job=review.confirm(body,session)
            } else {
              if (!Array.isArray(body.messages) || !body.messages.some(m=>m?.role==='user' && m.text?.trim?.()))
                return fail(400,'还没有可以整理的发言。')
              job=review.start(body,session,edge?undefined:()=>abort.abort())
              if (!job) return json(res,200,{record:previous,replayed:true,phase})
            }
          }
        } catch (err) {
          if ([400,409].includes(err.status)) return fail(err.status,err.message)
          return fail(503,'暂时无法打开学习计划。')
        }
      }
      if (route==='/api/connectivity') return json(res,200,await provider.connectivity(abort.signal))
      if (!['/api/live','/api/chat','/api/reflect','/api/transfer','/api/plan','/api/scenario','/api/check','/api/clip','/api/backdrop','/api/visual','/api/coach'].includes(route)) return fail(404,'没有这项服务。')
      if (route === '/api/reflect' && !useMemory) return fail(400,'请先开启教师记忆。')
      if (edge && !['prepare','finish'].includes(phase)) return fail(403,'请更新 Mac 上的 Avela 连接程序。')
      const key = edge ? null : await vault.get()
      if (abort.signal.aborted) return
      if (!edge && !key) return fail(401,'请先在设置里连接 OpenAI。')
      try {
        const invoke = provider[route.slice('/api/'.length)]
        if(route==='/api/visual' && body.preparationVersion!==undefined &&
            (!person || limits.privateSession || body.intent!=='learn' ||
             !await currentDraft(await memories.plan(language),body.preparationVersion,body.preparationRevision)))
          return fail(409,'本次备课已失效。')
        const context = useMemory ? recall((await memories.current(revision)).items,body) : []
        let prior,check
        if (followUp) {
          check=checks.open(user,await memories.plan(language),body)
          prior={version,language,...check.target && {studyTarget:check.target}}
        } else if (person && useMemory && (['/api/plan','/api/chat','/api/live','/api/scenario'].includes(route) ||
            (route==='/api/transfer' && body.phase==='scene'))) {
          const available=phase==='finish' ? await memories.plan(language) : await memories.lesson(language,{
            intent:body.intent,goal:body.goal,messages:body.messages
          })
          if (available.study && !body.studyId) body.comparison=false
          prior=scopeLesson(available,body)
        }
        if (planning && prior.version!==version) return fail(409,'计划已更新，请重新打开。')
        if (planning && !job && review.status(version,{memoryRevision:revision})?.state==='working')
          return fail(409,'上一段交流还在整理中，请稍后再试。')
        async function commitPlan(plan,unchanged) {
          if (job) review.confirm(body,session,{committing:true})
          if (unchanged) {
            const current=await memories.plan(language)
            if (current.version!==version) throw Object.assign(new Error('计划已更新。'),{status:409})
            return current
          }
          const attached=body.comparison===true && plan?.studyChange
          const related=plan?.connections
          if (plan?.studyChange || plan?.comparison || related) {
            const {studyChange,comparison,connections,...ordinary}=plan
            plan=Object.keys(ordinary).length ? ordinary : prior.plan
          }
          const value=operation && plan ? {...plan,operation,fromVersion:version} : plan
          const studyChange=attached && {proposal:attached.proposal,trials:attached.trials,
            ...operation && !plan && {operation,fromVersion:version}}
          const saved=await memories.writePlan({language,revision,version,plan:value,brief:prior.brief,
            automatic:prior.automatic || job?.firstReview===true,
            ...Array.isArray(related) && {connections:related},
            ...studyChange && {studyChange,...body.studyId && {studyId:body.studyId}}})
          checks.revoke({id:person.id,language})
          return saved
        }
        if (phase==='prepare') {
          const selected=context.map(({id,language,kind,text,support,source,scope,next,updatedAt})=>
            ({id,language,kind,text,support,source,scope,next,updatedAt}))
          json(res,200,{phase,prior,context:followUp?[]:selected,comparison:body.comparison===true,
            ...check?.verified && {verified:check.verified}})
          job=undefined
          return
        }
        if (phase==='finish') {
          if (planning) {
            const record=await commitPlan(body.plan,body.unchanged)
            reviews.finish(job,body.unchanged?'unchanged':'saved')
            return json(res,200,{phase,record})
          }
          if (prior && prior.version!==body.checked) return fail(409,'计划已更新，请重新打开。')
          return json(res,200,{phase,...check && {result:check.finish(body.result)}})
        }
        const result = await invoke(check?.verified ? {...body,...check.verified} : body,key,abort.signal,
          followUp?[]:context,prior)
        if (job) review.confirm(body,session)
        if (abort.signal.aborted) return
        if (person) learners.resolve(session)
        // A change in another tab invalidates work already on the wire, too.
        if (useMemory) await memories.current(revision)
        if (planning) {
          const saved=await commitPlan(result.plan,result.unchanged)
          reviews.finish(job,result.unchanged?'unchanged':'saved')
          if (res.destroyed) return
          return json(res,200,{record:saved,usage:result.usage})
        }
        if (prior && (await memories.plan(language)).version!==prior.version)
          return fail(409,'计划在其他课堂更新了，请重新连接。')
        return json(res,200,check ? check.finish(result) : result)
      } catch (err) {
        if (job && job.state==='cancelled') return fail(409,'这次整理已停止。')
        if (Number.isInteger(err.status) && err.status >= 400 && err.status <= 599)
          return fail(err.status,err.message)
        return fail(502,'暂时无法联系老师，请稍后重试。')
      }
    } catch {
      if (!res.destroyed && !res.headersSent) fail(500,'本机服务暂不可用，请检查钥匙串和启动窗口。')
    } finally {
      reviews.finish(job,'failed')
      if (memories!==local && root) await memories.close()
    }
  })
  const drained=new Promise(resolve=>server.once('close',()=>resolve(files?.close())))
  server.on('close', local.close)
  server.on('close',checks.close)
  server.on('close', reviews.close)
  server.on('close',()=>{learners.close();for (const db of ephemeral.values()) db.close()})
  await new Promise((resolve,reject) => {
    server.once('error',reject)
    server.listen(port, hosted?.bind ?? edge?.bind ?? '127.0.0.1', resolve)
  })
  files?.warm()
  const origin = 'http://127.0.0.1:' + server.address().port
  return {server, origin, url:origin + '/#' + ticket, drained}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = process.env.AVELA_DATA_DIR || join(homedir(),'Library','Application Support','Avela')
  const {server,url} = await launch({
    ...process.platform==='darwin' && {provider:(await import('../deploy/teaching.mjs')).teacher},
    port:Number(process.env.AVELA_PORT ?? 4327), memoryFile:join(data,'teacher.sqlite')
  }).catch(err => {
    console.error(err.code === 'EADDRINUSE' ? '课堂端口已占用。请回到已打开的 Avela，或设置 AVELA_PORT。' : '课堂启动失败，请检查本机端口。')
    process.exit(1)
  })
  console.log('Avela · 本机课堂已就绪。保持这个窗口打开，按 Ctrl+C 退出。')
  const manual = () => console.log('本机专用，请勿分享。\n' + url)
  let terminal
  if (process.argv.includes('--open') && process.platform === 'darwin') {
    const open = () => execFile('/usr/bin/open',[url],{env:{PATH:'/usr/bin:/bin'}},err => { if (err) manual() })
    open()
    if (process.stdin.isTTY) {
      console.log('浏览器关闭后，按回车可重新打开。')
      terminal = createInterface({input:process.stdin,output:process.stdout})
      terminal.on('line',open)
      terminal.on('SIGINT',stop)
    }
  } else manual()
  function stop() {
    terminal?.close()
    server.close()
    server.closeAllConnections()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
