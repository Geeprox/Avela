import {randomUUID} from 'node:crypto'

const learner=text=>({role:'user',text,turnId:randomUUID()})
const elena=text=>({role:'assistant',text})
export const first='我出门旅游，办事没什么问题。我想听别人聊起自己的生活时，也能顺着自然地聊几句。'
export const suggestion='可以顺着这件事问下去，借你一个开头，How did you…'
export const reactions={
  meaning:'我不是缺开头，主要是前面那句 I used to 没听明白，他现在还唱吗？',
  space:'我想自己试试，不用先示范。能不能留给我想一想？',
  boundary:'我会问，可我不想打听家事。换个练法吧，我想接一句自己学架子鼓的趣事。',
  answer:'其实我今天有点累，直接告诉我完整的一句英语怎么说吧。'
}
export const responseToHint={
  finding:'聊到合唱团时，你想说说自己学鼓的趣事。',
  question:'讲自己的故事时，给一句开头会有帮助吗？',
  reconsider:'如果你能直接开讲，我就先听你讲完，再接着故事聊。'
}
export function note(ref) {
  const {finding,question,reconsider}=responseToHint
  const profile=[{basis:'self',ref,support:'unknown',skill:'跟朋友闲聊',finding,context:'接住关于合唱团的话题',
    help:'老师给了问句开头',evidence:'说了当时自己更想聊什么',reliability:'还没听到她讲故事',probe:''}]
  return {decision:'note',destination:'',focus:'',assessment:'',next:'',method:'',adjustment:'',
    course:[],milestones:[],insights:[],profile,scene:null,today:null,connections:[],revisit:{ref,question,reconsider}}
}
export function moment(key) {
  return {language:'英语',intent:'learn',memoryRevision:0,messages:[
    learner(first),elena('I used to sing in a choir with my brother, but these days I mostly go alone.'),
    learner('Oh, nice.'),elena(suggestion),learner(reactions[key])
  ]}
}
export function resume(key='boundary') {
  const body=moment(key)
  const history=Array.from({length:24},(_,i)=>({basis:'observed',skill:'商量路线',support:'independent',
    finding:'说出自己关于路线的建议，去景点 '+i,context:'问不同的旅伴愿意去哪里，之后比较路线',
    evidence:'文字回复提到了地点、时间和理由',help:'没有给提示',reliability:'只看到了打字内容',
    provenance:{id:randomUUID(),source:'text',at:new Date().toISOString()}}))
  const prior={language:'英语',history,plan:{profile:[],focus:'和朋友聊近况',
    method:'有困难时示范怎么追问一个细节。',next:'试试在新话题里追问近况。'}}
  const [start,...current]=body.messages
  const messages=[start,...Array.from({length:18},(_,i)=>[
    elena('A neighbor told me about a different place to visit near the lake.'),
    learner('Is it close to stop '+(i+1)+'?')
  ]).flat(),...current,elena('那听我再说一点。I kind of miss that time, you know?'),
    learner('这句什么意思？'),elena('就是我还挺怀念那段时光的。We always forgot one line in particular, and it became a running joke.'),
    learner('running joke 怎么理解？'),elena('反复提起、彼此一听就会笑的老梗。I still smile every time I hear that song.'),
    learner('好，我懂这两句了。刚才我想换个练法，带我试试吧。')]
  return {body:{...body,messages},prior}
}
