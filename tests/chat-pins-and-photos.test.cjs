const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = path => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const plain = value => JSON.parse(JSON.stringify(value))
function load(path, imports = {}, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { module: mod, exports: mod.exports, require: name => name in imports ? imports[name] : require(name), ...globals })
  return mod.exports
}
const documents = load('lib/chat-documents.ts')
const lib = load('lib/chat-pins.ts', { '@/lib/chat-documents': documents })
const utils = { cn: (...values) => values.filter(Boolean).join(' ') }
const nodes = element => !element || typeof element !== 'object' ? [] : Array.isArray(element) ? element.flatMap(nodes) : [element, ...nodes(element.props?.children)]
const text = element => element == null || typeof element === 'boolean' ? '' : typeof element !== 'object' ? String(element) : Array.isArray(element) ? element.map(text).join('') : text(element.props?.children)
function draw(path, name, props, imports) {
  const slots = []
  let cursor = 0
  const react = { useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value }] } }
  const Component = load(path, { react, '@/lib/utils': utils, ...imports })[name]
  return () => { cursor = 0; return nodes(Component(props)) }
}
const pin = (id, extra = {}) => ({ message_id: id, sender_id: 'ada', content: `Message ${id}`, attachments: [], created_at: '', pinned_by: null, pinned_at: '', ...extra })

test('pinning puts a message first and keeps three; unpinning takes it out', () => {
  const three = [pin('c'), pin('b'), pin('a')]
  const ids = pins => plain(pins).map(item => item.message_id)
  assert.deepEqual(ids(lib.changePins(three, pin('d'), true)), ['d', 'c', 'b'])
  assert.deepEqual(ids(lib.changePins(three, pin('a'), true)), ['a', 'c', 'b'])
  assert.deepEqual(ids(lib.changePins(three, pin('b'), false)), ['c', 'a'])
  assert.equal(lib.pinPreview(pin('a', { content: 'Meet\n\n at  the gate ' })), 'Meet at the gate')
  const id = '00000000-0000-4000-8000-000000000001'
  assert.equal(lib.pinPreview(pin('a', { content: documents.CHAT_DOCUMENT_PLACEHOLDER, attachments: [{ type: 'document', id, name: 'Plan.pdf', mime: 'application/pdf', size: 5 }] })), '📄 Plan.pdf')
})

test('the bar shows the newest pin, a tap opens it and moves on to the next, and only some may unpin', () => {
  const opened = [], unpinned = []
  const props = { pins: [pin('b'), pin('a')], names: new Map([['ada', 'Ada Obi']]), findingId: null, onOpen: id => opened.push(id), onUnpin: item => unpinned.push(item.message_id) }
  const bar = draw('components/chat/ChatPinnedBar.tsx', 'ChatPinnedBar', props, { '@/lib/chat-pins': lib })
  const button = () => bar().filter(node => node.type === 'button')
  assert.match(text(button()[0]), /Pinned 1 of 2Ada ObiMessage b/)
  button()[0].props.onClick()
  assert.match(text(button()[0]), /Pinned 2 of 2.*Message a/)
  button()[0].props.onClick()
  assert.match(text(button()[0]), /1 of 2/)
  assert.deepEqual(opened, ['b', 'a'])
  button()[1].props.onClick()
  assert.deepEqual(unpinned, ['b'])
  // Looked for further back: the bar waits on that pin, and a second tap asks nothing.
  button()[0].props.onClick()
  props.findingId = 'b'
  assert.match(text(button()[0]), /1 of 2.*Message b/)
  assert.equal(button()[0].props['aria-busy'], true)
  button()[0].props.onClick()
  assert.deepEqual(opened, ['b', 'a', 'b'])
  props.findingId = null
  assert.match(text(button()[0]), /2 of 2.*Message a/)
  button()[0].props.onClick()
  props.pins = [pin('c'), pin('b'), pin('a')]
  assert.match(text(button()[0]), /Pinned 1 of 3.*Message c/, 'a new pin is shown at once')
  props.onUnpin = undefined
  assert.equal(button().length, 1)
  props.pins = [pin('a')]
  assert.doesNotMatch(text(button()[0]), / of /)
  props.pins = []
  assert.equal(bar().length, 0)
})

test('a photo is drawn over the initials, and the initials stay without one or when it fails', () => {
  const props = { name: 'Daniel Oriazowan', photo: 'https://x/me-t.webp' }
  const avatar = draw('components/chat/ChatPersonAvatar.tsx', 'ChatPersonAvatar', props, { '@/components/ui/avatar': { Avatar: 'Avatar', AvatarFallback: 'AvatarFallback', AvatarImage: 'AvatarImage' } })
  const image = () => avatar().find(node => node.type === 'AvatarImage')
  assert.equal(text(avatar()[0]), 'DO')
  assert.equal(image().props.src, props.photo)
  image().props.onError()
  assert.equal(image(), undefined)
  assert.equal(text(avatar()[0]), 'DO')
  props.photo = 'https://x/new-t.webp'
  assert.equal(image().props.src, props.photo, 'a new photo gets its own chance')
  props.photo = null
  assert.equal(image(), undefined)
  // The photos come with the members already loaded: no read of their own.
  assert.match(read('components/chat/ChatSystem.tsx'), /chat\.members\.map\(member => \[member\.id, member\.photo_url\]\)/)
})

