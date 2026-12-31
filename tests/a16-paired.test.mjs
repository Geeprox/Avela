import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createServer} from 'node:http'
import {Worker} from 'node:worker_threads'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join,basename} from 'node:path'
import {homedir} from 'node:os'
import fs from 'node:fs'
import {launch} from '../server/app.mjs'
import {teach} from '../deploy/teaching.mjs'

function workspace(purpose='Two simultaneous learners with a paused SQLite commit'){
  const root=fs.realpathSync(fileURLToPath(new URL('..',import.meta.url)))
  const hash=createHash('sha256').update(root).digest('hex').slice(0,12)
  const base=join(homedir(),'Library/Caches/CodexBuilds.noindex',basename(root)+'-'+hash,'node-'+process.platform,'check')
  fs.mkdirSync(base,{recursive:true})
  const dir=fs.mkdtempSync(join(base,'paired-'))
  const lock=join(dir,'active.lock')
  fs.writeFileSync(lock,String(process.pid),{flag:'wx'})
  const report={root,tool:process.version,purpose,
    created:new Date().toISOString(),reproduce:'node --test tests/a16-paired.test.mjs',status:'running',
    artifacts:['learners.sqlite','learners/<fixture>/teacher.sqlite'],retain:'manifest only'}
  const record=()=>fs.writeFileSync(join(dir,'manifest.json'),JSON.stringify(report,null,2))
  record()
  const students=new Set()
  return {dir,students,report,finish(){
    assert.equal(fs.readFileSync(lock,'utf8'),String(process.pid))
    for(const id of students) {
      const base=join(dir,'learners',id)
      if(!fs.existsSync(base)) continue
      assert.equal(fs.realpathSync(base),base)
      assert.deepEqual(fs.readdirSync(base),['teacher.sqlite'])
      fs.unlinkSync(join(base,'teacher.sqlite'))
      fs.rmdirSync(base)
    }
    if (fs.existsSync(join(dir,'learners'))) fs.rmdirSync(join(dir,'learners'))
    if (fs.existsSync(join(dir,'learners.sqlite'))) fs.unlinkSync(join(dir,'learners.sqlite'))
    report.finished=new Date().toISOString()
    fs.unlinkSync(lock)
    assert.deepEqual(fs.readdirSync(dir),['manifest.json'])
    report.cleaned=true
    record()
  }}
}

