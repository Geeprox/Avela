// Built-ins in Live session.audio.output.voice. Only the voices described in the
// conversation guide have documented language, regional and presentation labels.
export const defaultVoice='bailin'
const groups=[
  ['普通话', [['Bailin','女声'],['Tanyang','男声']]],
  ['英语', [
    ['Gleam','女声','北美'],['Meridian','男声','北美'],
    ['Halo','女声','英国'],['Vesper','男声','英国'],
    ['Pearl','女声','澳大利亚'],['Quartz','女声','澳大利亚'],['Ripple','男声','澳大利亚'],
    ['Willow','女声','爱尔兰'],['Stone','男声','爱尔兰'],['Aabha','女声','印度'],
    ['Beacon','男声','菲律宾'],['Delta','女声','美国南部'],['Cinder','男声','美国南部']
  ]],
  ['经典', [['Marin'],['Cedar'],['Alloy'],['Ash'],['Ballad'],['Coral'],['Echo'],['Sage'],['Shimmer'],['Verse']]],
  ['日语', [['Harema','女声'],['Shida','男声']]],
  ['韩语', [['Noeul','女声'],['Sandeul','男声']]],
  ['法语', [['Brise','女声'],['Sillage','男声']]],
  ['西班牙语', [
    ['Calandria','女声','阿根廷'],['Compás','男声','阿根廷'],['Hornero','男声','阿根廷'],
    ['Luciérnaga','女声','墨西哥'],['Destello','男声','墨西哥'],
    ['Senda','女声','西班牙'],['Lino','男声','西班牙']
  ]],
  ['德语', [['Nuri','女声'],['Juni','女声'],['Flitz','男声']]],
  ['葡萄牙语', [['Bossa','女声','巴西'],['Tempo','男声','巴西']]],
  ['阿拉伯语', [['Yomna','女声','埃及'],['Nader','男声','埃及']]],
  ['印地语', [['Nira','女声']]],
  ['土耳其语', [['Yaz','女声'],['Orkun','男声']]]
]

export const normalizeVoice=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
export const liveVoices=groups.flatMap(([group,voices])=>voices.map(([name,tone,region])=>({
  id:normalizeVoice(name),name,group,detail:[region,tone].filter(Boolean).join(' · ')
})))
const byId=new Map(liveVoices.map(item=>[item.id,item]))
export const isVoice=id=>byId.has(id)
export const voiceName=id=>byId.get(id)?.name
