import {parentPort} from 'node:worker_threads'
import {library} from './recall.mjs'
import {methods} from './files.mjs'

let current,store
parentPort.on('messageerror',()=>{throw new Error('无效的档案请求。')})
parentPort.on('message',({file,op,args})=>{
  if (op==='close') {
    store?.close()
    store=current=null
    parentPort.postMessage({})
    return
  }
  try {
    if (!methods.includes(op) || store && current!==file) throw new Error()
    if (!store) {
      current=file
      store=library(file)
    }
    parentPort.postMessage({value:store[op](...args)})
  } catch ({status,message}) {
    parentPort.postMessage([400,404,409,422].includes(status)?{status,message}:{status:503})
  }
})