test('配对课堂中甲的真实事务尚未提交，乙可以读档案和上课，甲的第二个窗口仍按同一版本排序',async()=>{
  const ws=workspace()
  const gate=new Int32Array(new SharedArrayBuffer(4))
  let app
  const edge={data:ws.dir,release:'fixture',host:'paired.test',
    spawn:()=>new Worker(new URL('./a16-slow-disk.mjs',import.meta.url),{workerData:gate.buffer,env:{},execArgv:[]}),
    listen:(options,handler)=>createServer(options,(req,res)=>{
      req.socket.authorized=true
      req.headers.host='paired.test'
      return handler(req,res)
    })}
  const start=async()=>{app=await launch({edge,vault:{}})}
  async function stop(){
    if (!app) return
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
    await app.drained
    app=null
  }
  async function post(route,body,status=200,phase) {
    const headers={origin:'http://paired.test',authorization:'Bearer '+'a'.repeat(64),'content-type':'application/json'}
    if (phase) headers['x-avela-classroom']=phase
    const reply=await fetch(app.origin+'/api/'+route,{method:'POST',headers,body:JSON.stringify(body),
      signal:AbortSignal.timeout(12000)})
    assert.equal(reply.status,status,route)
    return reply.json()
  }
  const login=async(name,mode='select')=>{
    const {id,token}=await post('learners/enter',{name,mode})
    assert.match(id,/^[a-f0-9-]{36}$/)
    ws.students.add(id)
    return {learnerSession:token}
  }
  const change=text=>({revision:0,changes:[{op:'add',item:{scope:'language',kind:'goal',language:'英语',text}}]})
  const pending=[]
  try {
    await start()
    const one=await login('June','create'),two=await login('Kim','create'),other=await login('June')
    const a='聊新来的邻居',b='聊周末的帆船赛'
    await post('memory/commit',{...two,...change(b)})
    Atomics.store(gate,0,1)
    const write=post('memory/commit',{...one,...change(a)})
    pending.push(write)
    await Promise.race([write,Atomics.waitAsync(gate,0,1,8000).value])
    assert.equal(Atomics.load(gate,0),2,'The fixture must reach a real transaction on a worker')
    const read=post('memory',other)
    const stale=post('memory/commit',{...other,...change('不应覆盖')},409)
    const leave=post('learners/leave',one)
    pending.push(read,stale,leave)
    const finished=[]
    for (const task of pending) task.then(()=>finished.push(true),()=>finished.push(false))
    try {
      const {items,revision}=await post('memory',two)
      assert.deepEqual(items.map(m=>m.text),[b])
      assert.equal((await post('plan/read',{...two,language:'英语'})).version,0)
      const greeting=await teach({path:'/api/chat',signal:new AbortController().signal,
        input:{...two,intent:'learn',language:'英语',memoryRevision:revision,messages:[],opening:true},
        exchange:(phase,body)=>post('chat',body,200,phase),vault:{get:async()=>'fixture'},
        provider:{chat:async(body,key,signal,context)=>{
          assert.deepEqual(context.map(m=>m.text),[b])
          return {text:'Who won the race?'}
        }}})
      assert.equal(greeting.text,'Who won the race?')
      assert.deepEqual(finished,[])
    } finally {
      Atomics.store(gate,0,3)
      Atomics.notify(gate,0)
    }
    const [saved,snapshot,,loggedOut]=await Promise.all(pending)
    assert.deepEqual(saved.items.map(m=>m.text),[a])
    assert.deepEqual(snapshot,saved)
    assert(loggedOut.ok)
    await post('memory',one,401)
    await stop()
    await start()
    assert.deepEqual(await post('memory',await login('June')),saved)
    assert.deepEqual((await post('memory',await login('Kim'))).items.map(m=>m.text),[b])
    ws.report.status='passed'
  } finally {
    Atomics.store(gate,0,3)
    Atomics.notify(gate,0)
    await Promise.allSettled(pending)
    if (ws.report.status==='running') ws.report.status='failed'
    await stop()
    ws.finish()
  }
})

