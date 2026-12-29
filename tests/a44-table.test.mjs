import test from 'node:test'
import assert from 'node:assert/strict'
import {createProvider} from '../server/provider.mjs'
import {publicPage,invitation} from '../web/guest.js'
import {partnerInput} from '../server/partner.mjs'
const material={title:'Ferry',layout:'board',kicker:'Harbour',rows:[
  {label:'Wharf',detail:'13:15',aside:'£4'},{label:'Quay',detail:'14:00',aside:'£7'}]}
const desk={material,point:0,edition:2,opportunity:'私人资料',quotes:[{role:'user',text:'我的预算'}]}
const guest={partner:'船员',voice:'quartz',opening:'Which boat?'}
const body={language:'英语',guest,turns:[{role:'user',text:'This one.'}]}
test('T4/T8 以邀请版本公开可见物件。草稿、错误指认、整张私人桌面和错版不能进入搭档请求',()=>{
  assert(!publicPage(desk,1))
  assert(!publicPage({...desk,material:null},2))
  assert(!publicPage({...desk,point:2},2))
  assert(!publicPage({...desk,material:{...material,private:'预算'}},2))
  assert(!invitation({...guest,place:'港口',skill:'购票',hint:'车票',edition:-1}))
  const page=publicPage(desk,2)
  assert.deepEqual(Object.keys(page).sort(),['edition','material','point'])
  for(const phase of ['speak','partner']){
    const request=(p,hint='秘密')=>partnerInput({...body,page:p,phase,desk,task:{hint}})
    const req=request(page)
    assert.equal(JSON.stringify(req).includes('私人'),false)
    assert(!JSON.stringify(req).includes('预算'))
    assert.deepEqual(req,request(page,'另一件事'))
    assert(!JSON.stringify(request(undefined)).includes('Quay'))
    assert.notDeepEqual(req,request({...page,point:1}))
    assert.throws(()=>request({...page,point:25}))
    assert.notDeepEqual(req,request({...page,material:{...material,rows:[{...material.rows[0],aside:'£7'},material.rows[1]]}}))
  }
})
test('T4 先改真实可见行再邀请。文字和 Live 同样可以只说话',async()=>{
  const task={...guest,hint:'提示',place:'码头',skill:'换船',text:'问问他吧。',edition:2}
  const p=createProvider({fetchImpl:async(_,{body})=>{
    const d=JSON.parse(body)
    const tools=d.session?.delegation.responses.tools||d.tools
    assert(tools.find(t=>t.name==='offer_partner').parameters.properties.edition)
    if(d.session)return Response.json({transport:{sdp:'answer'}})
    return Response.json({output:[{type:'function_call',status:'completed',name:'offer_partner',arguments:JSON.stringify(task)}]})
  }})
  const req={desk,intent:'learn',language:'英语',messages:body.turns,canRevise:true,canGuide:true,memoryRevision:0,canInvitePartner:true}
  assert.equal((await p.chat(req,'fixture')).guest.edition,2)
  await p.live({...req,sdp:'offer'},'fixture')
})
