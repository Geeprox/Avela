import {workerData} from 'node:worker_threads'
import {DatabaseSync} from 'node:sqlite'

const gate=new Int32Array(workerData)
const run=DatabaseSync.prototype.exec
DatabaseSync.prototype.exec=function(sql) {
  if (sql==='COMMIT' && Atomics.load(gate,0)===1 &&
      this.prepare('SELECT revision FROM state WHERE singleton=1').get()?.revision===1 &&
      Atomics.compareExchange(gate,0,1,2)===1) {
    Atomics.notify(gate,0)
    if (Atomics.wait(gate,0,2,15000)==='timed-out') throw Error('Test did not release the write')
  }
  return run.call(this,sql)
}
await import('../server/file-worker.mjs')
