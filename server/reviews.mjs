// The service holding the learner records arbitrates competing reviews. Only
// short-lived operation receipts stay here. Lesson content never enters the map.
const conflict = () => { throw Object.assign(new Error('这次整理已停止或进度已变化。'), {status:409}) }

export function createReviews() {
  const work = new Map()
  const active = new Map()
  function finish(job, state) {
    if (!job || job.state !== 'working') return
    job.state = state
    if (state === 'cancelled') job.cancel?.()
    delete job.cancel
    delete job.session
    clearTimeout(job.timer)
    if (state !== 'failed' && active.get(job.scope) === job) active.delete(job.scope)
    // A lost response or a second tab may repeat an earlier request.
    job.timer = setTimeout(() => {
      work.delete(job.key)
      if (active.get(job.scope) === job) active.delete(job.scope)
    }, 10 * 60_000).unref()
  }
  function scopeFor(id, language) {
    return JSON.stringify([id,language.trim()])
  }
  function revoke({session,id,language}) {
    for (const job of active.values()) {
      if (session && job.session!==session) continue
      if (id && (id!==job.owner || (language && job.scope!==scopeFor(id,language)))) continue
      if (!session && !id) continue
      finish(job,'cancelled')
      active.delete(job.scope)
    }
  }
  function scope(id,language) {
    const group = scopeFor(id,language)
    const key = operation => group + ':' + operation
    return {
      status(version,{operation,memoryRevision}={}) {
        const job=operation===undefined ? active.get(group) : work.get(key(operation))
        if (!job?.operation || job.version!==version) return
        if (memoryRevision!==undefined && job.memoryRevision!==memoryRevision) return
        return {operation:job.operation,state:job.state}
      },
      start({operation,version,memoryRevision,firstReview},session,cancel) {
        const old=work.get(key(operation))
        if (old?.state==='unchanged' && old.version===version && old.memoryRevision===memoryRevision)
          return null
        if (old) conflict()
        const current=active.get(group)
        if (current?.state==='working') {
          if (current.version===version && current.memoryRevision===memoryRevision) conflict()
          finish(current,'cancelled')
        }
        const job={key:key(operation),scope:group,owner:id,session,operation,version,memoryRevision,
          firstReview:version===0 && firstReview===true,state:'working',cancel}
        job.timer=setTimeout(()=>finish(job,'failed'), 150_000).unref()
        active.set(group,job)
        work.set(job.key,job)
        return job
      },
      confirm({operation,version,memoryRevision},session,{committing=false}={}) {
        const job=active.get(group)
        if (!job || job.state!=='working' || job.session!==session || job.operation!==operation ||
            job.version!==version || job.memoryRevision!==memoryRevision) conflict()
        if (committing) clearTimeout(job.timer)
        return job
      },
      cancel(operation) {
        const job=work.get(key(operation))
        if (job) {
          if (job.state==='saved') conflict()
          finish(job,'cancelled')
          if (active.get(group)===job) active.delete(group)
        } else {
          // Cancellation may overtake the request on a separate connection.
          const marker={key:key(operation),scope:group,state:'working'}
          work.set(marker.key,marker)
          finish(marker,'cancelled')
        }
      }
    }
  }
  function close() {
    for (const job of work.values()) {
      clearTimeout(job.timer)
      job.cancel?.()
    }
    active.clear()
    work.clear()
  }
  return {scope,finish,revoke,close}
}
