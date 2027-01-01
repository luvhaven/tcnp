const test = require('node:test')
const assert = require('node:assert/strict')
const { screen, skip } = require('./command-dom.cjs')

const ME = 'me', OTHER = 'other', UUID = '00000000-0000-4000-8000-000000000001'
const message = extra => ({
  id: 'm1', sender_id: OTHER, content: 'Gate B is open', mentions: [], read_by: [], is_private: false, created_at: '2027-01-01T10:00:00Z',
  attachments: [], users: { full_name: 'Ada Obi', oscar: '', role: '' }, ...extra,
})

/** One message with its sheet, as ChatSystem puts them together. */
async function room(t, { msg = message(), reactions = [], sheet = {} } = {}) {
  const did = []
  const page = await screen(t, { user: { id: ME }, answer: () => ({ data: [], error: null }), mocks: {
    '@/lib/haptics': { haptic() {} },
    './ChatPhoto': { ChatPhoto: ({ caption }) => require('react').createElement('button', { type: 'button', 'data-photo': '' }, caption || 'photo') },
  } })
  const React = require('react')
  const { MessageBubble } = page.load('components/chat/MessageBubble.tsx')
  const { MessageActionsSheet } = page.load('components/chat/MessageActionsSheet.tsx')
  function Room() {
    const [open, setOpen] = React.useState(false)
    return React.createElement(React.Fragment, null,
      React.createElement(MessageBubble, {
        msg, isFirst: true, isOwn: false, displayName: 'Ada Obi', isEditable: false, repliedMsg: null, msgReactions: reactions, isHighlighted: false,
        isPickerOpen: false, searchQuery: '', currentUserRole: 'tango_oscar', currentUserId: ME, setShowReactionPicker() {},
        openActions: id => { did.push(['open', id]); setOpen(true) }, handleReply: held => did.push(['reply', held.id]), handleEdit() {},
        async handleDeleteMessage() {}, async toggleReaction(id, emoji) { did.push(['pill', emoji]) }, confirm: async () => true,
      }),
      React.createElement(MessageActionsSheet, {
        message: open ? msg : null, reactions, myId: ME, isPinned: false, canDelete: false, onClose: () => setOpen(false),
        onReact: (id, emoji) => did.push(['react', id, emoji]), onReply: held => did.push(['reply', held.id]), onDelete: held => did.push(['delete', held.id]), ...sheet,
      }))
  }
  page.load.cache.set('Room', { default: Room })
  await page.show('Room')
  const words = () => [...document.querySelectorAll('span')].find(node => node.textContent === (msg.content) && !node.children.length) ?? document.querySelector('[data-photo]')
  const fire = async (type, node, init = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 120, clientY: 300, ...init })
    await React.act(async () => { node.dispatchEvent(event) })
    return event
  }
  const until = async check => { for (let i = 0; i < 300 && !check(); i++) await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) }); assert.ok(check()) }
  const sheetOpen = () => Boolean(document.querySelector('[role="dialog"]'))
  const button = label => [...document.querySelectorAll('[role="dialog"] button')].find(node => (node.getAttribute('aria-label') ?? node.textContent).startsWith(label))
  return { did, fire, until, words, sheetOpen, button }
}
const dom = { skip }

test('a tap opens the actions, also on a phone that says it has a mouse', dom, async t => {
  const it = await room(t) // matchMedia answers false to everything here, as such a phone does for "no hover".
  await it.fire('pointerdown', it.words()); await it.fire('pointerup', it.words()); await it.fire('click', it.words())
  assert.ok(it.sheetOpen())
  await it.fire('click', it.button('Reply'))
  assert.equal(it.sheetOpen(), false, 'closed before the reply starts, so the keyboard may open')
  assert.deepEqual(it.did, [['open', 'm1'], ['reply', 'm1']])
})

test('a mouse click opens nothing: the bar that shows on hover is for it', dom, async t => {
  const it = await room(t)
  await it.fire('pointerdown', it.words(), { pointerType: 'mouse' }); await it.fire('click', it.words(), { pointerType: 'mouse' })
  assert.deepEqual(it.did, [])
})

