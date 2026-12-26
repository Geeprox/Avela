import {test} from 'node:test'
import assert from 'node:assert/strict'
import {verifyWrite} from '../deploy/verify-write.mjs'

test('验收写入超时后只查询原访客，不重发，内容或版本不同不能算成功',async()=>{
  const add={op:'add',item:{text:'合成测试',support:'prompted'}}
  const after={revision:1,items:[{...add.item,id:'example'}]}
  const routes=[]
  const lost=result=>async route=>{
    routes.push(route)
    if (route==='memory/commit') throw new DOMException('timeout','TimeoutError')
    return result
  }
  assert.equal((await verifyWrite(lost(after),0,add)).recovered,true)
  assert.deepEqual(routes,['memory/commit','memory'])
  await assert.rejects(verifyWrite(lost({...after,revision:0}),0,add))
  await assert.rejects(verifyWrite(lost({...after,items:[{...after.items[0],text:'different'}]}),0,add))
  const remove={op:'delete',id:'example'}
  await assert.rejects(verifyWrite(lost({...after,revision:2}),1,remove))
  assert((await verifyWrite(lost({revision:2,items:[]}),1,remove)).recovered)
  assert.equal((await verifyWrite(async()=>after,0,add)).recovered,false)
})
