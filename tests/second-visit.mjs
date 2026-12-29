import {keepVisual,emptyPreparation} from './visual-fixture.mjs'
import {asLearner} from './profiles.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'

const lesson='朋友说她上周参加了一场婚礼。我说 “Oh, nice.” 然后我不知道怎么接了。'
const hypothesis='聊到婚礼时，你可能没听清对方说的细节。'
const clarification='我听懂了，只是担心问得太私人。'
const timing='我今天只有十五分钟，已经练了十二分钟日语。英语还想聊几句。'
const projectGoal='我想在旅行时聊得更久，也能听懂别人的转折。'
const proposal = {
  messageIndex:0,kind:'hypothesis',text:hypothesis,support:'unknown',evidence:'然后我不知道怎么接了。',
  next:'换个声音聊一件周末的小事，看看换说话人后能否听懂。',replaceId:null
}

export async function secondVisit({browser,dir,root,record,lock}) {
  const base=fs.mkdtempSync(path.join(dir,'reopen-'))
  const file=path.join(base,'teacher-fixture.sqlite')
  let id
  const vault = {status:async()=> 'env',get:async()=> 'local-test'}
  const errors = [],payloads=[]
  const provider = createProvider({fetchImpl:async(url,{body})=>{
    const payload = JSON.parse(body)
    const prepared=emptyPreparation(payload)
    if(prepared)return prepared
    if (payload.text?.format?.name==='avela_visual') return keepVisual(payload)
    payloads.push(payload)
    assert(url.endsWith('/responses'))
    const name = payload.text?.format?.name
    const timed=name==='teaching_reflection' && payload.input[0].content.includes(timing)
    const text = timed ? JSON.stringify({proposals:[],arrangement:{text:'英语保持闲聊。',languages:['日语','英语'],
      minutes:15,spent:12,evidence:timing,messageIndex:0}}) : name === 'transfer_scene' ? JSON.stringify({
      place:'雨停了，你和一位旅客在站台等车',partner:'刚结束徒步旅行的旅客',
      opening:'I finally made it to the lighthouse this morning.',
      skill:'顺着对方的话，问一个自然的问题。',hint:'可以问问从那里看到了什么。'
    }) : name === 'transfer_assess' ? JSON.stringify({
      status:'independent',feedback:'你问起了灯塔上的风景，对方可以顺势聊下去。'
    }) : name === 'teaching_reflection'
      ? JSON.stringify({proposals:[proposal,{
        messageIndex:0,kind:'strategy',support:'unknown',evidence:'Oh, nice.',
        text:'接话时，可以先问对方玩得开不开心。',next:'',replaceId:null
      }]})
      : 'You could ask, “How was it?”'
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}],
      usage:{total_tokens:47}})
  }})
  let app,context,page
  async function stop() {
    await context?.close()
    context = null
    if (app) {
      app.server.closeAllConnections()
      await new Promise(resolve=>app.server.close(resolve))
      app = null
    }
  }
  async function boot(width,height,home=false) {
    await stop()
    app = await launch({vault,provider,memoryFile:file})
    context = await browser.newContext({reducedMotion:'reduce',viewport:{width,height}})
    page = await context.newPage()
    page.setDefaultTimeout(4500)
    page.on('pageerror',err=>errors.push(err.message))
    await page.goto(app.url)
    await page.waitForFunction(()=>document.querySelector('#connection')?.textContent==='密钥已配置')
    await asLearner(page,'Kai')
    const restored=await page.evaluate(()=>localStorage.getItem('avela.lastLearner'))
    assert.match(restored,/^[a-f0-9-]{36}$/)
    id??=restored
    assert.equal(restored,id)
    if(home)return
    await act('scene')
    await act('free','#inside')
  }
  const act = (key,scope='')=>page.locator(scope+' [data-act="'+key+'"]:visible').first().click()
  const close = ()=>page.keyboard.press('Escape')
  const done = ()=>page.locator('.journal-message').waitFor()
  async function chat(text,consent=true) {
    if (!await page.locator('#draft').isVisible()) await act('write')
    await page.fill('#draft',text)
    await page.locator('#send').click()
    if (consent) await act('consent')
    await page.waitForFunction(()=>document.querySelector('#draft').readOnly === false && document.querySelector('#line').innerText.includes('How was it?'))
  }
  async function photo(name) {
    if (!process.argv.includes('--previews')) return
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({path:path.join(root,'docs',name+'.jpg'),quality:92})
  }
  try {
    await boot(1440,900)
    await act('journal')
    const budget='这周多练日语，英语偶尔聊两句。'
    await act('schedule')
    await page.getByRole('button',{name:'日语',exact:true}).click()
    await page.fill('#totalMinutes','15')
    await page.fill('#spentMinutes','12')
    assert.equal(await page.innerText('#availableTime'),'还剩 3 分钟')
    await page.fill('#timeBudget',budget)
    await act('saveSchedule')
    await done()
    await act('addMemory')
    await page.selectOption('#kind','goal')
    await page.fill('#memoryText',projectGoal)
    await act('storeMemory')
    await done()
    assert.equal(payloads.length,0)
    await close()
    await chat(lesson)
    assert(JSON.stringify(payloads.at(-1)).includes(projectGoal))
    assert(!JSON.stringify(payloads.at(-1)).includes(budget),'free conversation')
    await act('finish','#utility')
    await act('reflect')
    await page.locator('.candidate').first().waitFor()
    await page.locator('[name=proposal]').first().check()
    await photo('review')
    await act('acceptReview')
    await done()
    assert.equal(await page.locator('.memory-entry').count(),2)
    assert(!(await page.innerText('#inside')).includes('玩得开不开心'))
    assert((await page.innerText('#inside .memory-entry blockquote')).includes(proposal.evidence))
    await act('editMemory')
    await page.fill('#memoryText',clarification)
    await act('storeMemory')
    await done()
    assert(!(await page.innerText('#inside')).includes(hypothesis))
    assert(!(await page.innerText('#inside')).includes(proposal.evidence))
    await close()
    await chat('试试换一个话题吧。',false)
    assert(!JSON.stringify(payloads.at(-1)).includes(lesson))
    assert(!JSON.stringify(payloads.at(-1)).includes(proposal.next))
    assert.equal(payloads.at(-1).input.length,2)

    // New server, new browser storage, same private file.
    await boot(390,844)
    await act('journal')
    assert.equal(await page.locator('.memory-entry').count(),2)
    assert((await page.innerText('#inside')).includes(clarification))
    assert(!(await page.innerText('#inside')).includes(hypothesis))
    await photo('memory')
    await act('schedule')
    assert.deepEqual(await page.locator('#priorityLanguages [aria-pressed=true]').allTextContents(),['英语','日语'])
    assert.equal(await page.innerText('#availableTime'),'还剩 3 分钟')
    assert.equal(await page.inputValue('#timeBudget'),budget)
    for(const width of [320,390]) {
      await page.setViewportSize({width,height:width===320?568:844})
      assert(await page.locator('#sheet').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    }
    if(process.argv.includes('--schedule-preview'))await page.screenshot({path:process.argv[process.argv.indexOf('--schedule-preview')+1],animations:'disabled'})
    await act('clearSchedule')
    await done()
    assert.equal(await page.locator('.memory-entry').count(),2)
    await close()
    await chat('I tried pottery yesterday.')
    const after = JSON.stringify(payloads.at(-1).input)
    assert(after.includes(clarification))
    assert(!after.includes(hypothesis))
    const beforePrivate = payloads.length
    await act('write','#composer')
    await act('finish')
    await act('reset')
    await act('scene')
    await act('free','#inside')
    await act('write','.actions')
    await page.fill('#draft','只想聊日常。')
    await page.locator('#send').click()
    await page.check('#privateLesson')
    await act('consent')
    await page.getByText('You could ask, “How was it?”',{exact:true}).waitFor()
    assert(!JSON.stringify(payloads.at(-1)).includes(clarification))
    await act('write','#composer')
    await act('finish')
    assert.equal(await page.locator('[data-act=reflect]').count(),0)
    assert.equal(payloads.length,beforePrivate+1)
    await act('reset')
    await act('scene')
    await act('free','#inside')
    await act('journal')
    await act('forgetMemory')
    await act('confirmForget')
    await done()
    assert.equal(await page.locator('.memory-entry').count(),1)
    await boot(1280,720)
    await chat('What about the pottery class?')
    const final=JSON.stringify(payloads.at(-1).input)
    assert(!final.includes(clarification))
    assert(final.includes(projectGoal))
    // With automatic review enabled, seeing the same recap twice should only
    // incur a single analysis call, even after the learner declines a proposal.
    await act('finish','#utility')
    await act('reset')
    await act('settings','header')
    await act('journal','#inside')
    await page.check('#autoReflect')
    await close()
    await act('beginClass')
    await page.uncheck('#reviewClass')
    await page.fill('#firstWords',lesson)
    await act('meetText')
    await page.locator('#utility [data-act=finish]').waitFor()
    const beforeAuto = payloads.length
    await act('finish','#utility')
    await page.getByText('本次整理',{exact:true}).click()
    await page.locator('.candidate').first().waitFor()
    await act('discardReview')
    await act('finish','#utility')
    await page.getByText('本次对话',{exact:true}).first().waitFor()
    assert.equal(payloads.length,beforeAuto+1)
    await close()
    await act('settings','header')
    await act('notes','#inside')
    await act('journal','#inside')
    assert.equal(await page.locator('.memory-entry').count(),1)

    // Another tab can revoke context while this one is open. The journal
    // must refresh and the next message must not replay the old conversation.
    const other = await context.newPage()
    other.setDefaultTimeout(4500)
    await other.goto(app.url)
    await other.waitForFunction(()=>document.querySelector('#studio').dataset.memory === 'ready')
    await other.locator('#utility [data-act=scene]').click()
    await other.locator('[data-act=free]').click()
    for (const name of ['journal','forgetMemory','confirmForget']) {
      await other.locator('[data-act="'+name+'"]:visible').first().click()
    }
    await other.locator('.journal-message').waitFor()
    await page.locator('.journal-empty').waitFor()
    await page.uncheck("#autoReflect")
    assert.equal(await page.locator('.memory-entry').count(),0)
    await other.close()
    await close()
    await chat('Let’s talk about the weather.',false)
    const fresh = JSON.stringify(payloads.at(-1).input)
    assert(!fresh.includes(projectGoal))
    assert(!fresh.includes(lesson))
    assert(fresh.includes('Let’s talk about the weather.'))
    await act('finish','#utility')
    await act('reset')
    await act('scene')
    await act('free','#inside')
    const prepare = async () => {
      await act('transfer')
      await act('prepareTransfer')
      await page.locator('#transferAnswer').waitFor()
    }
    await prepare()
    await page.fill('#transferAnswer','What was the view like from up there?')
    await photo('transfer')
    await act('assessTransfer')
    await page.getByText('本次独立完成',{exact:true}).waitFor()
    assert(!JSON.stringify(payloads.at(-1)).includes(projectGoal))
    await act('saveTransfer')
    await page.locator('#sheet').waitFor({state:'hidden'})
    await act('journal')
    assert.equal(await page.locator('.memory-entry').count(),1)
    assert((await page.innerText('#inside .memory-entry blockquote')).includes('What was the view like'))
    await close()
    await page.setViewportSize({width:390,height:844})
    await prepare()
    await act('hintTransfer')
    await page.fill('#transferAnswer','Could you see the sea?')
    await act('assessTransfer')
    await page.getByText('有提示后完成',{exact:true}).waitFor()
    await act('skipTransfer')
    await prepare()
    const beforeInvalid = payloads.length
    await page.selectOption('#transferSupport','interrupted')
    await act('assessTransfer')
    await page.getByText('这次不作判断',{exact:true}).waitFor()
    assert.equal(await page.locator('[data-act=saveTransfer]').count(),0)
    assert.equal(payloads.length,beforeInvalid)
    await act('skipTransfer')
    const wait = Promise.withResolvers()
    const started = Promise.withResolvers()
    await page.route('**/api/transfer', async route=>{
      started.resolve()
      await wait.promise
      await route.abort().catch(()=>{})
    },{times:1})
    await act('transfer')
    await act('prepareTransfer')
    await started.promise
    await close()
    await act('goal')
    await page.fill('#goal','先聊别的。')
    await act('setGoal')
    wait.resolve()
    await act('transfer')
    await page.locator('[data-act=prepareTransfer]').waitFor()
    await act('skipTransfer')
    await boot(390,844,true)
    await act('beginClass')
    await page.uncheck('#reviewClass')
    await page.fill('#firstWords',timing)
    await act('meetText')
    await page.locator('#utility [data-act=finish]').waitFor()
    const reviewCalls=payloads.length
    await act('finish','#utility')
    await act('reflect')
    await page.locator('#schedule').waitFor()
    assert.equal(await page.innerText('#availableTime'),'还剩 3 分钟')
    assert.deepEqual(await page.locator('#priorityLanguages [aria-pressed=true]').allTextContents(),['日语','英语'])
    assert.equal(payloads.length,reviewCalls+1)
    await act('discardSchedule')
    await act('settings','header')
    await act('journal','#inside')
    await act('schedule')
    assert.equal(await page.inputValue('#spentMinutes'),'')
    await close()
    await act('finish','#utility')
    await act('reflect')
    await page.locator('#schedule').waitFor()
    await page.fill('#spentMinutes','11')
    assert.equal(await page.innerText('#availableTime'),'还剩 4 分钟')
    await page.fill('#moreLanguage','意大利语')
    await page.press('#moreLanguage','Enter')
    await page.getByRole('button',{name:'日语',exact:true}).click()
    await act('saveSchedule')
    await done()
    await boot(390,844)
    await act('journal')
    await act('schedule')
    assert.deepEqual(await page.locator('#priorityLanguages [aria-pressed=true]').allTextContents(),['英语','意大利语'])
    assert.equal(await page.innerText('#availableTime'),'还剩 4 分钟')
    await act('clearSchedule')
    await done()
    assert.deepEqual(errors,[])
    assert.equal(fs.statSync(path.join(base,'learners',id,'teacher.sqlite')).mode & 0o777,0o600)
    assert(!fs.existsSync(file))
  } finally {
    await stop()
    if (fs.readFileSync(lock,'utf8')===String(process.pid) && fs.realpathSync(base)===base) {
      const student=id && path.join(base,'learners',id)
      for(const target of [student && path.join(student,'teacher.sqlite'),path.join(base,'learners.sqlite')]) {
        if(!target || !fs.existsSync(target)) continue
        const stat=fs.lstatSync(target)
        assert(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() && fs.realpathSync(target)===target)
        fs.unlinkSync(target)
      }
      for(const folder of [student,path.join(base,'learners'),base]) {
        if(folder && fs.existsSync(folder) && !fs.readdirSync(folder).length) fs.rmdirSync(folder)
      }
    }
    record()
  }
}
