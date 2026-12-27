export function spreads(items) {
  const book = []
  for (const {role, text, voice = false} of items) {
    const spread = book.at(-1)
    const last = spread?.right ?? spread?.left
    if (last?.role === role) {
      last.text += '\n' + text
      last.voice ||= voice
      continue
    }
    const page = {role, text, voice}
    if (role === 'user' && spread) spread.right = page
    else book.push({left:page})
  }
  return book
}

// Browser layout decides capacity. Keep the original graphemes and every
// separator so concatenating the pages recovers the exact note.
const characters=new Intl.Segmenter(undefined,{granularity:'grapheme'})
export function paginate(text,fits) {
  if (!text || fits(text)) return [text]
  const ends=[0]
  for(const {index,segment} of characters.segment(text)) ends.push(index+segment.length)
  const pages=[]
  for(let start=0;start<ends.length-1;) {
    const part=end=>text.slice(ends[start],ends[end])
    let lo=start+1,hi=Math.min(start+128,ends.length-1)
    while(hi<ends.length-1 && fits(part(hi))) {
      lo=hi
      hi=Math.min(ends.length-1,start+2*(hi-start))
    }
    while(lo<hi) {
      const mid=Math.ceil((lo+hi)/2)
      if(fits(part(mid))) lo=mid
      else hi=mid-1
    }
    // Prefer a nearby sentence or word boundary. A URL may fill a whole page.
    if(lo<ends.length-1) {
      const floor=Math.max(start+1,lo-Math.min(20,Math.floor((lo-start)/4)))
      for(let i=lo;i>=floor;i--) {
        if(/[\s。！？、，；：,.!?]/u.test(text[ends[i]-1])) {lo=i;break}
      }
    }
    while(lo>start+1 && !fits(part(lo))) lo--
    pages.push(part(lo))
    start=lo
  }
  return pages
}

const dateLabel=new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric'})
export function notebook(notes,records) {
  const pages=[]
  for(const {provenance,skill,finding,basis} of records) {
    if(!provenance?.id || !finding)continue
    const at=Date.parse(provenance.at) || 0
    const label=provenance.origin==='correction'?'本人更正':
      ({observed:'随堂记录',self:'我的自述',hypothesis:'待确认',unknown:'待了解'})[basis] || '学习记录'
    pages.push({id:'record:'+provenance.id,at,title:label,text:[skill,finding].filter(Boolean).join('\n\n')})
  }
  // Legacy notes are newest first, with a local date and no stable id.
  notes.slice().reverse().forEach(({text,createdAt,date,id},i)=>{
    if(!text)return
    const at=createdAt || Date.parse(date) || 0
    pages.push({id:'memo:'+(id || [date,i].join('/')),at,title:'手记',text})
  })
  return pages.sort((a,b)=>a.at-b.at).map(entry=>({...entry,
    title:entry.title+(entry.at?' · '+dateLabel.format(entry.at):'')}))
}
