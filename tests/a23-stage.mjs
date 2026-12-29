import {asLearner} from './profiles.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {deployment} from '../server/container.mjs'
import {launch} from '../server/app.mjs'
import assert from 'node:assert/strict'

export async function studioClass({page,peer,provider,preview,mobile}) {
  const menu={layout:'list',title:'The Salt Room',kicker:'Supper  ·  By the harbour',rows:[
    {section:'From the kitchen',label:'Butter-roasted sole',detail:'Brown butter, lemon & dill',aside:'£18'},
    {label:'Wild mushroom tart',detail:'Leeks, parsley & aged cheddar',aside:'£14'},
    {label:'Saffron risotto',detail:'Spring peas & preserved lemon',aside:'£16'},
    {section:'Small plates',label:'Oysters',detail:'Three shells, shallot vinegar',aside:'£9'},
    {label:'Charred leeks',detail:'Hazelnut & whipped feta',aside:'£7'},
    {label:'Brown crab toast',detail:'Sea herbs & aioli',aside:'£11'},
    {section:'For the table',label:'Rosemary potatoes',detail:'Garlic butter',aside:'£5'},
    {label:'Market greens',detail:'Lemon & olive oil',aside:'£4'},
    {label:'Sourdough',detail:'Whipped butter',aside:'£3'},
    {section:'Drinks',label:'Pear cordial',detail:'Mint & sparkling water',aside:'£4'},
    {label:'House white',detail:'Dry, 150 ml',aside:'£8'},
    {label:'Black tea',detail:'Pot for two',aside:'£6'},
    {section:'Puddings',label:'Lemon posset',detail:'Shortbread',aside:'£7'},
    {label:'Sea salt caramel',detail:'Vanilla ice cream',aside:'£6'}]}
  const prep=Promise.withResolvers(),frame=Promise.withResolvers()
  const board={layout:'board',kicker:'South basin',title:'Pier 7',rows:[
    {section:'Departures',label:'North port',detail:'Dock 3',aside:'13:30'},
    {label:'Long Wharf',detail:'Dock 5 · Delayed',aside:'14:05'}]}
  const wetland={layout:'canvas',title:'Willow Marsh',kicker:'Reserve   ·   Footpaths',
    drawing:{height:520,paper:'#DCE3C2',paths:[
      {d:'M 0 74 L 114 38 Q 220 148 225 236 L 118 326 L 0 254 Z',fill:'#A7BF9B',stroke:'none',width:0,target:0},
      {d:'M 452 0 L 800 0 L 800 253 Q 652 259 531 108 Z',fill:'#A7BF9B',stroke:'none',width:0,target:0},
      {d:'M 0 406 C 142 396 341 329 394 169 L 339 0 L 391 0 C 416 111 574 221 800 226 L 800 292 Q 520 244 440 306 Q 340 405 0 515 Z',fill:'#639899',stroke:'#447574',width:3,target:0},
      {d:'M 109 218 Q 270 272 399 337 L 576 433 L 734 366',fill:'none',stroke:'#FFF5D8',width:24,target:0},
      {d:'M 340 312 L 452 372',fill:'none',stroke:'#88432D',width:30,target:2},
      {d:'M 109 218 L 271 85 Q 440 22 636 117 L 710 200 L 734 366',fill:'none',stroke:'#FFF5D8',width:19,target:0},
      {d:'M 514 113 L 590 92 L 643 171 L 577 202 L 524 162 Z',fill:'#427C65',stroke:'#31634E',width:4,target:3},
      {d:'M 78 228 L 78 179 L 109 147 L 140 179 L 140 228 Z',fill:'#AF5531',stroke:'none',width:0,target:1}]},
    rows:[{label:'Lodge',detail:'West entrance',aside:'09:00',x:109,y:258},
      {label:'Footbridge',detail:'Closed for repairs',aside:'',x:391,y:281},
      {label:'Bird hide',detail:'North trail',aside:'1.4 km',x:594,y:63},
      {label:'Pier',detail:'Boat to the village',aside:'16:00',x:727,y:413}]}
  const painting=Promise.withResolvers(),early=Promise.withResolvers()
  const scene='虚构小店里我们想点一份可以分享的晚餐。'
  const jobs=[],chats=[]
  let images=0
  const drafting=Promise.withResolvers(),changed=Promise.withResolvers()
  const data=mobile && fs.mkdtempSync(path.join(mobile.dir,'hosted-'))
  const gateway='synthetic-mobile-gateway'.repeat(2)
  const hosted=mobile ? deployment({AVELA_PUBLIC_URL:'http://127.0.0.1:41737/school/',
    AVELA_GATEWAY_TOKEN:gateway,OPENAI_API_KEY:'fixture',AVELA_BIND:'127.0.0.1',AVELA_DATA:data}).hosted : undefined
  const app=await launch({hosted,memoryFile:':memory:',vault:{get:async()=>'synthetic',status:async()=>'env'},provider:{...provider,
    async scenario(){
      await drafting.promise
      return {scenario:{title:'Expired',place:'Port',role:'Host',situation:'late'}}
    },
    async visual(body) {
      jobs.push(body)
      if(body.situation?.includes('different place')) changed.resolve(body)
      if(jobs.length===1) await early.promise
      if(body.brief==='departure times') {
        prep.resolve(body)
        return {change:'show',opportunity:'',material:board}
      }
      if(body.messages.some(m=>m.text.includes('wetland')))return {change:'show',material:wetland,opportunity:''}
      const update=body.messages.findIndex(m=>m.role==='user' && m.text.includes('13:50'))
      if(update>=0 && body.canRevise)return {change:'keep',brief:'',highlight:'',opportunity:'',
        background:{change:'keep',view:''},remember:[(body.desk.quotes?.length||0)+update],
        revise:[{index:0,was:'North port',label:'North port',detail:'Dock 4',aside:'13:50'}]}
      if(body.messages.some(m=>m.text.includes('ferry')))return {change:'reveal',brief:'',highlight:'',
        background:{change:'reveal',view:''},opportunity:''}
      if(body.messages.some(m=>m.text.includes('Could we share')))return {change:'prepare',
        brief:'departure times',highlight:'',background:{change:'prepare',view:'future pier'},opportunity:''}
      if(jobs.length>1) return {change:'keep',material:null,opportunity:''}
      return {change:'show',material:menu,opportunity:'Ask about sharing.'}
    },
    async backdrop(...args) {
      images++
      if(args[0].situation==='future pier') {
        frame.resolve()
        return provider.backdrop(...args)
      }
      if(images>1) return {webp:'aW52YWxpZA=='}
      await painting.promise
      return provider.backdrop(...args)
    },
    async chat(body) {
      chats.push(body)
      if(body.messages.some(m=>m.text.includes('wetland')))return {text:'How could we get to the pier if the bridge is closed?'}
      return {text:body.messages.some(m=>m.text.includes('ferry'))?'Which sailing would get us there in time?':'We can split that tart. How much time do you have?'}
    }
  }})
  const size=page.viewportSize()
  const act=action=>page.locator('[data-act='+action+']:visible').first()[mobile?'tap':'click']()
  const shot=async name=>{
    if(mobile?.shots) await page.screenshot({path:path.join(mobile.shots,'a25-'+name+'.jpg'),quality:94,animations:'disabled'})
  }
  try {
    if(mobile) {
      hosted.host=new URL(app.origin).host
      hosted.origin=app.origin
      await page.setExtraHTTPHeaders({'X-Avela-Gateway':gateway})
    }
    await page.goto(mobile?app.origin+hosted.prefix:app.url)
    await asLearner(page,'Sam')
    if(!mobile) await page.setViewportSize({width:1440,height:900})
    await act('scene')
    await act('free')
    assert.equal((await page.innerText('#finish')).trim(),'返回')
    await act('finish')
    assert(await page.isVisible('#studio.arrival'))
    await act('scene')
    assert.equal(await page.locator('#sheet input[type=checkbox]').count(),0)
    await page.fill('#situation',scene)
    await act('inventScene')
    await act('editIdea')
    assert.equal(await page.inputValue('#situation'),scene)
    await act('inventScene')
    await act('startNow')
    drafting.resolve()
    await act('talk')
    assert.equal(await page.locator('#listenFirst').count(),0)
    assert(!await page.locator('[data-act=acceptScene]').count())
    await act('start')
    const line=page.locator('#line')
    await page.getByText('I tried pottery.',{exact:true}).waitFor({timeout:12000})
    assert(!await page.isVisible('#material'))
    assert.equal(images,1)
    early.resolve()
    const choose=page.getByRole('button',{name:/Wild mushroom/})
    await choose.click()
    assert(!await page.isVisible('#generated'))
    await peer.waitForFunction(()=>window.desk?.some(d=>d.includes('"pointed":"Wild mushroom tart"') && d.includes('Leeks, parsley')))
    painting.resolve()
    await page.locator('#generated').waitFor()
    assert((await page.locator('#generated').evaluate(i=>i.naturalWidth))>200)
    await peer.evaluate(()=>window.send({type:'session.output_transcript.delta',delta:'That one looks great. Would you like to share the tart?',start_ms:3800,end_ms:5300}))
    await page.getByText('Would you like to share the tart?',{exact:true}).waitFor()
    assert(!(await page.innerText('#content')).includes('pottery'))
    assert(await line.evaluate(e=>e.getBoundingClientRect().top>innerHeight*.57))
    await page.mouse.move(3,3)
    await shot('phone')
    if(preview) await page.screenshot({path:preview,quality:93,animations:'disabled'})
    assert.equal(await page.locator('#paper section').count(),5)
    const dessert=page.getByRole('button',{name:/Lemon posset/})
    await dessert.click()
    await peer.waitForFunction(()=>window.desk.some(d=>d.includes('"pointed":"Lemon posset"') && d.includes('Shortbread')))
    await choose.click()
    await page.locator('#paper').evaluate(el=>el.scrollTop=0)
    await act('captions')
    assert(await line.isHidden() && await choose.isVisible())
    assert(!(await page.locator('#studio').ariaSnapshot()).includes('Would you'))
    await act('text')
    assert((await page.innerText('#history')).includes('pottery'))
    assert((await page.innerText('#content')).includes('That one looks great.'))
    assert.equal(await choose.getAttribute('aria-pressed'),'true')
    await page.click('#foldPaper')
    assert(await choose.isHidden())
    await page.click('#showPaper')
    for(const [width,height] of mobile?[[390,844],[360,740],[320,568],[844,390],[667,375],[932,430]]:[[1440,900],[390,844],[320,568]]) {
      await page.setViewportSize({width,height})
      for(const mode of ['text','film','captions']){
        await act(mode)
        if(mobile && width===844 && mode==='film') await shot('wide')
        if(mobile && width===390 && mode==='text') await shot('history')
        assert(await page.evaluate(()=>{
          const rect=id=>document.getElementById(id).getBoundingClientRect()
          const hit=id=>{
            const r=rect(id)
            return document.getElementById(id).contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
          }
          return document.body.scrollWidth<=innerWidth && hit('finish') && hit('foldPaper') &&
            ['none','text','film'].every(hit) && hit('talk') && hit('write') &&
            rect('material').bottom<=rect('finish').top && rect('material').height>70
        }),width+' '+mode)
      }
    }
    await page.setViewportSize(size)
    await act('film')
    await act('write')
    await act('handoff')
    await page.fill('#draft','Could we share it?')
    if(mobile){
      await page.setViewportSize({width:390,height:464})
      await page.waitForFunction(()=>{
        const holder=document.querySelector('#content')
        return document.querySelector('#draft')===document.activeElement &&
          holder.scrollHeight-holder.scrollTop-holder.clientHeight<2
      },null,{timeout:2000})
      await shot('input')
      assert(await page.evaluate(()=>{
        const rect=id=>document.getElementById(id).getBoundingClientRect()
        return rect('material').bottom<=rect('content').top+1 &&
          rect('content').bottom<=rect('composer').top+1 && rect('send').bottom<=innerHeight &&
          rect('material').width>innerWidth*.8 && getComputedStyle(document.querySelector('#draft')).fontSize==='16px'
      }),'The keyboard must leave the material, current reply and send button unobstructed')
      await page.setViewportSize(size)
    }
    await act('captions')
    await act('text')
    assert.equal(await page.inputValue('#draft'),'Could we share it?')
    await page.evaluate(()=>{
      const elapsed=performance.now.bind(performance)
      performance.now=()=>elapsed()+605000
    })
    await page.click('#send')
    if(await page.locator('[data-act=consent]').isVisible()) await act('consent')
    await page.getByText('We can split that tart. How much time do you have?',{exact:true}).waitFor()
    assert.equal(chats.at(-1).desk.point,1)
    assert(chats.at(-1).elapsedSeconds>=605,'Simulated elapsed time must reach teacher without a forced ending')
    assert(!chats.at(-1).messages.some(m=>m.text.includes('Wild mushroom')))
    const originalImage=await page.locator('#generated').getAttribute('src')
    await Promise.race([Promise.all([prep.promise,frame.promise]),new Promise((_,fail)=>setTimeout(()=>fail(Error('not prepared')),8000).unref())])
    await page.locator('#paper').getByText('The Salt Room').waitFor()
    assert(!await page.getByText('Pier 7').count())
    assert.equal(await page.locator('#generated').getAttribute('src'),originalImage)
    await page.fill('#draft','Now the ferry instead, please.')
    await page.click('#send')
    await page.getByText('Pier 7',{exact:true}).waitFor({timeout:9000})
    assert(!await choose.count() && !await page.locator('#paper [aria-pressed=true]').count())
    await page.waitForFunction(old=>document.querySelector('#generated')?.src!==old,originalImage)
    assert.equal(jobs.filter(b=>b.brief==='departure times').length,1)
    assert(jobs.some(b=>b.reserve?.brief==='departure times' && b.messages.some(m=>m.text.includes('ferry'))))
    assert(!JSON.stringify(chats).includes('Pier 7'))
    assert.equal(await page.locator('#paper').getAttribute('data-layout'),'board')
    await page.getByText('Which sailing would get us there in time?',{exact:true}).waitFor()
    if(preview)await page.screenshot({path:path.join(path.dirname(preview),'a25-board.jpg'),quality:92,animations:'disabled'})
    await page.fill('#draft','North port now leaves at 13:50 from Dock 4.')
    await page.click('#send')
    await page.getByRole('button',{name:/North port.*Dock 4.*13:50/}).waitFor({timeout:9000})
    assert(!await page.getByText('13:30').count())
    assert(await page.getByText('14:05').isVisible())
    await page.fill('#draft','The wetland trail once we get there.')
    await page.click('#send')
    const pin=page.locator('#paper [data-pin="1"]')
    await pin.waitFor({timeout:9200})
    assert.equal(chats.at(-1).desk.quotes[0].text,'North port now leaves at 13:50 from Dock 4.')
    assert.equal(chats.at(-1).desk.material.rows[0].aside,'13:50')
    await page.locator('#paper [data-region="1"]').click()
    assert.equal(await pin.getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('#paper [data-index="1"]').getAttribute('aria-pressed'),'true')
    assert.match(await page.innerText('#paper .map-detail'),/Closed for repairs/)
    await page.locator('#paper [data-pin="2"]').press('Enter')
    assert.match(await page.innerText('#paper .map-detail'),/North trail/)
    await pin.click()
    if(preview || process.argv.includes('--a25-map-preview')) {
      await page.setViewportSize({width:1440,height:900})
      await act('film')
      await page.mouse.move(3,3)
      await page.screenshot({path:path.join(preview?path.dirname(preview):'docs','a25-map.jpg'),quality:94,animations:'disabled'})
      await act('text')
    }
    await act('scene')
    await act('clearScene')
    assert.equal(await page.locator('#generated').count(),0)
    assert(await page.isHidden('#material'))
    await act('scene')
    await page.fill('#situation','a different place')
    await act('ownScene')
    await page.getByText(/重新配图/).first().waitFor()
    assert(await page.isVisible('#talk') && !await page.isVisible('#generated'))
    assert.equal((await page.innerText('#finish')).trim(),'回顾')
    await page.waitForFunction(()=>document.getElementById('line').textContent==='我的情境')
    const newRole=await Promise.race([changed.promise,new Promise((_,fail)=>setTimeout(()=>fail(Error('missing prediction')),5000).unref())])
    assert(!newRole.messages.some(m=>m.text.includes('ferry')),'Previous role play entered a new prediction')
    assert(!await page.locator('#generated').count())
    return {images,predictions:jobs.length,point:true,replaced:true,decoded:true,failedOpen:true}
  } finally {
    drafting.resolve()
    early.resolve()
    painting.resolve()
    await page.goto('about:blank').catch(()=>{})
    await page.setViewportSize(size)
    await peer.evaluate(()=>window.pc?.close()).catch(()=>{})
    app.server.closeAllConnections()
    await new Promise(done=>app.server.close(done))
    await app.drained
    if(mobile){
      await page.setExtraHTTPHeaders({})
      assert.equal(fs.readFileSync(mobile.lock,'utf8'),String(process.pid))
      assert.equal(fs.realpathSync(data),data)
      for(const sub of fs.readdirSync(data,{recursive:true}).sort().reverse()){
        const f=path.join(data,sub)
        assert.equal(fs.realpathSync(f),f)
        assert(/^(learners\.sqlite|learners(\/[a-f\d-]{36}(\/teacher\.sqlite)?)?)$/.test(sub),sub)
        if(fs.lstatSync(f).isDirectory()) fs.rmdirSync(f)
        else {assert(fs.lstatSync(f).isFile() && fs.statSync(f).nlink===1);fs.unlinkSync(f)}
      }
      fs.rmdirSync(data)
    }
  }
}
