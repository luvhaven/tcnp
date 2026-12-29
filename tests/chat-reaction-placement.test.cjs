const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

test('reactions hang from their own bubble, outside the row that holds the avatar', () => {
  const bubble = fs.readFileSync('components/chat/MessageBubble.tsx', 'utf8').replace(/\r\n/g, '\n')
  const row = bubble.indexOf("<div className={cn('flex w-full items-start gap-2', isOwn ? 'flex-row-reverse' : 'justify-start')}>")
  const avatar = bubble.indexOf('<ChatPersonAvatar name={displayName} photo={photoUrl} initialsClassName="bg-card" />')
  const reactions = bubble.indexOf('<div data-chat-reactions')
  assert.ok(row > 0 && avatar > row && reactions > avatar)
  // The avatar row closes before the reactions start, so a reaction never
  // pulls the avatar down beside it.
  const between = bubble.slice(avatar, reactions).replace(/<div[^>]*\/>/g, '')
  const opened = (between.match(/<div[\s>]/g) || []).length
  const closed = (between.match(/<\/div>/g) || []).length
  assert.equal(closed - opened, 1)
  const line = bubble.slice(reactions, bubble.indexOf('\n', reactions))
  assert.match(line, /-mt-1\.5/)
  // 52 px in: the photo (36), the gap (8) and 8 more, as on the other side.
  assert.match(line, /isOwn \? 'justify-end pr-2' : 'justify-start pl-\[3\.25rem\]'/)
  // Chips are opaque, so they read on top of the bubble they overlap.
  assert.match(bubble.slice(reactions), /rounded-full border bg-card px-2 text-caption /)
})

test('every private message says so, not only the first of a run', () => {
  const bubble = fs.readFileSync('components/chat/MessageBubble.tsx', 'utf8').replace(/\r\n/g, '\n')
  assert.match(bubble, /\{!isOwn && \(isFirst \|\| msg\.is_private\) && \(/)
  assert.match(bubble, /\{msg\.is_private && <span title="Visible to mentioned members, executives and admins"[^\n]*Restricted<\/span>\}/)
  assert.match(bubble, /\{isOwn && msg\.is_private && \(/)
})