test('独立部署的子路径、入口授权、档案隔离与服务重启',async()=>{
  const {deployment}=await import('../server/container.mjs')
  const ws=workspace('Hosted classroom with an authenticated gateway and persistent learner files')
  const gate='synthetic-gateway-only'.repeat(2)
  const options=deployment({AVELA_PUBLIC_URL:'https://example.org/apps/classroom/',
    AVELA_GATEWAY_TOKEN:gate,AVELA_DATA:ws.dir,AVELA_BIND:'127.0.0.1',OPENAI_API_KEY:'synthetic'})
  const queued=Promise.withResolvers(),release=Promise.withResolvers()
  let app
  const open=async()=>{
    app=await launch({...options,port:0,provider:{models:{},chat:async(body,key)=>{
      assert.equal(key,'synthetic')
      queued.resolve()
      await release.promise
      return {text:'Hello'}
    }}})
    options.hosted.host=new URL(app.origin).host
  }
  const stop=async()=>{
    app.server.closeAllConnections()
    app.server.close()
    await app.drained
  }
  const base='/apps/classroom/'
  const headers={'x-avela-gateway':gate,'x-avela-request':'1',origin:'https://example.org','content-type':'application/json'}
  const call=async(route,body={},expected=200,extra={})=>{
    const res=await fetch(app.origin+base+'api/'+route,{method:'POST',headers:{...headers,...extra},
      body:JSON.stringify(body),signal:AbortSignal.timeout(7000)})
    assert.equal(res.status,expected,route)
    return res.json()
  }
  try {
    await open()
    const page=await fetch(app.origin+base,{headers})
    assert.equal(page.status,200)
    assert((await page.text()).includes('classroom.js'))
    assert.equal((await fetch(app.origin+base)).status,403)
    assert.equal((await fetch(app.origin+'/',{headers})).status,404)
    assert.equal((await fetch(app.origin+base+'server/container.mjs',{headers})).status,404)
    for(const extra of [{origin:'https://wrong.invalid'},{'x-avela-gateway':'bad'},{'x-avela-request':''}])
      await call('learners/list',{},403,extra)
    assert.deepEqual(await call('status'),{hosted:true,mac:false,key:'env',models:{}})
    await call('configure',{},404)
    await call('memory',{},401)
    await call('live',{},401)
    const learner=async name=>{
      const profile=await call('learners/enter',{mode:'create',name})
      ws.students.add(profile.id)
      return profile
    }
    const a=await learner('Al'),b=await learner('Jo')
    const mine={learnerSession:a.token}
    await call('memory/commit',{...mine,revision:0,changes:[{op:'add',
      item:{scope:'language',kind:'goal',language:'英语',text:'跟新同事约时间'}}]})
    const ask=call('chat',{...mine,intent:'learn',language:'英语',messages:[],opening:true,memoryRevision:1},401)
    try {
      await Promise.race([ask,queued.promise])
      assert.equal((await call('memory',mine)).items.length,1)
      assert.equal((await call('memory',{learnerSession:b.token})).items.length,0)
      assert.equal((await call('learners/leave',mine)).ok,true)
    } finally {release.resolve();await ask}
    await stop()
    await open()
    await call('memory',{learnerSession:b.token},401)
    const result=await call('learners/enter',{mode:'resume',id:a.id})
    assert.deepEqual((await call('memory',{learnerSession:result.token})).items.map(x=>x.text),['跟新同事约时间'])
    ws.report.status='passed'
  } finally {
    release.resolve()
    if(app?.server.listening) await stop()
    if(ws.report.status!=='passed') ws.report.status='failed'
    ws.finish()
  }
})

