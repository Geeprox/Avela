import {randomBytes,randomUUID} from 'node:crypto'
import {closeSync,constants,fchmodSync,mkdirSync,openSync,statSync} from 'node:fs'
import {dirname} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {defaultVoice,isVoice} from '../web/live-voices.js'

function reject(status,message) {
  throw Object.assign(new Error(message),{status})
}

function selection(input) {
  const {mode,name,id} = input ?? {}
  if (input && Object.hasOwn(input,'password')) reject(400,'请刷新后选择学习者。')
  if (mode==='resume' && typeof id==='string' && /^[a-f0-9-]{36}$/.test(id)) return {mode,id}
  if (mode!=='create' && mode!=='select') reject(400,'请选择或创建学习档案。')
  const label = typeof name==='string' ? name.normalize('NFKC').trim().replace(/\s+/gu,' ') : ''
  if (!label.isWellFormed() || !label || label.length>32 || /\p{Cc}/u.test(label))
    reject(400,'请填写学习者的名字。')
  return {mode,name:label,identity:label.toLowerCase()}
}

export function createLearners(file = ':memory:') {
  const sessions = new Map()
  let db,closed=false

  function database(create=false) {
    if (closed) reject(503,'学习档案暂不可用。')
    if (db) return db
    if (file!==':memory:') {
      if (!create && !statSync(file,{throwIfNoEntry:false})) return null
      mkdirSync(dirname(file),{recursive:true,mode:0o700})
      const fd = openSync(file,constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW,0o600)
      try { fchmodSync(fd,0o600) } finally { closeSync(fd) }
    } else if (!create) return null
    const connection = new DatabaseSync(file)
    try {
      connection.exec(`
        PRAGMA busy_timeout=100;
        PRAGMA temp_store=MEMORY;
        CREATE TABLE IF NOT EXISTS learner (
          id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
          salt BLOB NOT NULL, verifier BLOB NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS learner_preferences (
          learner_id TEXT PRIMARY KEY REFERENCES learner(id) ON DELETE CASCADE,
          voice TEXT NOT NULL
        ) STRICT;
      `)
      // A26 constrained its table to two voices. Preserve it for rollback and
      // import each preference only if it hasn't been set in this version.
      if (connection.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='learner_voice'").get())
        connection.exec('INSERT OR IGNORE INTO learner_preferences (learner_id,voice) SELECT learner_id,voice FROM learner_voice')
    } catch (err) {
      connection.close()
      throw err
    }
    db = connection
    return db
  }

  function list() {
    try {
      const rows = database()?.prepare('SELECT name FROM learner ORDER BY rowid').all()
      return rows?.map(({name})=>({name})) ?? []
    } catch { reject(503,'暂时无法读取学习档案。') }
  }

  async function enter(input) {
    const {mode,name,identity,id} = selection(input)
    try {
      let account
      if (mode==='create') {
        account = {id:randomUUID(),name}
        // Keep the existing SQLite layout and old rows intact for rollback.
        // These non-null columns are unused by the profile picker.
        const {changes} = database(true).prepare(
          'INSERT INTO learner (id,identity,name,salt,verifier) VALUES (?,?,?,?,?) ON CONFLICT(identity) DO NOTHING'
        ).run(account.id,identity,name,randomBytes(16),randomBytes(32))
        if (!changes) reject(409,'已有同名档案。请选择已有的名字。')
      } else {
        const row=mode==='resume' ? database()?.prepare('SELECT id,name FROM learner WHERE id=?').get(id) :
          database()?.prepare('SELECT id,name FROM learner WHERE identity=?').get(identity)
        if (!row) reject(401,'请选择学习档案。')
        account={id:row.id,name:row.name}
      }
      const token = randomBytes(32).toString('base64url')
      sessions.set(token,account)
      return {...account,token}
    } catch (err) {
      if (err.status===401 || err.status===409) throw err
      reject(503,'学习档案暂不可用，请稍后重试。')
    }
  }

  function resolve(token) {
    const account = sessions.get(token)
    if (!account) reject(401,'请重新选择学习档案。')
    return {...account}
  }

  function voice(token) {
    const {id}=resolve(token)
    const value=database().prepare('SELECT voice FROM learner_preferences WHERE learner_id=?').get(id)?.voice
    return isVoice(value) ? value : defaultVoice
  }

  function setVoice(token,value) {
    const {id}=resolve(token)
    if (!isVoice(value)) reject(400,'请选择音色。')
    database().prepare(`INSERT INTO learner_preferences (learner_id,voice) VALUES (?,?)
      ON CONFLICT(learner_id) DO UPDATE SET voice=excluded.voice`).run(id,value)
    return {voiceId:value}
  }

  function close() {
    closed=true
    sessions.clear()
    db?.close()
    db=undefined
  }

  return {enter,resolve,voice,setVoice,leave:token=>sessions.delete(token),list,close}
}
