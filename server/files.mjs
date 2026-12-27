import {isAbsolute,normalize} from 'node:path'
import {Worker} from 'node:worker_threads'

export const methods=['read','current','commit','plan','history','reviseEvidence','changeStudy','writePlan','forgetPlan','lesson']
const unavailable=()=>Object.assign(new Error('暂时无法访问教师记忆，请稍后重试。'),{status:503})
const spawnWorker=()=>new Worker(new URL('./file-worker.mjs',import.meta.url),{env:{},execArgv:[]})

export function createFiles({spawn=spawnWorker}={}) {
  const workers=new Set()
  const capacity=2
  const queue=[]
  let shutdown

  function start() {
    const worker=spawn()
    const slot={worker}
    workers.add(slot)
    const fail=()=>{
      slot.failed=true
      slot.pending?.reject(unavailable())
      slot.pending=null
    }
    worker.on('error',fail)
    worker.on('messageerror',()=>{
      fail()
      worker.terminate()
    })
    worker.on('exit',()=>{
      fail()
      workers.delete(slot)
      dispatch()
    })
    worker.on('message',({value,status,message})=>{
      const request=slot.pending
      slot.pending=null
      if (!request) return
      if (status===503) request.reject(unavailable())
      else if (status) request.reject(Object.assign(new Error(message),{status}))
      else request.resolve(value)
    })
    return slot
  }

  function reserve(slot,file) {
    slot.file=file
    let last=Promise.resolve(),closing
    function send(op,args) {
      if (slot.failed) throw unavailable()
      const request=Promise.withResolvers()
      slot.pending=request
      try {slot.worker.postMessage({file,op,args})}
      catch {slot.pending=null; throw unavailable()}
      return request.promise
    }
    function invoke(op,args) {
      if (closing) return Promise.reject(unavailable())
      const result=last.then(()=>send(op,args))
      last=result.then(()=>{},()=>{})
      return result
    }
    function close() {
      return closing??=last.then(()=>send('close',[]))
        .catch(()=>slot.worker.terminate()).then(()=>{
          slot.file=slot.close=null
          dispatch()
        })
    }
    slot.close=close
    const store=Object.fromEntries(methods.map(op=>[op,(...args)=>invoke(op,args)]))
    return {...store,close}
  }

  function dispatch() {
    while (!shutdown && queue.length) {
      const all=[...workers]
      const slot=all.find(s=>!s.file && !s.failed)
      if (!slot && all.length>=capacity) return
      const index=queue.findIndex(q=>!all.some(s=>s.file===q.file))
      if (index<0) return
      const [request]=queue.splice(index,1)
      try {request.resolve(reserve(slot??start(),request.file))}
      catch {request.reject(unavailable())}
    }
  }

  function open(file) {
    if (shutdown || typeof file!=='string' || !isAbsolute(file)) return Promise.reject(unavailable())
    const request=Promise.withResolvers()
    queue.push({...request,file:normalize(file)})
    dispatch()
    return request.promise
  }
  function close() {
    if (shutdown) return shutdown
    for (const request of queue.splice(0)) request.reject(unavailable())
    shutdown=Promise.all([...workers].map(async slot=>{
      await slot.close?.()
      await slot.worker.terminate()
    }))
    return shutdown
  }
  // Import SQLite and the lesson modules before the first overlapping request.
  // Each worker still opens a library only inside a single file reservation.
  function warm() {
    while (!shutdown && workers.size<capacity) {
      try {start()}
      catch {break} // Resource pressure: a later request can start on demand.
    }
  }
  // A slow model request must not keep a worker (or the learner's file)
  // reserved. Each storage operation still runs in order on the same file.
  function access(file,check) {
    return {...Object.fromEntries(methods.map(op=>[op,async(...args)=>{
      const store=await open(file)
      try {check();return await store[op](...args)}
      finally {await store.close()}
    }])),close(){}}
  }
  return {open,access,close,warm}
}
