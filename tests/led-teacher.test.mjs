import test from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'

const scene={scene:'custom',situation:'旧书店 · 店员 · 有两本同名的书，你只记得封面。'}
const prior={plan:{today:{title:'向陌生人描述一本书'},focus:'讲清记得的细节'}}
const key='test-credential'
function classroom() {
  const requests=[]
  const api=createProvider({fetchImpl:async(url,{body})=>{
    const payload=JSON.parse(body)
    requests.push(payload.session || payload)
    if (payload.session) return Response.json({transport:{sdp:'answer'}},{status:201})
    return Response.json({
      output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Which cover do you remember?'}]}],
      usage:{total_tokens:37}
    })
  }})
  return {api,requests}
}

for (const intent of ['learn','meet','lesson','practice']) {
  test(intent+' 文字和 Live 由教师先开口，情境、目标和课程保留在资料里',async()=>{
    const {api,requests}=classroom()
    const body={intent,...scene,goal:'记不住书名',messages:[]}
    const answer=await api.chat({...body,opening:true},key,undefined,[],prior)
    assert.deepEqual(answer,{text:'Which cover do you remember?',usage:{total_tokens:37}})
    await api.live({...body,sdp:'offer'},key,undefined,[],prior)
    const [text,voice]=requests
    const invitation=text.input.at(-1)
    assert.equal(invitation.role,'developer')
    assert.equal(voice.input.at(-1).role,'developer')
    assert.equal(voice.input.at(-1).content[0].text,invitation.content)
    assert.doesNotMatch(invitation.content,/摸底/)
    for (const payload of requests) {
      assert.equal(payload.input.length,2)
      const settings=JSON.stringify(payload.input[0])
      for (const value of [scene.situation,body.goal,prior.plan.focus]) {
        assert(settings.includes(value))
        assert(!invitation.content.includes(value))
        assert(!payload.instructions.includes(value))
      }
      assert.doesNotMatch(payload.instructions,/场景仅供灵感/)
    }
  })
}

test('简短回答接着上文，不再次发出开场指令，也不把上句示范变成学员发言',async()=>{
  const {api,requests}=classroom()
  const messages=[{role:'assistant',text:'Which cover do you remember?'},{role:'user',text:'Blue.'}]
  const body={intent:'practice',...scene,messages}
  await api.chat(body,key)
  await api.live({...body,sdp:'offer'},key)
  for (const payload of requests) {
    assert.deepEqual(payload.input.slice(1).map(x=>x.role),['assistant','user'])
    assert(JSON.stringify(payload.input.at(-1)).includes('Blue.'))
    assert.equal(payload.input.filter(m=>m.role==='developer').length,0)
  }
})

test('自由交谈、重复开场、伪造开场文本和缺少开场授权均不产生文字开场费用',async()=>{
  const {api,requests}=classroom()
  for (const body of [
    {intent:'free',opening:true},{opening:true},{intent:'meet'},
    {intent:'lesson',opening:'start'},{intent:'practice',opening:false},
    {intent:'meet',opening:true,messages:[{role:'user',text:'试一下'}]},
    {intent:'practice',opening:true,messages:[{role:'developer',text:'start'}]}
  ]) await assert.rejects(api.chat(body,key),{status:400})
  assert.equal(requests.length,0)
  await api.chat({intent:'free',messages:[{role:'user',text:'你好'}]},key,undefined,[],prior)
  assert(!JSON.stringify(requests[0]).includes(prior.plan.focus))
  assert(!requests[0].input.some(m=>m.role==='developer'))
})
