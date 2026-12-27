import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Thread} from '../web/thread.js'
import {createProvider} from '../server/provider.mjs'

const lesson={language:'英语',intent:'learn',memoryRevision:0}
const review={...lesson,reflection:true,identify:true}
function speech() {
  const thread=new Thread()
  thread.beginAudio('英语')
  const speak=(role,delta,start_ms,end_ms)=>thread.fragment({role,delta,start_ms,end_ms})
  speak('assistant','The first cup was too small.',20,1600)
  thread.present({audio:'signal',text:'available'})
  speak('user','What did you',1500,2200)
  return {thread,speak}
}

test('T6 speaker continues after a pause without assembling new evidence from overlapping captions',()=>{
  const {thread,speak}=speech()
  speak('user','use it for?',4200,5000)
  const original=thread.context(review)
  assert.deepEqual(thread.spokenReply(),{lead:'The first cup was too small.',reply:'What did you\nuse it for?'})
  assert.deepEqual(thread.context(review),original)
  assert.deepEqual(original.map(m=>m.text),['The first cup was too small.','What did you','use it for?'])
  assert.equal(original[1].cue.overlap,true)
  assert(!original[2].cue)
  speak('assistant','A tiny cactus.',5700,6400)
  assert.equal(thread.spokenReply(),undefined)
  speak('user','Oh!',6350,6900)
  assert.deepEqual(thread.spokenReply(),{lead:'A tiny cactus.',reply:'Oh!'})
})

test('T3 a late fragment only affects the spoken reply in its own session',()=>{
  const {thread,speak}=speech()
  speak('user','use it for?',4400,5100)
  speak('assistant','Did you mean this one?',2600,4300)
  assert.deepEqual(thread.spokenReply(),{lead:'Did you mean this one?',reply:'use it for?'})
  thread.beginAudio('英语')
  speak('user','Let me try again.',0,1100)
  assert.deepEqual(thread.spokenReply(),{lead:'',reply:'Let me try again.'})
  thread.separate()
  assert.equal(thread.spokenReply(),undefined)
  thread.beginAudio('日语')
  speak('user','待ってください。',0,1100)
  assert.deepEqual(thread.spokenReply(),{lead:'',reply:'待ってください。'})
})

test('T1/T7 Live first lesson stays compact, corrections and original messages still reach the teacher',async()=>{
  const calls=[]
  const client=createProvider({fetchImpl:async(url,init)=>{
    calls.push({bytes:Buffer.byteLength(init.body),session:JSON.parse(init.body).session})
    return Response.json({transport:{sdp:'answer'}},{status:201})
  }})
  const first='想练和朋友闲聊，聊聊周一吧。我喜欢分享自己的经历，不太想追问别人。'
  const body={...lesson,sdp:'sdp-offer',messages:[{role:'user',text:first,voice:false}]}
  await client.live(body,'fixture')
  const correction='今天我更想知道朋友过得怎么样。'
  const memory={id:'own',scope:'language',language:'英语',kind:'correction',text:correction}
  await client.live(body,'fixture',undefined,[memory],{version:2,language:'英语',plan:{focus:'谈近况'}})
  await client.live({...body,intent:'free'},'fixture',undefined,[],{version:2,language:'英语',plan:{focus:'谈近况'}})
  const [basic,resumed,free]=calls
  const previousFirstLessonBytes=31835
  assert(basic.bytes<previousFirstLessonBytes/2)
  assert.equal(basic.session.input.at(-1).content[0].text,first)
  assert.equal(resumed.session.input.at(-1).content[0].text,first)
  assert(resumed.session.input[0].content[0].text.includes(correction))
  assert(resumed.session.input[0].content[0].text.includes('谈近况'))
  assert(resumed.session.delegation.responses.tools.some(tool=>tool.name==='recall_learning'))
  assert(!JSON.stringify(free).includes('谈近况'))
  assert(!free.session.delegation.responses.tools)
  assert(!JSON.stringify(basic).includes(correction))
})
