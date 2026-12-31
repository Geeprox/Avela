import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {launch} from '../server/app.mjs'

// Exercise the actual picker in isolated test origins. Never use a household registry.
export async function asLearner(page,name) {
  const current=page.getByLabel('学习者 · '+name,{exact:true})
  const act=key=>page.locator('[data-act='+key+']:visible').first().click()
  await page.locator('#identity[aria-label]').waitFor()
  if(!await current.count()) {
    await act('learners')
    await page.locator('[data-act=newLearner]').waitFor()
    assert.equal(await page.locator('[data-act=guest],input[type=password]').count(),0)
    const row=page.locator('[data-act=pickLearner]').filter({hasText:name})
    if(await row.count()) await row.click()
    else {
      await act('newLearner')
      await page.fill('#loginName',name)
      assert.equal(await page.locator('input[type=password]').count(),0)
      await page.locator('#loginName').press('Enter')
    }
  }
  await current.waitFor()
  await page.locator('#studio[data-plan=loaded]').waitFor()
}

export async function profiles({browser,dir,lock,preview}) {
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const page=await context.newPage()
  page.setDefaultTimeout(6500)
  const root=fs.mkdtempSync(path.join(dir,'profiles-'))
  const registry=path.join(root,'learners.sqlite')
  const original=randomUUID()
  const db=new DatabaseSync(registry)
  db.exec('CREATE TABLE learner(id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE, name TEXT NOT NULL, salt BLOB NOT NULL, verifier BLOB NOT NULL) STRICT')
  db.prepare("INSERT INTO learner VALUES(?, 'lin', 'Lin', randomblob(16), randomblob(32))").run(original)
  const old=db.prepare('SELECT * FROM learner').get()
  db.exec("CREATE TABLE learner_voice(learner_id TEXT PRIMARY KEY REFERENCES learner(id) ON DELETE CASCADE, voice TEXT NOT NULL CHECK (voice IN ('bailin','tanyang'))) STRICT")
  db.prepare("INSERT INTO learner_voice VALUES(?, 'tanyang')").run(original)
  db.close()
  const start=port=>launch({memoryFile:path.join(root,'unused.sqlite'),port,vault:{status:async()=>'env'}})
  let app=await start(0)
  const end=async()=>{
    app.server.closeAllConnections()
    app.server.close()
    await app.drained
  }
  const ids=new Set([original])
  const id=p=>p.evaluate(()=>localStorage.getItem('avela.lastLearner'))
  const ready=async(p,name)=>{
    await p.getByLabel('学习者 · '+name,{exact:true}).waitFor({timeout:7500})
    await p.locator('#studio[data-plan=loaded]').waitFor({timeout:7500})
  }
  const sends=[],unexpected=[]
  await context.route(/\/api\/(chat|live|plan|plan\/history|scenario|visual|backdrop|coach|clip)$/,route=>{
    unexpected.push(new URL(route.request().url()).pathname)
    return route.abort()
  })
  await context.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=()=>{window.openedMic=true;throw new Error('unexpected microphone request')}
  })
  context.on('request',req=>{
    if(req.url().endsWith('/api/learners/enter')) sends.push(req.postDataJSON())
  })
  try {
    await page.goto(app.url)
    const meet=()=>page.getByRole('button',{name:'和 Elena 见面'}).click()
    const pickLin=()=>page.locator('[data-act=pickLearner][data-value=Lin]').click()
    let reads=0
    page.on('request',request=>{if(request.url().endsWith('/api/plan/read'))reads++})
    await meet()
    await pickLin()
    await ready(page,'Lin')
    assert.equal(await id(page),original)
    await page.locator('#sheet[data-panel=begin] #firstWords').waitFor()
    assert.equal(reads,1)
    assert((await page.innerText('#inside')).includes('Lin'))
    for(const action of ['meetVoice','meetText']) assert(await page.locator('[data-act='+action+']').isEnabled())
    assert(!await page.evaluate(()=>window.openedMic))
    await page.keyboard.press('Escape')
    await page.reload()
    await ready(page,'Lin')
    assert(await page.locator('#sheet').isHidden())
    await page.click('header [data-act=settings]')
    assert.equal(await page.getAttribute('#voiceId','data-voice'),'tanyang')
    await page.click('#voiceId')
    await page.click('[data-act=useVoice][data-value=marin]')
    await page.locator('[data-value=marin][aria-pressed=true]').waitFor()
    await page.keyboard.press('Escape')
    await page.click('[data-act=language]')
    await page.click('[data-value="日语"]')
    await page.locator('#studio[data-plan=loaded]').waitFor()
    const other=await context.newPage()
    await other.goto(app.url)
    await ready(other,'Lin')
    assert.equal(await other.innerText('#language'),'日语')
    await asLearner(other,'Jun')
    assert(await other.locator('#sheet').isHidden())
    const second=await id(other)
    assert.match(second,/^[a-f0-9-]{36}$/)
    assert.notEqual(original,second)
    ids.add(second)
    assert.equal(await other.innerText('#language'),'英语')
    await ready(page,'Lin')
    await other.click('#identity')
    await other.locator('[data-act=newLearner]').waitFor({timeout:6500})
    assert.equal(await other.locator('.learner-row').count(),2)
    if(preview) await other.screenshot({path:preview,animations:'disabled',quality:92})
    await other.close()
    await page.reload()
    await ready(page,'Jun')
    const port=app.server.address().port
    await end()
    app=await start(port)
    await page.goto(app.url)
    await page.reload()
    await ready(page,'Jun')
    assert.equal(await id(page),second)
    await asLearner(page,'Lin')
    assert.equal(await page.innerText('#language'),'日语')
    await page.click('header [data-act=settings]')
    assert.equal(await page.getAttribute('#voiceId','data-voice'),'marin')
    await page.keyboard.press('Escape')
    assert(!sends.some(r=>Object.hasOwn(r,'password')))
    assert.equal(sends.filter(r=>r.mode==='create').length,1)
    assert(sends.some(r=>r.mode==='resume' && r.id===second))
    await page.evaluate(id=>{sessionStorage.removeItem('avela.identity');localStorage.setItem('avela.lastLearner',id)},randomUUID())
    await page.reload()
    await page.getByLabel('选择学习者',{exact:true}).waitFor()
    assert.equal(await id(page),null)
    assert(!await page.locator('[data-act=guest]').count())
    await meet()
    await page.click('[data-act=newLearner]')
    await page.locator('#loginName').waitFor()
    await page.keyboard.press('Escape')
    await asLearner(page,'Lin')
    assert(await page.locator('#sheet').isHidden())
    await page.evaluate(()=>{sessionStorage.removeItem('avela.identity');localStorage.removeItem('avela.lastLearner')})
    await page.reload()
    await meet()
    const slow=Promise.withResolvers(),resume=Promise.withResolvers()
    await page.route('**/api/plan/read',async route=>{
      slow.resolve()
      await resume.promise
      await route.continue()
    },{times:1})
    try {
      await pickLin()
      await slow.promise
      await page.click('header [data-act=settings]')
    } finally {resume.resolve()}
    await ready(page,'Lin')
    assert.equal(await page.locator('#sheet[open]').getAttribute('data-panel'),'settings')
    assert.deepEqual(unexpected,[])
    const check=new DatabaseSync(registry,{readOnly:true})
    try {
      assert.deepEqual(check.prepare('SELECT * FROM learner WHERE id=?').get(original),old)
      assert.equal(check.prepare('SELECT voice FROM learner_voice WHERE learner_id=?').get(original).voice,'tanyang')
    }
    finally {check.close()}
    return {legacy:true,restart:true,parallel:true,lostProfile:true}
  } finally {
    await context.close()
    if(app.server.listening) await end()
    assert.equal(fs.readFileSync(lock,'utf8'),String(process.pid))
    assert.equal(fs.realpathSync(root),root)
    for(const f of [registry,...[...ids].map(i=>path.join(root,'learners',i,'teacher.sqlite'))]) {
      if(!fs.existsSync(f)) continue
      assert(fs.lstatSync(f).isFile() && fs.realpathSync(f)===f && fs.statSync(f).nlink===1)
      fs.unlinkSync(f)
    }
    for(const f of [...[...ids].map(i=>path.join(root,'learners',i)),path.join(root,'learners'),root])
      if(fs.existsSync(f) && !fs.readdirSync(f).length) fs.rmdirSync(f)
  }
}
