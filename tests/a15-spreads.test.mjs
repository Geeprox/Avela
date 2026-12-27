import test from 'node:test'
import assert from 'node:assert/strict'
import {Thread} from '../web/thread.js'
import {spreads,paginate,notebook} from '../web/spreads.js'

test('T1 学员先开口和老师未获回答时，对页留空', () => {
  assert.deepEqual(spreads([]), [])
  const first = {role:'user', text:'明天要接客户', voice:false}
  const question = {role:'assistant', text:'Where will you meet?', voice:false}
  assert.deepEqual(spreads([first, question]), [{left:first}, {left:question}])
})

test('T6 同一人连续发言按原段落合页，保留空白、转写标记和字面文本', () => {
  const entries = Object.freeze([
    {role:'assistant', text:'  What\nwould you say? ', language:'英语'},
    {role:'assistant', text:'Take your time.', voice:true, start:10},
    {role:'user', text:'<b>Welcome</b> & hello!', voice:true, end:20},
    {role:'user', text:'  Welcome!  '}
  ].map(Object.freeze))
  assert.deepEqual(spreads(entries), [{
    left:{role:'assistant', text:'  What\nwould you say? \nTake your time.', voice:true},
    right:{role:'user', text:'<b>Welcome</b> & hello!\n  Welcome!  ', voice:true}
  }])
})

test('T6 迟到的转写插回打断处，重开后不重复原先合并的句子', () => {
  const thread = new Thread()
  thread.beginAudio('英语')
  thread.fragment({role:'assistant', delta:'Tell me', start_ms:0, end_ms:200})
  thread.fragment({role:'assistant', delta:' more.', start_ms:600, end_ms:800})
  const before = spreads(thread.entries)
  thread.fragment({role:'user', delta:'Wait!', start_ms:300, end_ms:400})
  assert.deepEqual(spreads(thread.entries), [
    {left:{role:'assistant', text:'Tell me', voice:true}, right:{role:'user', text:'Wait!', voice:true}},
    {left:{role:'assistant', text:' more.', voice:true}}
  ])
  assert.equal(before[0].left.text, 'Tell me more.')
})

test('T8 长课原文逐条只出现一次，切换课堂只读新传入的发言', () => {
  const entries = Array.from({length:400}, (_, i) => ({
    role:i % 2 ? 'user' : 'assistant', text:i ? String(i) : '📝'.repeat(25000), voice:false
  }))
  assert.deepEqual(spreads(entries).flatMap(({left, right}) => [left, right]), entries)
  const next = {role:'assistant', text:'おはよう', voice:false}
  assert.deepEqual(spreads([next]), [{left:next}])
})

test('中英文手记按实际容量断页，换行、组合字符和长词逐字复原',()=>{
  const segment=new Intl.Segmenter('en',{granularity:'grapheme'})
  const source=('我想试试 the chef’s menu. 👩🏽‍🍳 Cafe\u0301\n\n'+'a'.repeat(150)).repeat(10)
  for(const max of [4,37,100,200]) {
    const parts=paginate(source,s=>[...segment.segment(s)].length<=max)
    assert.equal(parts.join(''),source)
    assert(parts.every(s=>s && [...segment.segment(s)].length<=max))
    assert.deepEqual(parts.flatMap(s=>Array.from(segment.segment(s),g=>g.segment)),Array.from(segment.segment(source),g=>g.segment))
  }
})

test('新旧手记和获得许可的随堂记录按时间排序，记录仅保留学习发现，标注更正',()=>{
  const old=[{date:'2024/12/02',text:'后写的'},{date:'2024/12/02',text:'先写的'}]
  const notes=[{createdAt:Date.parse('2025-12-13'),id:'mine',text:'最新'},...old]
  const records=[{skill:'追问',finding:'我听懂了',evidence:'private',provenance:{origin:'correction',id:'1',at:'2025-01-01'}}]
  const pages=notebook(notes,records)
  assert.deepEqual(pages.map(p=>p.text),['先写的','后写的','追问\n\n我听懂了','最新'])
  assert.match(pages[2].title,/本人更正/)
  assert(!JSON.stringify(pages).includes('private'))
  assert.equal(notebook(notes,[]).length,3)
})
