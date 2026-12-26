import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

export async function listeningCue({scope,service,route,reopen,input,other,reply}) {
  const cue={text:'hidden',audio:'signal',overlap:true}
  const turnId=randomUUID()
  const messages=[
    {role:'assistant',voice:true,text:'I grow vegetables on the roof. Try starting with “How did you…”'},
    {role:'user',voice:true,text:reply,turnId,cue}
  ]
  const context=()=>{
    const [{content}]=JSON.parse(input())
    const text=typeof content==='string'?content:content[0].text
    return JSON.parse(text.slice(text.indexOf('{')))
  }
  const {record}=await service('plan',{messages,auto:true,background:true,operation:randomUUID()})
  assert.deepEqual(context().lesson.messages.at(-1).cue,cue)
  assert(!input().includes(turnId))
  scope.version=record.version
  const saved=await reopen()
  const fact=saved.plan.profile.find(item=>item.provenance?.id===turnId)
  assert.equal(fact.basis,'observed')
  assert.equal(fact.provenance.source,'voice')
  assert.deepEqual(fact.provenance.cue,cue)
  const history=await route('plan/history')
  assert.deepEqual(history.items.find(item=>item.provenance.id===turnId).provenance,fact.provenance)

  const visits=[['chat',{opening:true}],['live',{sdp:'offer'}]]
  for (const [path,extra] of visits) {
    await service(path,extra)
    const seen=context().longTerm.profile.find(item=>item.finding===fact.finding)
    assert.equal(seen.provenance.source,'voice')
    assert.deepEqual(seen.provenance.cue,cue)
    assert(!input().includes(turnId) && !input().includes(reply))
  }
  function assertAbsent(data) {
    const value=JSON.stringify(data)
    for (const part of [turnId,fact.finding,'"cue":']) assert(!value.includes(part))
  }
  for (const extra of [{language:'日语',version:0},{intent:'free'},{memoryRevision:null},...other?[other]:[]]) {
    await service('chat',{messages:[{role:'user',text:'Hi'}],...extra})
    assertAbsent(context())
  }
  scope.version=(await route('plan/retract',{evidenceId:turnId})).version
  const remaining=await reopen()
  assertAbsent([remaining,await route('plan/history')])
  for (const [path,extra] of visits) {
    await service(path,extra)
    const next=context()
    assert.equal(next.longTerm.goal,saved.brief)
    assertAbsent(next)
  }
}
