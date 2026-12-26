import assert from 'node:assert/strict'

// The deployment probe uses its own empty visitor profile and only one writer.
export async function verifyWrite(request,revision,change) {
  let reply
  try {
    reply=await request('memory/commit',{revision,changes:[change]})
  } catch(err) {
    if (err.name!=='TimeoutError') throw err
  }
  const state=await request('memory')
  assert.equal(state.revision,revision+1)
  if (reply!==undefined) assert.deepEqual(reply,state)
  if (change.op==='add') {
    assert.equal(state.items.length,1)
    for(const [key,value] of Object.entries(change.item)) assert.equal(state.items[0][key],value)
    assert(state.items[0].id)
  } else {
    assert.equal(change.op,'delete')
    assert.deepEqual(state.items,[])
  }
  return {state,recovered:reply===undefined}
}
