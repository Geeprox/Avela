import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {createProvider} from '../server/provider.mjs'
import {Thread} from '../web/thread.js'
import {recall} from '../server/recall.mjs'

async function fixture(t, provider) {
  const vault = {get:async()=> 'test'}
  const {url,server,origin} = await launch({provider,vault})
  t.after(()=>server.close())
  async function post(action,body={},status=200,token=new URL(url).hash.slice(1)) {
    const r=await fetch(origin+'/api/'+action,{
      method:'POST',headers:{origin,authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    })
    const result=await r.json()
    assert.equal(r.status,status,JSON.stringify(result))
    return result
  }
  return post
}

const item = {language:'英语',kind:'hypothesis',text:'可能没听懂聚会的话题',source:'voice',
  evidence:'Oh, nice.',next:'试试降低语速'}
const add = item=>({op:'add',item})
const msg = {role:'user',text:'I tried pottery yesterday.'}
const corrected = '我听懂了，只是怕问得太私人。'

test('a correction affects voice and text requests, deletion and private lessons omit it', async t => {
  const payloads=[]
  const provider=createProvider({fetchImpl:async (url,{body})=>{
    payloads.push(JSON.parse(body))
    if (url.endsWith('/sessions')) return Response.json({transport:{sdp:'answer'}})
    return Response.json({output:[{role:'assistant',type:'message',content:[{type:'output_text',text:'ok'}]}]})
  }})
  const post=await fixture(t,provider)
  await post('memory',{},403,'bad')
  await post('memory/commit',{revision:0,changes:[add(item)]},403,'bad')
  assert.deepEqual(await post('memory'),{items:[],revision:0})
  const shared = {language:'日语',kind:'strategy',scope:'all',text:'先等我说完'}
  const {items:[guess]} = await post('memory/commit',{revision:0,changes:[add(shared),add(item)]})
  const lesson = {sdp:'offer',language:'英语',messages:[msg],memoryRevision:1}
  await post('chat',lesson)
  const old=JSON.stringify(payloads.pop().input)
  assert.match(old,/可能没听懂/)
  assert(!old.includes(item.evidence))
  await post('memory/commit',{revision:1,changes:[{op:'correct',id:guess.id,text:corrected}]})
  await post('live',lesson,409)
  assert.equal(payloads.length,0)
  for (const api of ['live','chat']) {
    await post(api,{...lesson,memoryRevision:2})
    const payload=payloads.pop()
    const input=JSON.stringify((payload.session || payload).input)
    assert.match(input,/怕问得太私人/)
    assert.match(input,/先等我说完/)
    assert.doesNotMatch(input,/没听懂|降低语速|Oh, nice/)
    await post(api,{...lesson,memoryRevision:2,language:'日语'})
    const jp=JSON.stringify(payloads.pop())
    assert.doesNotMatch(jp,/怕问得太私人/)
    assert.match(jp,/先等我说完/)
    await post(api,{...lesson,memoryRevision:null,memories:[item]})
    assert.doesNotMatch(JSON.stringify(payloads.pop()),/没听懂|怕问得太私人|先等我说完/)
  }
  await post('reflect',{...lesson,memoryRevision:null},400)
  await post('memory/commit',{revision:2,changes:[{op:'delete',id:guess.id}]})
  await post('chat',{...lesson,memoryRevision:3})
  assert.doesNotMatch(JSON.stringify(payloads.pop()),/怕问得太私人|没听懂/)
})

test('neither late model results nor stale review submissions can restore a discarded judgement',async t=>{
  for (const api of ['reflect','chat','live']) {
    const begun=Promise.withResolvers(), finish=Promise.withResolvers()
    const post=await fixture(t,{[api]:async()=>{
      begun.resolve()
      await finish.promise
      return {proposals:[{item,replaceId:null}],text:item.text,sdp:'old'}
    }})
    const {items:[{id}]}=await post('memory/commit',{revision:0,changes:[add(item)]})
    const late=post(api,{memoryRevision:1,messages:[msg]},409)
    await begun.promise
    await post('memory/commit',{revision:1,changes:[{op:'correct',id,text:corrected}]})
    finish.resolve()
    assert(!JSON.stringify(await late).includes(item.text))
    await post('memory/commit',{revision:1,changes:[add(item)]},409)
    const current=await post('memory')
    assert.equal(current.items.length,1)
    assert.equal(current.items[0].text,corrected)
  }
})

test('private and pre-correction content stays readable locally but cannot feed a new prompt',()=>{
  const thread=new Thread()
  thread.entries.push({role:'assistant',text:item.text,language:'英语'})
  thread.beginAudio('英语')
  thread.fragment({role:'user',delta:'我其实听懂了',start_ms:30,end_ms:120})
  thread.separate()
  thread.entries.push({...msg,language:'英语'})
  assert.deepEqual(thread.context(),[msg])
  assert.equal(thread.entries.length,3)
  thread.beginAudio('日语')
  thread.fragment({role:'user',delta:'ありがとう',start_ms:10,end_ms:40})
  assert.deepEqual(thread.context({reflection:true,language:'日语'}),[{role:'user',text:'ありがとう',voice:true}])
  assert.deepEqual(thread.context({reflection:true,language:'英语'}),[])
})

test('a relevant older event and the newest correction survive unrelated material',()=>{
  const mostRecent = {...item,text:'今天想学游泳'}
  const specific = {...item,text:'陶艺课上如何自然地追问'}
  const fix = {...item,text:corrected,kind:'correction'}
  const pool=[mostRecent,...Array(10).fill(0).map((_,i)=>({...item,text:'无关内容'+i})),specific,fix]
  const picked=recall(pool,{language:'英语',goal:'陶艺课上练追问'})
  assert.deepEqual(picked.slice(0,3),[fix,mostRecent,specific])
})
