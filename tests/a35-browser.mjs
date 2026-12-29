import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'
import {asLearner} from './profiles.mjs'

export async function independentConversation({page,peer,provider,requests}) {
  const task={partner:'接待员',place:'你周五两点前在上课',skill:'找个能过去的时间',
    opening:'Would 1:30 or 3 work for you?',hint:'想想下课时间',voice:'quartz'}
  const first='Yes, that works for me.'
  const respond='Which time should I hold?'
  const user='Three, please.'
  const guest='See you at three.'
  const seen=[]
  const api=createProvider({fetchImpl:async(url,{body})=>{
    const input=JSON.parse(body)
    if(input.tools?.some(t=>t.name==='offer_partner'))return Response.json({output:[
      {type:'function_call',status:'completed',name:'offer_partner',arguments:JSON.stringify({...task,text:'你来约时间吧。'})}]})
    const review=input.text?.format.name==='partner_review'
    if(!review)seen.push(input)
    const text=review?JSON.stringify({status:'independent',exchange:'repaired',learner:2,listener:3,
      feedback:'补上时间后，对方确认了三点。'}):seen.length===1?respond:guest
    return Response.json({output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
  }})
  const school=await launch({provider:{...provider,chat:api.chat,transfer:(body,...rest)=>
    (body.phase==='speak'?provider:api).transfer(body,...rest)},
    vault:{status:async()=>'keychain',get:async()=>'synthetic'}})
  const act=k=>page.locator('[data-act='+k+']:visible').first().click()
  const previous=page.viewportSize()
  try {
    await page.goto(school.url)
    await asLearner(page,'Mia')
    await act('beginClass')
    await page.uncheck('#reviewClass')
    await page.fill('#firstWords','周五两点前在上课，想约个时间。')
    await act('meetText')
    await act('meetGuest')
    const view=page.locator('#visitorTurns')
    const type=async(text,reply)=>{
      await page.fill('#visitorText',text)
      await page.press('#visitorText','Enter')
      await view.getByText(reply,{exact:false}).waitFor()
    }
    await type(first,respond)
    const preview=process.argv.indexOf('--partner-preview')
    if(preview>0) await page.screenshot({path:process.argv[preview+1]+'-desktop.jpg',quality:90})
    await page.setViewportSize({width:375,height:667})
    await type(user,guest)
    if(preview>0) await page.screenshot({path:process.argv[preview+1]+'-phone.jpg',quality:90})
    assert(!JSON.stringify(seen).includes('两点'))
    assert.equal(await page.locator('#sheet').evaluate(d=>d.scrollWidth<=d.clientWidth),true)
    const before=requests.length
    await act('callGuest')
    await page.getByText('麦克风已开',{exact:true}).last().waitFor()
    const {session}=requests.slice(before).find(c=>c.session)
    assert.equal(session.audio.output.voice,task.voice)
    assert(!session.delegation && !JSON.stringify(session).includes('上课'))
    assert(JSON.stringify(session).includes(user))
    await act('muteGuest')
    await page.waitForFunction(()=>!window.input.enabled)
    await act('muteGuest')
    await peer.evaluate(()=>{
      window.send({type:'session.input_transcript.delta',delta:'Thank you.',start_ms:2050,end_ms:2520})
      window.send({type:'session.output_transcript.delta',delta:'You are welcome.',start_ms:3100,end_ms:3720})
    })
    await view.getByText('You are welcome.',{exact:false}).waitFor()
    await act('endGuest')
    await page.waitForFunction(()=>window.input.readyState==='ended')
    await act('reviewGuest')
    await page.getByText('补上时间后，对方确认了三点。').waitFor()
    const stored=page.waitForResponse(school.origin+'/api/memory/commit')
    await act('saveGuest')
    assert.equal((await stored).status(),200)
    await page.locator('#sheet').waitFor({state:'hidden'})
    const reopened=page.waitForResponse(school.origin+'/api/memory')
    await page.reload()
    const {items}=await (await reopened).json()
    assert.equal(items.length,1)
    assert.equal(items[0].evidence,user)
    assert.match(items[0].text,/模拟对话/)
    return 'Isolated guest, clarification, mobile, live peer, mute, save and reopen'
  }finally{
    await page.setViewportSize(previous)
    school.server.closeAllConnections()
    await new Promise(resolve=>school.server.close(resolve))
  }
}
