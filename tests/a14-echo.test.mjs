import test from 'node:test'
import assert from 'node:assert/strict'
import {evidenceMessages,markRepeats} from '../web/evidence.js'
import {readProposals} from '../server/reflection.mjs'
import {Thread} from '../web/thread.js'
import {transfer} from '../server/transfer.mjs'
import {ordinary,example,other} from './a14-lesson.mjs'

test('T6 只标记老师说过之后的整句，保留原话和采样前的提示',()=>{
  const first=Object.freeze({role:'user',text:example})
  const teacher=Object.freeze({role:'assistant',text:'试试看：'+example})
  const answer=Object.freeze({...first,voice:true,index:3})
  const marked=markRepeats([first,first,teacher,answer])
  assert.deepEqual(marked,[first,first,teacher,{...answer,possibleRepeat:true}])
  assert.deepEqual(markRepeats(marked.slice(-1)),marked.slice(-1))
})

test('T6 跟读嵌在讲解里的示范不能记成独立，后来换题的追问可以',()=>{
  const lesson=ordinary()
  lesson.messages=lesson.messages.map((m,index)=>({...m,index}))
  const messages=evidenceMessages(lesson)
  assert.equal(messages[4].possibleRepeat,true)
  assert(!messages[6].possibleRepeat)
  function note(messageIndex,support) {
    const evidence=messages[messageIndex].text
    return readProposals(JSON.stringify({proposals:[{
      kind:'observation',text:'追问了对方提到的细节',messageIndex,evidence,support,next:'',replaceId:null
    }]}),lesson)[0].item
  }
  assert.throws(()=>note(4,'independent'),{status:502})
  assert.equal(note(4,'imitated').support,'imitated')
  assert.equal(note(6,'independent').evidence,other)
})

function voice(teacher,answer) {
  return evidenceMessages({messages:[
    {role:'assistant',voice:true,text:teacher},
    {role:'user',voice:true,text:answer}
  ]})[1]
}

test('T6 语音转写中的大小写、引号和中英文标点不改变已听过的整句',()=>{
  for (const teacher of [
    '这个问法也行：'+example+' 你试试。',
    '你可以这样问，How did you get into tango，你试试。',
    '先听一下。Ｈｏｗ did you get into tango？你来吧。',
    '可以这样问，'+example+'你来吧。',
    'Listen carefully. how did you get into tango? Your turn.',
    '先试试「'+example+'」这个问法。',
    '也可以用 ‘'+example+'’ 这个问法。',
    '先试试“'+example+'”这个问法。'
  ]) {
    const answer=voice(teacher,'HOW did you get into Tango。')
    assert.equal(answer.possibleRepeat,true,teacher)
    assert.equal(answer.voice,true)
  }
})

test('T6 冒号后的完整示范可以很短，问句开头仍不能据此算作整句',()=>{
  assert(voice('你可以这样问：What happened?','What happened?').possibleRepeat)
  assert(voice('你可以这样问：どうして？','どうして？').possibleRepeat)
  assert(!voice('你可以这样问：How did…','How did').possibleRepeat)
})

test('T6 句首、片段、短答或改写都不能凭相同词语判为照读',()=>{
  for (const [teacher,answer] of [
    ['先试试。How did you get into…',example],
    ['先试试。How did you get into…','How did you get into'],
    ['Listen. I wonder how did you get into tango?',example],
    ['Listen. If you like tango, how did you get into tango?',example],
    ['Listen. How did you get into tango as a child?',example],
    ['可以这样问。'+example,'How did you get into salsa?'],
    ['Nice! Thanks. Tell me more.', 'Thanks'],
    ['Nice! Thanks. Tell me more.', 'Nice']
  ]) assert(!voice(teacher,answer).possibleRepeat,answer)
})

test('T10 换场后给过的整句仍不能算独立，改写和未展示的提示由观察者判断',async()=>{
  const task={place:'活动室',partner:'新邻居',skill:'追问细节',opening:'I just tried tango.',hint:'试试：'+example}
  async function assess(messages,answer,shownHint=false) {
    return transfer({
      body:{language:'英语',phase:'assess',task,messages,answer,shownHint,support:'none',elapsedMs:1000},
      model:'mock',respond:async()=>({text:JSON.stringify({status:'independent',feedback:'独立追问了细节。'})})
    })
  }
  const history=ordinary('echo').messages
  assert.notEqual((await assess(history,example)).status,'independent')
  const remembered=[{role:'user',text:example,possibleRepeat:true}]
  assert.notEqual((await assess(remembered,example)).status,'independent')
  assert.equal((await assess(remembered,'How did you get into sailing?')).status,'independent')
  const parts=['可以这样问。How did you',' get into tango?'].map(text=>({role:'assistant',text,voice:true}))
  assert.notEqual((await assess(parts,example)).status,'independent')
  assert.notEqual((await assess([],example,true)).status,'independent')
  assert.equal((await assess([],example)).status,'independent')
  assert.equal((await assess(history,'How did you get into salsa?')).status,'independent')
})

test('T6 同一段 Live 因停顿分字幕时，保留分段和原话，不把整句跟读算成独立表现',()=>{
  const language='英语'
  for (const [prompt,answer] of [
    [['可以这样问。How did you',' get into tango?'],[example]],
    [['可以这样问。'+example],['How did you',' get into tango?']],
    [['可以这样问。How did',' you get into tango?'],['How did you get',' into tango?']]
  ]) {
    const thread=new Thread()
    thread.beginAudio(language)
    let time=0
    for (const [role,parts] of [['assistant',prompt],['user',answer]]) for(const delta of parts) {
      thread.fragment({role,delta,start_ms:time,end_ms:time+300})
      time+=3000
    }
    for (const reflection of [false,true]) {
      const messages=thread.context({language,intent:'learn',reflection,identify:true})
      assert.deepEqual(messages.map(m=>m.text),[...prompt,...answer])
      assert(messages.slice(-answer.length).every(m=>m.possibleRepeat))
    }
  }
  const pieces=['可以这样问。How did you',' get into tango?'].map(text=>({role:'assistant',text,voice:true}))
  const end={role:'user',text:example,voice:true}
  for (const change of [{gapBefore:true},{voice:false}])
    assert(!markRepeats([pieces[0],{...pieces[1],...change},end]).at(-1).possibleRepeat)
  assert(!markRepeats([pieces[0],{...end,text:'hold on'},pieces[1],end]).at(-1).possibleRepeat)
})
