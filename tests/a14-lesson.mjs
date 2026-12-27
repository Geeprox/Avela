import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

export const wish='我想在闲聊时抓住一个有意思的细节，自己接着问一句。总是只会说 Nice。'
export const example='How did you get into tango?'
export const other='How did she even get it through the door?'
const student=text=>({role:'user',text,turnId:randomUUID()})
const teacher=text=>({role:'assistant',text})

export function ordinary(end='own') {
  const messages=[
    student(wish),
    teacher("I've been taking tango lessons on Saturday mornings."),
    student('Oh, nice. 我想问他怎么开始跳探戈的。英语怎么说？'),
    teacher('可以这样问。'+example),
    student(example)
  ]
  if (end!=='echo') messages.push(
    teacher('A neighbor invited me. We try all sorts of things in our building. Maya built a canoe in her tiny kitchen last month.'),
    student(end==='own'?other:'今天说够了，我想听听后面发生了什么。'))
  return {language:'英语',intent:'learn',memoryRevision:0,messages}
}

const turns=ordinary().messages
const answers=new Map([0,2,4].map(i=>[turns[i].text,turns[i+1].text]))
answers.set(other,'She took it out through the window!')
export const answerTo=text=>answers.get(text)

export function inClassNote(messages) {
  const echo=messages.find(m=>m.text===example)
  const own=messages.find(m=>m.text===other)
  assert(echo.possibleRepeat && !own.possibleRepeat)
  const common={basis:'observed',skill:'顺着细节追问',reliability:'只看到这次文字交流',probe:''}
  const profile=[
    {...common,ref:echo.ref,support:'imitated',context:'聊起周末的舞蹈课',help:'先听了完整示范',
      finding:'你照着示范问起我怎么开始跳探戈。',evidence:'借用了刚才的整句问法'},
    {...common,ref:own.ref,support:'independent',context:'聊到朋友在厨房里造船',help:'没有给出问法',
      finding:'你自己想到了门太窄，追问她怎么把船搬出来。',evidence:'从厨房的大小想到搬船的困难'}]
  return {decision:'note',destination:'',focus:'',assessment:'',next:'',method:'',adjustment:'',
    course:[],milestones:[],insights:[],profile,scene:null,today:null,
    connections:[{earlierRef:echo.ref,currentRef:own.ref,material:'changed',outcome:'met'}]}
}

export async function playLesson(page) {
  const begin=page.locator('[data-act=beginClass]:visible').first()
  await begin.click()
  await page.fill('#firstWords',wish)
  await page.check('#reviewClass')
  assert.equal(await page.locator('#comparison').count(),0)
  for (const {text} of turns.filter(x=>x.role==='user')) {
    const sent=page.waitForResponse(r=>r.url().endsWith('/api/chat'))
    if (text===wish) await page.locator('[data-act=meetText]').click()
    else {
      await page.fill('#draft',text)
      await page.click('#send')
    }
    assert.equal((await sent).status(),200)
    await page.getByText(answerTo(text),{exact:true}).first().waitFor({state:'attached'})
  }
}

export async function sameLesson({scope,service,route,reopen,otherUser,input}) {
  const {messages}=ordinary()
  const {record}=await service('plan',{messages})
  scope.version=record.version
  const saved=await reopen()
  assert(!saved.study && !saved.plan.connections)
  const [pair]=saved.connections
  assert.equal(pair.sameLesson,true)
  const {before,after}=pair
  assert.equal(before.provenance.id,messages[4].turnId)
  assert.equal(after.provenance.id,messages[6].turnId)
  assert.deepEqual([before.support,after.support],['imitated','independent'])
  const opening={opening:true}
  for (const [path,extra] of [['chat',opening],['live',{sdp:'offer'}]]) {
    await service(path,extra)
    const [{content}]=JSON.parse(input())
    const text=typeof content==='string'?content:content[0].text
    const {longTerm}=JSON.parse(text.slice(text.indexOf('{')))
    const link=longTerm.connections.find(x=>x.sameLesson)
    assert.equal(link.before.finding,before.finding)
    assert.equal(link.after.finding,after.finding)
    for(const raw of [example,other,before.provenance.id,after.provenance.id]) assert(!input().includes(raw))
  }
  for (const extra of [{intent:'free'},{memoryRevision:null},{language:'日语',version:0},...otherUser?[otherUser]:[]]) {
    await service('chat',{messages:[{role:'user',text:'Hi'}],...extra})
    assert(!input().includes(before.finding) && !input().includes(after.finding))
  }
  const update=await route('plan/retract',{evidenceId:before.provenance.id})
  scope.version=update.version
  assert(!(await reopen()).connections)
  await service('live',{sdp:'offer'})
  assert(!input().includes(before.finding) && !input().includes('sameLesson') && input().includes(after.finding))
}
