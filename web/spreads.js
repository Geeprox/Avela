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
