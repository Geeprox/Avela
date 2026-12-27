import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {reloadPlan} from './a16-arrival.mjs'

const request='我想练习在同事面前介绍自己的想法。'
const followUp='下次我得向团队说明为什么要换材料。'
const feedback='先用自己的话讲一个想法。'
const answer={plan:{assessment:feedback,focus:'向同事解释',today:{title:'一起讲清楚',why:'从你的想法开始。'}}}

async function exercise({page,provider},problem) {
  const attempts=[]
  const failed=problem==='failed'
  const manual=problem==='manual'
  const queued=problem==='queued' || problem==='cancelQueued'
  const cancel=problem==='cancel' || problem==='cancelQueued'
  const offline=problem==='offline'
  const unchanged=problem==='unchanged'
  const saved=problem==='saved'
  const hold=!failed && !manual
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  const teacher={...provider,async plan(body) {
    attempts.push(body)
    if (attempts.length===1) {
      if (failed) throw Object.assign(new Error('连接中断，请重试。'),{status:503})
      started.resolve()
      if (hold && !saved && !unchanged) await release.promise
    }
    return unchanged?{unchanged:true}:answer
  }}
  const app=await launch({memoryFile:':memory:',provider:teacher,vault:{get:async()=>'fixture',status:async()=>'keychain'}})
  const act=(name,scope='')=>page.locator(scope+' [data-act="'+name+'"]:visible').first().click()
  const plan=app.origin+'/api/plan'
  const recap=page.locator('#courseStatus')
  const finish=()=>act('finish','#utility')
  const stop=recap.locator('[data-act=cancelPlan]')
  async function begin(text) {
    await act('beginClass')
    assert(await page.isChecked('#reviewClass'))
    if (manual) await page.uncheck('#reviewClass')
    await page.fill('#firstWords',text)
    await act('meetText')
    await page.locator('#utility [data-act=finish]').waitFor()
  }
  async function anotherVisit() {
    await page.keyboard.press('Escape')
    await finish()
    await page.locator('#inside [data-act=reset]').waitFor()
  }
  async function manualReview() {
    const [reply]=await Promise.all([page.waitForResponse(plan),recap.getByRole('button').first().click()])
    assert.equal(reply.status(),200)
    await reply.finished()
  }
  let pending
  try {
    await page.goto(app.url)
    await act('beginClass')
    await act('newLearner')
    await page.fill('#loginName','Avery')
    await page.fill('#loginPassword','Synthetic')
    await act('enterLearner')
    await page.locator('#studio[data-plan=loaded]').waitFor()
    await begin(request)
    if (manual) {
      await finish()
      assert.equal(attempts.length,0)
      await manualReview()
      const current=await reloadPlan(page,app.origin)
      assert.equal(attempts.length,1)
      assert.equal(current.automatic,false)
      assert.equal(current.plan.assessment,feedback)
      return {attempts:1,automatic:false}
    }
    if (hold) {
      await page.route(plan,async route=>{
        pending=route.fetch({maxRetries:0,timeout:30000}).then(r=>r.status(),()=>0)
        if (saved || unchanged) await pending
        else await started.promise
        await route.fulfill({status:503,json:{error:'未收到整理回复。'}})
      },{times:1})
    }
    if (offline) await page.route(plan+'/read',route=>route.fulfill({status:503,json:{error:'无法取得进度。'}}),{times:1})
    let [read]=await Promise.all([page.waitForResponse(plan+'/read'),finish()])
    if (offline) {
      assert.equal(read.status(),503)
      const check=recap.locator('[data-act=checkReview]')
      await check.waitFor()
      await stop.waitFor()
      assert.equal(await recap.locator('[data-act=retryReview],[data-act=evaluate]').count(),0)
      const response=page.waitForResponse(plan+'/read')
      await check.click()
      read=await response
      assert.equal(read.request().postDataJSON().operation,attempts[0].operation)
    }
    const record=await read.json()
    assert.equal(attempts.length,1)
    const original=attempts[0]
    assert(original.firstReview && original.auto && original.background)
    if (saved) {
      assert.equal(record.plan.operation,original.operation)
    } else {
      assert.equal(record.review.operation,original.operation)
      assert.equal(record.review.state,failed?'failed':unchanged?'unchanged':'working')
    }
    if (failed) {
      await recap.locator('.alert').waitFor()
      await anotherVisit()
      await recap.locator('.alert').waitFor()
      assert.equal(attempts.length,1)
      await manualReview()
      assert.notEqual(attempts[1].operation,original.operation)
      assert.deepEqual(attempts[1].messages,original.messages)
      assert(attempts[1].firstReview && attempts[1].background && attempts[1].auto)
    } else if (unchanged) {
      await stop.waitFor({state:'detached'})
      assert.equal(await recap.innerText(),'')
      await anotherVisit()
      assert.equal(await recap.innerText(),'')
    } else if (!saved) {
      const retry=recap.locator('[data-act=evaluate]')
      if (await retry.count()) {
        const [second]=await Promise.all([page.waitForResponse(plan),retry.click()])
        await second.finished()
      }
      if (problem==='lost') console.log('pending original',JSON.stringify({state:record.review.state,teacherCalls:attempts.length}))
      assert.equal(attempts.length,1,'处理中不能重复调用模型')
      assert.equal(await retry.count(),0)
      await stop.waitFor()
      if (queued) {
        await act('reset','#inside')
        await begin(followUp)
        await finish()
        await recap.waitFor({state:'attached'})
        assert.equal(attempts.length,1)
      }
      if (cancel) {
        const [response]=await Promise.all([page.waitForResponse(plan+'/cancel'),stop.click()])
        assert.equal(response.request().postDataJSON().operation,original.operation)
        assert.equal(response.status(),200)
      }
      release.resolve()
      assert.equal(await pending,cancel?409:200)
    }
    if (!cancel && !unchanged) await recap.locator('.course-note h3').waitFor()
    const current=await reloadPlan(page,app.origin)
    const result={attempts:attempts.length,version:current.version,automatic:current.automatic}
    if (failed) console.log('first review after retry',JSON.stringify(result))
    const changed=!cancel && !unchanged
    const advanced=queued && !cancel
    assert.deepEqual(result,{attempts:advanced || failed ? 2:1,version:advanced?2:Number(changed),automatic:changed})
    if (changed) assert.equal(current.plan?.assessment,feedback)
    else assert.equal(current.plan,null)
    if (advanced) {
      assert.equal(attempts[1].version,1)
      assert(!attempts[1].firstReview)
      assert.deepEqual(attempts[1].messages.filter(m=>m.role==='user').map(m=>m.text),[followUp])
    }
    return result
  } finally {
    release.resolve()
    await pending
    await page.goto('about:blank').catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
  }
}

export async function recoverReview(context) {
  const results={}
  for (const problem of ['lost','offline','failed','manual','unchanged','saved','cancel','queued','cancelQueued'])
    results[problem]=await exercise(context,problem)
  return results
}