test('people stand clearly apart, one person’s messages stay together, and the name is inside the bubble', () => {
  const bubble = read('components/chat/MessageBubble.tsx')
  assert.match(bubble, /isFirst \? 'mt-4' : 'mt-1'/)
  assert.ok(bubble.indexOf('{isFirst && <span>{displayName}</span>}') < bubble.indexOf('<div className="group/msg'))
  assert.match(bubble, /\{togglePin && <button/)
  assert.match(read('components/chat/ChatSystem.tsx'), /const mayPinThis = \(message: Message\) => mayPin && !message\.is_private && !message\.deleted_at\n[\s\S]+togglePin=\{mayPinThis\(message\) \? togglePin : undefined\}/)
})

function pinsHook(answer) {
  let line
  const calls = [], cache = new Map(), invalidated = []
  let query
  const queryClient = {
    async cancelQueries() {}, async invalidateQueries({ queryKey }) { invalidated.push(queryKey.join('|')) },
    getQueryData: key => cache.get(key.join('|')),
    setQueryData(key, update) { cache.set(key.join('|'), typeof update === 'function' ? update(cache.get(key.join('|'))) : update) },
  }
  const { useChatPins } = load('hooks/useChatPins.ts', {
    react: { useCallback: fn => fn, useMemo: fn => fn(), useRef: value => line ??= { current: value } },
    '@tanstack/react-query': { useQueryClient: () => queryClient, useQuery: input => { query = input; return { data: cache.get(input.queryKey.join('|')) } } },
    '@/lib/supabase/client': { createClient: () => ({ rpc: async (name, args) => { calls.push({ name, args: plain(args) }); return answer(name) } }) },
    '@/lib/chat-conversation': { conversationKey: scope => `team:${scope.team}` }, '@/lib/chat-pins': lib,
  })
  const use = (allowed = true) => useChatPins({ team: 'swift' }, 'me', allowed)
  return { use, calls, cache, invalidated, async read() { const data = await query.queryFn(); cache.set(query.queryKey.join('|'), data); return data }, query: () => query }
}

test('pins are read once for a room the officer may open, and never on a timer', async () => {
  const app = pinsHook(() => ({ data: [pin('a')], error: null }))
  app.use(false)
  assert.equal(app.query().enabled, false)
  app.use()
  assert.equal(app.query().enabled, true)
  assert.equal(app.query().refetchInterval, undefined)
  // A closed room hears no news: reopening it reads again, except where there are no pins to have.
  const reopen = data => app.query().refetchOnMount({ state: { data } })
  assert.equal(reopen([pin('a')]), 'always')
  assert.equal(reopen(null), true)
  await app.read()
  assert.deepEqual(app.calls, [{ name: 'get_chat_room_pins', args: { target_program_id: null, target_papa_id: null, target_team: 'swift' } }])
  assert.equal(app.use().ready, true)
  assert.equal(app.use().pins.length, 1)
  assert.equal(app.use(false).pins.length, 0, 'nothing is kept on screen once access is lost')
})

test('a database without pins offers none and is not an error', async () => {
  const app = pinsHook(() => ({ data: null, error: { code: 'PGRST202' } }))
  app.use()
  assert.equal(await app.read(), null)
  assert.deepEqual([app.use().ready, app.use().pins.length], [false, 0])
  const down = pinsHook(() => ({ data: null, error: { code: '57014' } }))
  down.use()
  await assert.rejects(down.read())
})

test('a pin shows at once, and is taken back when it is refused', async () => {
  let shown
  const app = pinsHook(name => {
    if (name !== 'set_chat_message_pinned') return { data: [], error: null }
    shown = app.use().pins.length
    return { error: { code: '42501' } }
  })
  app.use()
  await app.read()
  await assert.rejects(app.use().setPinned(pin('a'), true))
  assert.equal(shown, 1)
  assert.deepEqual(app.calls.at(-1), { name: 'set_chat_message_pinned', args: { target_message_id: 'a', pinned: true } })
  assert.equal(app.use().pins.length, 0)
  assert.deepEqual(app.invalidated, ['chat-pins|me|team:swift'])
})

test('two pins at once are saved one after the other, and one that fails leaves the other alone', async () => {
  const saved = []
  const app = pinsHook((name, args) => {
    if (name !== 'set_chat_message_pinned') return { data: [], error: null }
    if (saved.length === 0) { saved.push('failed'); return { error: { code: '08006' } } }
    saved.push('ok'); return { error: null }
  })
  app.use()
  await app.read()
  const first = app.use().setPinned(pin('a'), true), second = app.use().setPinned(pin('b'), true)
  await assert.rejects(first)
  await second
  assert.deepEqual(plain(app.use().pins).map(item => item.message_id), ['b'])
})
