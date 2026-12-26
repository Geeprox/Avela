import test from 'node:test'
import assert from 'node:assert/strict'
import {Thread} from '../web/thread.js'

test('fragments can arrive after an interruption and in different orders', () => {
  const t = new Thread()
  t.entries.push({role:'user',text:'先让我说完'})
  t.beginAudio()
  t.fragment({role:'assistant',delta:' about it.',start_ms:700,end_ms:900})
  t.fragment({role:'assistant',delta:'Tell me',start_ms:100,end_ms:650})
  assert.equal(t.entries[1].text,'Tell me about it.')
  t.fragment({role:'user',delta:'Wait',start_ms:550,end_ms:850})
  assert.deepEqual(t.entries.map(m=>m.text),['先让我说完','Tell me','Wait',' about it.'])
  assert.equal(t.context()[2].role,'user')
  t.beginAudio()
  t.fragment({role:'assistant',delta:'Ready?',start_ms:1,end_ms:100})
  assert.equal(t.entries.at(-1).text,'Ready?')
  assert.equal(t.entries.length,5)
})

test('long history is bounded for the model, the displayed originals survive', () => {
  const t = new Thread()
  for(let i=0;i<150;i++) t.entries.push({role:'user',text:String(i)})
  t.entries.push({role:'assistant',text:'   '})
  const context = t.context()
  assert(context.length <= 128)
  assert.equal(context.at(-1).text,'149')
  assert.equal(t.entries.length,151)
})
