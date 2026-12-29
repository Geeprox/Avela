import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {asLearner} from './profiles.mjs'

export async function sameTable({page,peer,provider,requests}) {
  const original=page.viewportSize()
  const task={partner:'船员',voice:'quartz',opening:'Which sailing would you like?',
    place:'想在午饭前到港',skill:'说明时间',hint:'预算 20',edition:1}
  const pageData={layout:'board',title:'Harbour Line',kicker:'North Pier   ·   Today',
    rows:[['Early crossing','Pier 2','08:15'],['Old town','Pier 5','10:30'],['Light station','Pier 5','13:45'],
      ['East landing','Pier 7','15:40'],['West pier','Pier 1','17:15'],['South ferry','Pier 2','18:10']]
      .map(([label,detail,aside])=>({label,detail,aside}))}
  let spoken
  const app=await launch({memoryFile:':memory:',vault:{get:async()=>'local',status:async()=>'env'},provider:{...provider,
    async visual(body){return body.desk.material?{change:'keep',opportunity:'',material:null}:
      {change:'show',material:pageData,opportunity:'私人提醒'}},
    transfer(body,...opts){
      if(body.phase==='partner'){spoken=body;return {text:'The last ferry leaves at six ten.'}}
      return provider.transfer(body,...opts)
    }
  }})
  const act=name=>page.locator('[data-act='+name+']:visible').first().click()
  const preview=process.argv.indexOf('--table-preview')
  try {
    await page.setViewportSize({width:375,height:667})
    await page.goto(app.url)
    await asLearner(page,'Sage')
    await act('beginClass')
    await page.uncheck('#reviewClass')
    await page.fill('#firstWords','想订船票。')
    const started=performance.now()
    await act('meetVoice')
    await page.locator('#paper button').first().click({trial:true})
    const readyMs=Math.round(performance.now()-started)
    await page.getByText('I tried pottery.',{exact:true}).waitFor()
    await page.locator('#paper button').nth(2).click()
    await peer.evaluate(task=>{
      const id='invite'
      const send=event=>window.send({type:'response.event',delegation_id:'guest',event})
      send({type:'response.created',response:{id}})
      send({type:'response.output_item.done',response_id:id,item:{type:'function_call',status:'completed',
        name:'offer_partner',arguments:JSON.stringify(task),call_id:'invite1'}})
      send({type:'response.completed',response:{id,output:[]}})
    },task)
    await page.getByText(/共看「Harbour Line」/).waitFor()
    const before=requests.length
    await page.evaluate(()=>window.prior=window.input)
    await act('meetGuest')
    await page.locator('#visitorState').getByText('麦克风已开',{exact:true}).waitFor({timeout:11000})
    assert(await page.evaluate(()=>window.prior.readyState==='ended' && window.input!==window.prior))
    const {session}=requests.slice(before).find(r=>r.session)
    const json=JSON.stringify(session.input)
    assert(json.includes('Harbour Line') && json.includes('Light station'))
    await page.locator('#sheet').getByText('Are you taking the morning ferry?').waitFor({timeout:5000})
    const pointingMs=Math.round(performance.now()-started)
    console.log('Synthetic mobile, first actionable row / partner question (ms)',readyMs,pointingMs)
    assert(!session.delegation && !/私人提醒|午饭|预算|pottery/.test(json))
    for(const [width,height,label] of [[1430,920,'wide'],[375,667,'phone'],[844,390,'landscape']]){
      await page.setViewportSize({width,height})
      await page.locator('#sheet #paper button').nth(1).click()
      await page.locator('#sheet #paper button').nth(2).click()
      assert(await page.evaluate(()=>{
        const sheet=document.querySelector('#sheet'),paper=sheet.querySelector('#paper').getBoundingClientRect()
        const actions=sheet.querySelector('.partner-controls').getBoundingClientRect()
        return sheet.scrollWidth<=sheet.clientWidth+2 && paper.height>68 && paper.x>=0 && paper.right<=innerWidth+2 &&
          actions.bottom<=innerHeight+1 && (paper.top>=actions.bottom || paper.bottom<=actions.top || actions.right<=paper.left)
      }))
      if(preview>0)await page.screenshot({animations:'disabled',path:process.argv[preview+1]+'-'+label+'.jpg',quality:91})
    }
    await peer.waitForFunction(()=>window.desk.some(x=>x.includes('"point":1')))
    await act('endGuest')
    await page.locator('#visitorText').fill('The last one, please.')
    await page.locator('#paper button').last().click()
    await page.press('#visitorText','Enter')
    await page.getByText('The last ferry leaves at six ten.').waitFor()
    assert.equal(spoken.page.point,5)
    assert(!JSON.stringify(spoken).includes('私人提醒'))
    await page.keyboard.press('Escape')
    await page.locator('#studio #paper button[aria-pressed=true]').last().waitFor()
    assert(await page.evaluate(()=>window.input.readyState==='ended'))
    return {readyMs,pointingMs,checks:'One voice handoff, same public object, private context withheld, pointer changes, text and restore'}
  } finally {
    await page.setViewportSize(original)
    app.server.closeAllConnections()
    await new Promise(resolve=>app.server.close(resolve))
  }
}
