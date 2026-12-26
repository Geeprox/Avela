import assert from 'node:assert/strict'
import path from 'node:path'
import {attempts,correction,school} from './a10-fixture.mjs'

export async function historyClassroom(browser,root) {
  const app=await school()
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const student=await context.newPage()
  student.setDefaultTimeout(6000)
  const errors=[]
  student.on('pageerror',err=>errors.push(err.message))
  const inside=student.locator('#inside')
  const act=(name,scope=inside)=>scope.locator('[data-act="'+name+'"]:visible').first().click()
  const loaded=()=>student.locator('#studio[data-plan=loaded]').waitFor()
  const openProfile=async()=>{
    await act('plan',student.locator('nav'))
    await act('profile')
    await inside.locator('[data-act=evidenceHistory]').waitFor()
  }
  const rows=inside.locator('.j-archive > li')
  const showHistory=async n=>{
    await act('evidenceHistory')
    await rows.first().waitFor()
    assert.equal(await rows.count(),n)
  }
  try {
    await student.goto(app.url)
    await act('beginClass',student)
    await act('newLearner')
    await student.fill('#loginName','Lin')
    await student.fill('#loginPassword','synthetic')
    await act('enterLearner')
    await loaded()
    for(const [words] of attempts) {
      await act('beginClass',student)
      await student.fill('#firstWords',words)
      await act('meetText')
      const review=student.waitForResponse(r=>r.url().endsWith('/api/plan'))
      await act('finish',student.locator('#utility'))
      assert.equal((await review).status(),200)
      await inside.locator('#courseStatus .course-note h3').waitFor()
      await act('reset')
    }
    await student.reload()
    await loaded()
    await openProfile()
    await inside.locator('.j-insights summary').click()
    for (const [, , ,finding] of attempts) assert((await inside.innerText()).includes(finding))
    await showHistory(3)
    const chosen=rows.filter({hasText:attempts[0][3]})
    await chosen.locator('summary').click()
    assert((await chosen.innerText()).includes(attempts[0][4]))
    if (process.argv.includes('--a10-preview')) {
      await student.screenshot({path:path.join(root,'docs','a10-history.jpg'),quality:92})
    }
    const count=app.calls.length
    await act('editEvidence',chosen)
    await student.fill('#evidenceCorrection',correction)
    await act('confirmCorrection')
    await inside.getByText('已保存你的更正。',{exact:true}).waitFor()
    assert.equal(await inside.locator('.j-insights').count(),0)
    await student.reload()
    await loaded()
    await openProfile()
    await showHistory(3)
    assert(!(await inside.textContent()).includes(attempts[0][3]))
    const changed=rows.filter({hasText:correction})
    await changed.locator('summary').click()
    await student.setViewportSize({width:390,height:844})
    assert(await inside.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await act('retract',changed)
    await act('confirmRetract')
    await inside.getByText('已撤回这条依据。',{exact:true}).waitFor()
    await showHistory(2)
    assert(!(await inside.textContent()).includes(correction))
    assert.equal(app.calls.length,count)
    assert.deepEqual(errors,[])
  } catch(err) {
    console.error('history classroom',errors,(await inside.innerText({timeout:500}).catch(()=>'' )).slice(-330))
    throw err
  } finally {
    await context.close()
    await app.shutdown()
  }
}
