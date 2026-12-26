import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto'
import {closeSync,constants,fchmodSync,mkdirSync,openSync,statSync} from 'node:fs'
import {dirname} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {promisify} from 'node:util'

const derive = promisify(scrypt)

function reject(status,message) {
  throw Object.assign(new Error(message),{status})
}

function credentials(input) {
  const {mode,name,password} = input ?? {}
  if (mode!=='create' && mode!=='login') reject(400,'请选择登录或创建学习档案。')
  const label = typeof name==='string' ? name.normalize('NFKC').trim().replace(/\s+/gu,' ') : ''
  if (!label.isWellFormed() || !label || label.length>32 || /\p{Cc}/u.test(label))
    reject(400,'请填写学习者的名字。')
  if (typeof password!=='string' || password.length>128 || !password.isWellFormed() || !/^.{4}/us.test(password.trim()))
    reject(400,'请使用至少 4 个字符的口令。')
  return {mode,name:label,identity:label.toLowerCase(),password}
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
      `)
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
    const {mode,name,identity,password} = credentials(input)
    try {
      const found = mode==='login' && database()?.prepare(
        'SELECT id,name,salt,verifier FROM learner WHERE identity=?'
      ).get(identity)
      const salt = found ? found.salt : randomBytes(16)
      const verifier = await derive(password,salt,32)
      if (closed) reject(503,'学习档案暂不可用。')
      let account
      if (mode==='create') {
        account = {id:randomUUID(),name}
        // 让数据库在同一次插入中决定重名冲突，避免并发注册覆盖已有档案。
        const {changes} = database(true).prepare(
          'INSERT INTO learner (id,identity,name,salt,verifier) VALUES (?,?,?,?,?) ON CONFLICT(identity) DO NOTHING'
        ).run(account.id,identity,name,salt,verifier)
        if (!changes) reject(409,'已有同名档案。请登录或换一个名字。')
      } else {
        if (!found || !timingSafeEqual(verifier,found.verifier)) reject(401,'名字或口令有误。')
        account = {id:found.id,name:found.name}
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
    if (!account) reject(401,'请重新登录学习档案。')
    return {...account}
  }

  function close() {
    closed=true
    sessions.clear()
    db?.close()
    db=undefined
  }

  return {enter,resolve,leave:token=>sessions.delete(token),list,close}
}