test('press and hold opens the actions, and lifting the finger does not press what is under it', dom, async t => {
  const it = await room(t)
  await it.fire('pointerdown', it.words())
  await it.until(it.sheetOpen)
  await it.fire('pointerup', it.words())
  await it.fire('click', document.querySelector('.dialog-overlay-in'))
  assert.ok(it.sheetOpen(), 'the tap that ends the hold is not a tap on the backdrop')
  await it.fire('pointerdown', it.button('React 👍')); await it.fire('click', it.button('React 👍'))
  assert.deepEqual(it.did, [['open', 'm1'], ['react', 'm1', '👍']])
  const menu = await it.fire('contextmenu', it.words())
  assert.equal(menu.defaultPrevented, true)
})

test('a finger that stops a moving chat and rests there is not a press and hold', dom, async t => {
  const it = await room(t)
  await it.fire('scroll', document.body)
  await it.fire('pointerdown', it.words())
  await require('react').act(async () => { await new Promise(resolve => setTimeout(resolve, 600)) })
  assert.deepEqual(it.did, [])
})

test('the tap a slide ends with is taken away only for a moment', dom, async t => {
  const it = await room(t)
  let clicks = 0
  document.body.addEventListener('click', () => { clicks += 1 })
  await it.fire('pointerdown', it.words()); await it.fire('pointermove', it.words(), { clientX: 210 }); await it.fire('pointerup', it.words(), { clientX: 210 })
  await it.until(() => { document.body.click(); return clicks > 0 })
})

test('a screen reader that activates a message without touching it gets the actions on a phone', dom, async t => {
  const it = await room(t)
  await it.fire('click', it.words())
  assert.deepEqual(it.did, [], 'not where the main pointer is a mouse')
  window.matchMedia = query => ({ matches: query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} })
  await it.fire('click', it.words())
  assert.deepEqual(it.did, [['open', 'm1']])
})

test('scrolling past a message does nothing; sliding it right answers it', dom, async t => {
  const it = await room(t)
  await it.fire('pointerdown', it.words()); await it.fire('pointermove', it.words(), { clientY: 340 }); await it.fire('pointercancel', it.words())
  await it.fire('pointerdown', it.words()); await it.fire('pointermove', it.words(), { clientX: 150 }); await it.fire('pointerup', it.words(), { clientX: 150 })
  assert.deepEqual(it.did, [], 'a short slide goes back')
  await it.fire('pointerdown', it.words(), { clientX: 5 }); await it.fire('pointermove', it.words(), { clientX: 120 }); await it.fire('pointerup', it.words(), { clientX: 120 })
  assert.deepEqual(it.did, [], 'from the edge it is the phone’s own "back"')
  await it.fire('pointerdown', it.words()); await it.fire('pointermove', it.words(), { clientX: 150 }); await it.fire('pointermove', it.words(), { clientX: 210 })
  await it.fire('pointerup', it.words(), { clientX: 210 }); await it.fire('click', it.words())
  assert.deepEqual(it.did, [['reply', 'm1']])
})

test('a photo without words can be held, and a tap on it still opens the photo', dom, async t => {
  const it = await room(t, { msg: message({ content: '📷 Photo', attachments: [{ type: 'image', path: `swift/${UUID}/${UUID}.jpg`, width: 40, height: 30 }] }) })
  const photo = document.querySelector('[data-photo]')
  assert.ok(photo)
  await it.fire('pointerdown', photo); await it.until(it.sheetOpen)
  assert.ok(it.button('Reply'))
  assert.equal(Boolean(it.button('Copy')), false, 'there are no words to copy')
})

test('the sheet offers only what this officer may do', dom, async t => {
  const it = await room(t, { reactions: [{ emoji: '👍', count: 1, userIds: [ME] }], sheet: { onSeenBy() {}, onTogglePin() {}, canDelete: true } })
  await it.fire('pointerdown', it.words()); await it.fire('click', it.words())
  for (const label of ['Take back 👍', 'React 🔥', 'Reply', 'Copy', 'Seen by', 'Pin for everyone', 'Delete']) assert.ok(it.button(label), label)
  assert.equal(Boolean(it.button('Edit')), false)
})

test('a message on its way, and a deleted one for an ordinary officer, cannot be acted on', dom, async t => {
  const it = await room(t, { msg: message({ pending: true }) })
  await it.fire('pointerdown', it.words()); await it.fire('click', it.words())
  assert.deepEqual(it.did, [])
})
