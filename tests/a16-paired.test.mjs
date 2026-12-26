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

function workspace(){
  const root=fs.realpathSync(fileURLToPath(new URL('..',import.meta.url)))
  const hash=createHash('sha256').update(root).digest('hex').slice(0,12)
  const base=join(homedir(),'Library/Caches/CodexBuilds.noindex',basename(root)+'-'+hash,'node-'+process.platform,'check')
  fs.mkdirSync(base,{recursive:true})
  const dir=fs.mkdtempSync(join(base,'paired-'))
  const lock=join(dir,'active.lock')
  fs.writeFileSync(lock,String(process.pid),{flag:'wx'})
  const report={root,tool:process.version,purpose:'Two simultaneous learners with a paused SQLite commit',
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
  const login=async(name,mode='login')=>{
    const {id,token}=await post('learners/enter',{name,mode,password:'synthetic'})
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
