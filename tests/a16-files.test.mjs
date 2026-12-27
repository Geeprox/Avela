import test from 'node:test'
import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {createFiles} from '../server/files.mjs'

function memoryWorker() {
  const worker=new Worker(new URL('../server/file-worker.mjs',import.meta.url),{env:{},execArgv:[]})
  const send=worker.postMessage.bind(worker)
  worker.postMessage=msg=>send({...msg,file:':memory:'})
  return worker
}
const language='英语'
const add=text=>({revision:0,changes:[{op:'add',item:{language,kind:'goal',text}}]})
const unavailable={status:503}

test('启动时只预备线程，不打开档案。第二位学员无需临时加载新线程',async t=>{
  const workers=[],operations=[]
  const pool=createFiles({spawn(){
    const w=memoryWorker()
    workers.push(w)
    const send=w.postMessage.bind(w)
    w.postMessage=req=>{operations.push(req.op);send(req)}
    return w
  }})
  t.after(()=>pool.close())
  pool.warm()
  pool.warm()
  assert.equal(workers.length,2)
  assert.deepEqual(operations,[])
  const a=await pool.open('/one')
  const b=await pool.open('/two')
  await a.commit(add('第一位'))
  assert.deepEqual(await b.read(),{revision:0,items:[]})
  assert.equal(workers.length,2)
  await pool.close()
  pool.warm()
  assert.equal(workers.length,2)
  assert(workers.every(w=>w.threadId===-1))
})

test('同一档案按序，不同档案可先读完，关闭前后的访问权相互隔离',{timeout:10000},async t=>{
  const workers=[]
  const files=createFiles({spawn(){
    const worker=memoryWorker()
    workers.push(worker)
    return worker
  }})
  t.after(()=>files.close())
  await assert.rejects(files.open('relative'),unavailable)
  assert.equal(workers.length,0)
  const a=await files.open('/a')
  const order=[]
  const next=files.open('/a').then(store=>{order.push('second');return store})
  const last=files.open('/x/../a').then(store=>{order.push('third');return store})
  const b=await files.open('/b')
  const c=files.open('/c')
  await a.commit(add('学员甲'))
  assert.deepEqual(await b.read(),{revision:0,items:[]})
  await b.commit(add('学员乙'))
  await b.close()
  const third=await c
  assert.deepEqual(await third.read(),{revision:0,items:[]})
  await assert.rejects(b.read(),unavailable)
  assert.equal((await a.current(1)).items[0].text,'学员甲')
  assert.deepEqual(order,[])
  await a.close()
  const second=await next
  await third.close()
  await a.close()
  assert.deepEqual(order,['second'])
  await second.close()
  await (await last).close()
  assert.deepEqual(order,['second','third'])
  assert.equal(workers.length,2)
})

test('工作线程使用同一个请求的资料，过期、无效输入和底层错误有不同回执',async t=>{
  const pool=createFiles({spawn:memoryWorker})
  t.after(()=>pool.close())
  const a=await pool.open('/a')
  const saved=await a.writePlan({language,version:0,revision:0,brief:'聊聊书店',automatic:true,plan:{focus:'借书'}})
  const lesson=await a.lesson(language,{query:'借书'})
  assert.equal(lesson.plan.focus,'借书')
  assert.equal(lesson.version,saved.version)
  assert.equal((await a.history(language)).version,1)
  await assert.rejects(a.plan(' '),{status:400})
  await assert.rejects(a.current(2),{status:409,message:'教师记忆已更新。请核对最新内容后重试。'})
  await assert.rejects(a.lesson(language,null),unavailable)
  assert.deepEqual(await a.plan(language),saved)
  assert.equal((await a.forgetPlan({language,version:1,revision:0})).plan,null)
  await a.close()
})

test('工作线程崩溃时不重投写入，旧访问权失效，等候者可以重新打开',{timeout:10000},async t=>{
  let first=true
  const files=createFiles({spawn(){
    if (!first) return memoryWorker()
    first=false
    return new Worker("require('node:worker_threads').parentPort.once('message',()=>{throw Error('fixture-private')})",
      {eval:true,env:{},execArgv:[]})
  }})
  t.after(()=>files.close())
  const a=await files.open('/a')
  const later=files.open('/a')
  await assert.rejects(a.commit(add('甲')),err=>err.status===503 && !err.message.includes('fixture-private'))
  const next=await later
  assert.equal((await next.read()).revision,0)
  await next.commit(add('乙'))
  await assert.rejects(a.read(),unavailable)
  await a.close()
  assert.equal((await next.current(1)).items[0].text,'乙')
  await next.close()
})

test('关闭时只排空已接收的操作，拒绝后续访问和仍在排队的请求',{timeout:10000},async t=>{
  const gate=Promise.withResolvers()
  const started=Promise.withResolvers()
  const worker=memoryWorker()
  const send=worker.postMessage.bind(worker)
  worker.postMessage=msg=>{
    if (msg.op!=='commit') return send(msg)
    started.resolve()
    gate.promise.then(()=>send(msg))
  }
  const files=createFiles({spawn:()=>worker})
  t.after(()=>{gate.resolve(); return files.close()})
  const a=await files.open('/a')
  const waiting=files.open('/a')
  const pending=a.commit(add('甲'))
  await started.promise
  const stopping=files.close()
  await assert.rejects(waiting,unavailable)
  await assert.rejects(files.open('/b'),unavailable)
  await assert.rejects(a.read(),unavailable)
  gate.resolve()
  assert.equal((await pending).revision,1)
  await stopping
  await files.close()
  await a.close()
  assert.equal(worker.threadId,-1)
})
