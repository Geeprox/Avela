import assert from 'node:assert/strict'

const question='我想先听朋友讲件趣事，再看他说的英文。'
const invitation='好，听听朋友刚学的一项新本领。'
const usage={input_tokens:53,output_tokens:12}

export function offerReply(payload) {
  if (payload.input.at(-1)?.content!==question || !payload.tools?.some(t=>t.name==='offer_listening')) return
  return Response.json({status:'completed',usage,output:[{type:'function_call',name:'offer_listening',
    status:'completed',call_id:'synthetic-call',arguments:JSON.stringify({text:invitation})}]})
}

export async function listeningOffer({service,route,reopen,calls,other,prior}) {
  const history=await route('plan/history')
  const before=await route('plan/read')
  const messages=[{role:'user',text:question}]
  const start=calls.length
  const reply=await service('chat',{messages,canInviteListening:true})
  assert.deepEqual(reply,{text:invitation,offer:'listenFirst',usage})
  assert.equal(calls.length,start+1)
  assert(JSON.stringify(calls.at(-1).input).includes(prior))
  for (const extra of [{},{intent:'free',canInviteListening:true}]) {
    const ordinary=await service('chat',{messages,...extra})
    assert(ordinary.text && ordinary.offer===undefined)
    assert(!calls.at(-1).tools?.some(t=>t.name==='offer_listening'))
  }

  const exchange=[...messages,{role:'assistant',text:reply.text}]
  async function voice(options) {
    const {sdp}=await service('live',{sdp:'offer',...options})
    assert.equal(sdp,'answer')
    const [first,...turns]=calls.at(-1).input
    const text=first.content[0].text
    const settings=JSON.parse(text.slice(text.indexOf('{')))
    assert.equal(settings.listenFirst,options.listenFirst)
    assert.deepEqual(turns.map(m=>({role:m.role,text:m.content[0].text})),options.messages)
    return text
  }
  const settings=await voice({messages:exchange,listenFirst:true})
  assert(settings.includes(prior))
  await voice({messages:exchange})
  for (const extra of [{memoryRevision:null},{language:'日语',version:0},...other?[other]:[]]) {
    const isolated=await voice({messages:[{role:'user',text:'Hi.'}],listenFirst:true,...extra})
    for (const value of [prior,question,invitation]) assert(!isolated.includes(value))
  }
  const after=await reopen()
  assert.equal(after.version,before.version)
  assert.deepEqual(after.plan,before.plan)
  assert.deepEqual(await route('plan/history'),history)
}
