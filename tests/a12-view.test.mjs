import test from 'node:test'
import assert from 'node:assert/strict'
import {journeyView} from '../web/journey.js'
import {createPlanning} from '../web/planning.js'

const before={basis:'observed',skill:'接住对方的话',finding:'根据问句开头追问了邻居的旅程',context:'和邻居等电梯',
  support:'prompted',help:'给了一句开头',evidence:'在文字里问到旅程',reliability:'只见到这次文字回答',
  provenance:{id:'earlier',at:'2026-02-01T10:00:00Z',source:'text'}}
const after={basis:'observed',skill:'顺着细节追问',finding:'听到同伴提起徒步后询问路线',context:'和旅伴聊近况',
  support:'independent',help:'未给提示',evidence:'问到了路线',reliability:'只保留转写，发音未知',
  provenance:{id:'later',at:'2026-02-06T10:00:00Z',source:'voice'}}
const pair={before,after,material:'changed',outcome:'met'}
const record={version:7,language:'英语',connections:[pair],plan:null}
const ui={esc:x=>String(x).replaceAll('<','&lt;'),
  button:(action,label,style,icon,id)=>'<button data-act="'+action+'" data-value="'+(id||'')+'">'+label+'</button>'}
const view=(connections,options={})=>journeyView({record:{...record,connections},person:{name:'Lin'},tab:'profile',...ui,...options})

test('没有当前课程仍能同时核对两次交流，记录日期、媒介、帮助和局限分开看',()=>{
  const html=view([pair])
  assert.match(html,/<div class="j-caption">.*顺着细节追问.*<\/div>/)
  assert.match(html,/记录相隔 5 天/)
  assert.match(html,/换了材料/)
  assert.match(html,/独立表达/)
  assert.match(html,/这次达成目标/)
  for (const item of [before,after]) {
    for (const value of [new Date(item.provenance.at).toISOString(),item.context,item.finding,item.help,item.evidence,item.reliability])
      assert(html.includes(value),value)
    for (const action of ['editEvidence','retract'])
      assert(html.includes('data-act="'+action+'" data-value="'+item.provenance.id+'"'))
  }
  assert.match(html,/文字[\s\S]*有提示[\s\S]*语音转写/)
  assert.doesNotMatch(html,/还需要一次实际练习|还在了解你|已掌握/)
  assert(!view([pair],{tab:'plan'}).includes(before.finding))
  assert.doesNotMatch(view([pair],{busy:true}),/data-act="(?:editEvidence|retract)"/)
})

test('同题跟读、未完成和没有把握的情况，不展示成独立完成或遗忘',()=>{
  const repeat=view([{...pair,material:'repeated',after:{...after,support:'imitated',finding:'<img src=x>跟读了示范'}}])
  assert.match(repeat,/用过的材料/)
  assert.match(repeat,/跟读或模仿/)
  assert.match(repeat,/&lt;img/)
  assert.doesNotMatch(repeat,/<img|独立完成|独立表达|迁移/)
  const unfinished=view([{...pair,outcome:'notYet'}])
  assert.match(unfinished,/尚未达成/)
  assert.doesNotMatch(unfinished,/独立完成|已掌握|忘记/)
  const archive=view([{...pair,outcome:'notYet'}],{archive:{items:[after],trail:[undefined]}})
  assert.match(archive,/独立表达/)
  assert.doesNotMatch(archive,/当次独立完成/)
  assert.match(view([],{archive:{items:[after],trail:[undefined]}}),/独立表达/)
  const unsure=view([{...pair,material:'unsure',outcome:'unclear',after:{...after,support:'unknown'}}])
  assert.match(unsure,/帮助情况不明/)
  assert.match(unsure,/材料是否相同不确定/)
  assert.match(unsure,/是否达成还不确定/)
  assert.doesNotMatch(unsure,/已掌握|独立完成|尚未达成/)
})

test('未确认的线索和不完整的关联不展示，当前依据与成对记录不重复',()=>{
  for (const invalid of [{candidate:true},{after:null},{before:after},{before:{...before,basis:'self'}}])
    assert(!view([{...pair,...invalid}]).includes(after.finding))
  const html=view([],{record:{...record,plan:{profile:[before,after,{basis:'unknown',skill:'讲笑话',finding:'还未观察'}]}}})
  for (const item of [after,before]) assert.equal(html.split(item.finding).length,2)
  assert.match(html,/讲笑话/)
})

test('只有可用的练习方法才可从计划中发起跨语言参考，和比较练法独立',()=>{
  const show=(method,extra)=>view([],{record:{...record,plan:{method}},tab:'plan',canCompare:false,...extra})
  assert.match(show('说完再纠正'),/为什么这样练[\s\S]*说完再纠正[\s\S]*data-act="borrowMethod"/)
  assert.doesNotMatch(show('  '),/borrowMethod/)
  assert.doesNotMatch(show('说完再纠正',{busy:true}),/borrowMethod/)
})

test('两端都不在当前画像时，仍可分别更正和撤回。取消、语言变化和过期操作不会写入',async t=>{
  const sheet={open:false,dataset:{}}
  const elements={sheet,evidenceCorrection:{value:'这句我看了翻译。',focus(){}}}
  const original=globalThis.document
  const channel=globalThis.BroadcastChannel
  globalThis.BroadcastChannel=undefined
  t.after(()=>{globalThis.BroadcastChannel=channel})
  t.after(()=>{if (original===undefined) delete globalThis.document;else globalThis.document=original})
  globalThis.document={getElementById:id=>elements[id]}
  const lesson={language:'英语',memoryRevision:2,messages:[]}
  const writes=[]
  let saved=record
  const {actions}=createPlanning({
    ui:{...ui,sheet(title,html,panel){Object.assign(sheet,{open:true,html,dataset:{panel}})},resetScene(){}},
    person:{id:crypto.randomUUID(),name:'Lin'},busy:()=>false,ready:()=>false,lesson:()=>lesson,refreshHome(){},
    async api(route,data) {
      if (route==='plan/read') return saved
      writes.push([route,data])
      const remaining=data.evidenceId==='earlier'?after:before
      saved={...record,version:8,connections:[],plan:{profile:[remaining]}}
      return saved
    }
  })
  for (const [action,confirm,route,source,extra] of [
    ['editEvidence','confirmCorrection','plan/correct',before,{correction:elements.evidenceCorrection.value}],
    ['retract','confirmRetract','plan/retract',after,{}]
  ]) {
    saved=record
    await actions.profile()
    const id=source.provenance.id
    actions[action](id)
    assert(sheet.html.includes(source.finding))
    assert(sheet.html.includes('data-act="'+confirm+'"'))
    actions.cancelEvidence()
    await actions[confirm](id)
    actions[action](id)
    lesson.language='日语'
    await actions[confirm](id)
    lesson.language='英语'
    assert.equal(writes.length,0)
    await actions.profile()
    actions[action](id)
    await actions[confirm](id)
    assert.deepEqual(writes.pop(),[route,{language:'英语',memoryRevision:2,version:7,evidenceId:id,...extra}])
    assert(!sheet.html.includes(source.finding))
    await actions.profile()
    assert(sheet.html.includes(saved.plan.profile[0].finding))
    assert(!sheet.html.includes(source.finding))
    actions[action](id)
    await actions[confirm](id)
    assert.equal(writes.length,0)
  }
})
