import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch} from '../server/app.mjs'
import {exercise,simulation,utterance,words} from './a11-fixture.mjs'
import {exercise as continued} from './a12-fixture.mjs'

async function classroom(t) {
  const provider=simulation().provider
  const {origin,url,server}=await launch({provider,vault:{get:async()=>'fixture'}})
  t.after(()=>{server.closeAllConnections();server.close()})
  const post=async(path,body,phase,status=200)=>{
    const response=await fetch(origin+path,{method:'POST',headers:{origin,authorization:'Bearer '+url.split('#')[1],
      'content-type':'application/json'},body:JSON.stringify(body)})
    const data=await response.json()
    assert.equal(response.status,status,path+' '+(data.error||''))
    return data
  }
  const enter=async name=>{
    const {token}=await post('/api/learners/enter',{mode:'create',name})
    return {learnerSession:token,language:'英语',intent:'learn',version:0,memoryRevision:0,comparison:true}
  }
  const invoke=(path,body,teacher)=>{
    Object.assign(provider,teacher)
    return post(path,body)
  }
  return {post,invoke,enter,provider}
}

test('独立版实际 HTTP 把课堂尝试、换材料、盲评与停止连起来',async t=>{
  const {post,enter,invoke}=await classroom(t)
  await exercise({post,invoke,who:await enter('Indigo')})
})

test('T8 搭档交流里拒绝比较或记录后，不把对话送给观察者',async()=>{
  const {provider,calls}=simulation()
  const task={place:'下课了',partner:'Jo',opening:'Hi!',skill:'闲聊',hint:'聊近况'}
  for(const text of ['不要记住这次聊天','停止比较']) {
    const turns=[{role:'user',text},{role:'assistant',text:'Sure.'}]
    await assert.rejects(provider.transfer({sourceId:'t',phase:'assess',language:'英语',turns,task,
      elapsedMs:3,support:'none',shownHint:false},'fixture'),{status:400})
  }
  assert(!calls.length)
})

test('独立版在日常教学中接续两次观察，只让本人确认的建议进入外语课',async t=>{
  const {post,enter,invoke}=await classroom(t)
  await continued({post,invoke,who:await enter('Leaf'),other:await enter('Oak')})
})

test('仅提议而没有课程也能查回原操作，不能把之后的同意误当作提案回执',async t=>{
  const {post,enter,provider}=await classroom(t)
  const proposal={...await enter('Maple'),operation:crypto.randomUUID(),messages:[utterance('商量一下练法。')]}
  const {record}=await post('/api/plan',proposal)
  assert.equal(record.plan,null)
  provider.plan=()=>assert.fail('不应再请求教师')
  const again=await post('/api/plan',proposal)
  assert.equal(again.replayed,true)
  assert.equal(again.record.study.id,record.study.id)
  await post('/api/plan/study',{...proposal,version:record.version,studyId:record.study.id,action:'accept'})
  await post('/api/plan',{...proposal,version:record.version},null,409)
})

test('暂停和退出优先于在途试验。新用户、另一语言、旧授权不能查看或保存结果',async t=>{
  const {post,enter,provider}=await classroom(t)
  const a=await enter('Ash'),b=await enter('Pear')
  const {record}=await post('/api/plan',{...a,messages:[utterance('愿意听听你的提议。')]})
  const consent={...a,version:record.version,studyId:record.study.id,action:'accept'}
  for(const other of [b,{...a,language:'日语'}]) {
    const read=await post('/api/plan/read',other)
    assert(!read.study)
    await post('/api/plan/study',{...other,action:'accept',studyId:record.study.id},null,409)
  }
  const active=await post('/api/plan/study',consent)
  const body={...a,version:active.version,studyId:active.study.id}
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  const teaching=provider.plan
  provider.plan=async(...args)=>{
    const result=await teaching(...args)
    started.resolve()
    await release.promise
    return result
  }
  const pending=post('/api/plan',{...body,messages:[utterance(words[1])]},null,409)
  await started.promise
  const paused=await post('/api/plan/study',{...body,action:'pause'})
  release.resolve()
  await pending
  assert.equal(paused.study.status,'paused')
  assert.equal((await post('/api/plan/read',a)).study.trials.length,0)
  await post('/api/live',{...body,sdp:'offer'},null,409)
  await post('/api/learners/leave',a)
  await post('/api/plan/read',a,null,401)
})

test('旧试听请求不会触发模型，通话仍使用个人选择',async t=>{
  const {post,enter,provider}=await classroom(t)
  const sample={voiceId:'cedar',sdp:'offer'}
  await post('/api/audition',sample,null,404)
  const who=await enter('Tao')
  await post('/api/learners/voice',{...who,voiceId:'brise'})
  await post('/api/audition',{...who,...sample},null,404)
  assert.equal((await post('/api/learners/current',who)).voiceId,'brise')
  provider.live=async body=>({sdp:body.voiceId})
  assert.equal((await post('/api/live',{learnerSession:who.learnerSession,...sample})).sdp,'brise')
  await post('/api/learners/leave',who)
  await post('/api/audition',{...who,...sample},null,401)
})