test('T7/T8 同一学习目标，分别重开两个档案再备课，更正与撤回后旧版本失效',async()=>{
  const {createMemory}=await import('../server/memory.mjs')
  const {lessonRecord}=await import('../server/recall.mjs')
  const {createProvider}=await import('../server/provider.mjs')
  const ws=workspace('Reopen two learners and verify the evidence used to prepare a new class')
  const language='英语',goal='旅途中能和陌生人多聊一会'
  const opts={language,intent:'learn',warmup:true,memoryRevision:0}
  const sent=[],lessons=[]
  const teacher=createProvider({fetchImpl:async (url,init)=>{
    const body=JSON.parse(init.body)
    const input=body.input[0].content
    let text='I went back the long way.'
    if(body.text?.format?.name==='avela_scenario') {
      const prep=JSON.parse(input)
      sent.push(prep)
      const suggestion=prep.correction?'尊重本人更正':prep.observations[0]?.support==='prompted'?'可以少给一点提示':'可以谈谈另一件事'
      text=JSON.stringify({title:'',place:'',situation:'',role:'',ideas:[suggestion]})
    } else lessons.push(JSON.parse(input.slice(input.indexOf('{'))))
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const open=(name,run)=>{
    ws.students.add(name)
    const home=join(ws.dir,'learners',name)
    fs.mkdirSync(home,{recursive:true})
    const db=createMemory(join(home,'teacher.sqlite'))
    try {return run(db)} finally {db.close()}
  }
  const prepare=(name,version=1)=>teacher.scenario({...opts,version},'fixture',null,[],
    open(name,db=>lessonRecord(db,language,opts)))
  const speak=async(name,{ideas},preparationVersion=1)=>{
    const input={language,intent:'learn',canGuide:true,preparationVersion,memoryRevision:0,ideas,
      messages:[{role:'assistant',text:'I finally made it home.'},{role:'user',text:'Nice.'}]}
    await teach({path:'/api/chat',input,signal:new AbortController().signal,
      vault:{get:async()=>'fixture'},provider:teacher,exchange:async phase=>phase==='prepare'?
        {prior:open(name,db=>lessonRecord(db,language,input)),context:[]}: {}})
    return lessons.at(-1).ideas
  }
  try {
    const drafts={}
    for(const name of ['A','B']) {
      const assisted=name==='A'
      const profile=[{basis:'observed',skill:'接话',finding:'问起回程安排',evidence:'How did you get back?',
        support:assisted?'prompted':'independent',provenance:{id:'reply',at:'2026-01-01',source:'text',...assisted && {afterHint:true}}}]
      open(name,db=>db.writePlan({language,revision:0,version:0,automatic:true,brief:goal,plan:{profile}}))
      drafts[name]=await prepare(name)
      assert.equal(sent.at(-1).goal,goal)
      assert.deepEqual(await speak(name,drafts[name]),drafts[name].ideas)
    }
    assert.notDeepEqual(drafts.A.ideas,drafts.B.ideas)
    assert(sent[0].observations[0].provenance.afterHint)
    assert.equal(sent[1].observations[0].support,'independent')
    const correction='我那时只是在照着便签念'
    const changed=open('A',db=>db.reviseEvidence({language,id:'reply',correction,revision:0,version:1}))
    await assert.rejects(prepare('A'),{status:409})
    assert.equal(await speak('A',drafts.A),undefined)
    const corrected=await prepare('A',changed.version)
    assert.deepEqual(await speak('A',corrected,changed.version),['尊重本人更正'])
    assert.equal(sent.at(-1).correction.finding,correction)
    assert(!JSON.stringify(sent.at(-1)).includes('afterHint'))
    await prepare('B')
    assert.deepEqual(sent.at(-1),sent[1])
    const removed=open('A',db=>db.reviseEvidence({language,revision:0,version:changed.version,
      id:changed.plan.profile[0].provenance.id}))
    await assert.rejects(prepare('A',removed.version),{status:409})
    assert.equal(await speak('A',corrected,changed.version),undefined)
    assert.deepEqual(await speak('B',drafts.B),drafts.B.ideas)
    assert.equal(sent.length,4)
    assert(!JSON.stringify(open('A',db=>lessonRecord(db,language,opts))).includes(correction))
    // Different names and channels. A more recent, same-named memory is unrelated.
    const newer={basis:'observed',skill:'追问安排',support:'independent',
      finding:'问对方坐几点的车',evidence:'And what time is your train?',
      provenance:{id:'train',at:'2026-01-04',source:'voice'}}
    const other={...newer,finding:'问了开会的时间',evidence:'When is the meeting?',
      provenance:{id:'meeting',at:'2026-01-02',source:'text'}}
    open('B',db=>db.writePlan({language,revision:0,version:1,brief:goal,automatic:true,plan:{profile:[other]}}))
    open('B',db=>db.writePlan({language,revision:0,version:2,brief:goal,automatic:true,plan:{profile:[newer]},
      connections:[{beforeId:'reply',afterId:'train',material:'changed',outcome:'unclear'}]}))
    await prepare('B',3)
    const {recentUse}=sent.at(-1)
    assert.equal(recentUse.previous.at,'2026-01-01')
    assert.equal(recentUse.previous.skill,'接话')
    assert.equal(recentUse.previous.source,'text')
    assert.equal(recentUse.latest.source,'voice')
    assert.equal(recentUse.comparison,'linked')
    assert.equal(recentUse.latest.outcome,'unclear')
    open('B',db=>db.reviseEvidence({language,id:'reply',revision:0,version:3}))
    await prepare('B',4)
    assert.equal(sent.at(-1).recentUse.comparison,'nameOnly')
    assert(!JSON.stringify(sent.at(-1)).includes('How did you get back'))
    ws.report.status='passed'
  } finally {
    if(ws.report.status==='running')ws.report.status='failed'
    ws.finish()
  }
})
