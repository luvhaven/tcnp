const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const hook = read('hooks/useChatConversation.ts')
const composer = read('components/chat/ChatSystem.tsx')
const bubble = read('components/chat/MessageBubble.tsx')

test('a sent message is on screen before the server answers', () => {
  const send = hook.slice(hook.indexOf('const sendMessage = useCallback'), hook.indexOf('const editMessage = useCallback'))
  const shown = send.indexOf('[...previous, shown].sort(compareChatMessages)')
  const request = send.indexOf('await insertMessage(payload)')
  assert.ok(shown > 0 && request > shown, 'the bubble is added before the request is awaited')
  assert.match(send, /read_by: \[\], pending: true,/)
  // Placed last whatever the phone's clock says; the saved row brings the server's time.
  assert.match(send, /new Date\(Math\.max\(Date\.now\(\), latest \+ 1\)\)\.toISOString\(\)/)
  // Still one request per message, with the same id for a retry.
  assert.equal((hook.match(/from\('chat_messages'\)\.insert\(/g) || []).length, 1)
  assert.match(send, /id: draft\.id, sender_id: me\.id/)
})

test('a message that could not be sent leaves the screen and goes to Retry', () => {
  const send = hook.slice(hook.indexOf('const sendMessage = useCallback'), hook.indexOf('const editMessage = useCallback'))
  // Lost connection, a refusal, and an unconfirmed duplicate all take the bubble away before failing.
  assert.match(send, /try \{ sent = await insertMessage\(payload\) \} catch \(failure\) \{ dropShown\(\); throw failure \}/)
  assert.match(send, /if \(sendError\.code !== '23505' && .*\) \{ dropShown\(\); throw sendError \}/)
  assert.match(send, /if \(existingError \|\| !existing\) \{ dropShown\(\); throw sendError \}/)
  // Only the unsaved bubble is removed, never a saved message with the same id.
  assert.match(send, /message\.id === shown\.id && message\.pending\) \? previous\.filter\(message => message\.id !== shown\.id\) : previous/)
  // The composer's Retry / Discard panel is unchanged.
  assert.match(composer, /toast\.error\('Message not sent\. Your message is saved here to retry\.'\)/)
})

test('a message still on its way is not checked, acted on, or shown as sent', () => {
  // The once-a-minute consistency check would otherwise remove it as "unreadable".
  assert.match(hook, /const ids = messagesRef\.current\.filter\(message => !message\.pending\)\.map\(message => message\.id\)/)
  assert.match(bubble, /msg\.pending\n\s+\? <Clock aria-label="Sending" className="h-3\.5 w-3\.5" \/>/)
  // No reply, edit, delete or reaction until the server has it.
  assert.match(bubble, /const canAct = !msg\.pending && \(!msg\.deleted_at \|\| isPlatformAdministrator\(currentUserRole\)\)/)
  assert.match(bubble, /\{canAct && \(/)
  assert.match(bubble, /onOpen: canAct && openActions/)
})

test('Enter or Send while a message is going sends the next one as soon as it has gone', () => {
  assert.match(composer, /if \(sendingRef\.current && \(draft\.trim\(\) \|\| photo \|\| uploads\.ready\.length\) && !uploads\.busy && !editingMessage && !failedMessageRef\.current\) \{ sendNextRef\.current = true; setQueued\(true\); return \}/)
  assert.match(composer, /if \(sending \|\| !sendNextRef\.current\) return\n\s+sendNextRef\.current = false\n\s+void send\(\)/)
  // A failure keeps what was typed next in the box instead of sending it out of order.
  const failure = composer.slice(composer.indexOf('failedMessageRef.current = outgoing'), composer.indexOf("toast.error('Message not sent."))
  assert.match(failure, /sendNextRef\.current = false/)
})

test('nothing extra is asked of the server', () => {
  // No new timers, listeners or reads were added for this.
  assert.equal((hook.match(/window\.setInterval\(/g) || []).length, 2)
  assert.equal((hook.match(/\.channel\(/g) || []).length, 1)
})
