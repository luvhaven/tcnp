const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const team = { id: 'team:wisdom', kind: 'team', team: 'wisdom', programId: null, papaId: null, label: 'Team Wisdom' }
const oscar = { id: 'team:oscar:alpha', kind: 'oscar', team: 'oscar:alpha', programId: null, papaId: null, label: 'Alpha Oscar' }
const program = { id: 'program:one', kind: 'program', programId: 'one', papaId: null, team: null, label: 'Convention', programName: 'Convention' }
const papa = { id: 'papa:two', kind: 'papa', programId: 'one', papaId: 'two', team: null, label: 'Pastor A', programName: 'Convention' }
const music = { id: 'music:one', kind: 'music', programId: 'one', papaId: null, team: 'music_ministers', label: 'Music Ministers', programName: 'Convention' }
const other = { id: 'program:other', kind: 'program', programId: 'other', papaId: null, team: null, label: 'Retreat', programName: 'Retreat' }
const ROOMS = [team, program, papa, music, other, oscar]
const count = (unread, mentions = 0) => ({ unread, mentions })
const plain = value => JSON.parse(JSON.stringify(value))
const nodes = element => !element || typeof element !== 'object' ? [] : Array.isArray(element) ? element.flatMap(nodes) : [element, ...nodes(element.props?.children)]
const text = element => element == null || typeof element === 'boolean' ? '' : typeof element !== 'object' ? String(element) : Array.isArray(element) ? element.map(text).join('') : text(element.props?.children)

function load(path, imports = {}, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { module: mod, exports: mod.exports, require: name => name in imports ? imports[name] : require(name), ...globals })
  return mod.exports
}
const list = load('lib/chat-room-list.ts')
const unreadLib = load('lib/chat-unread-rooms.ts', { '@/lib/chat-access': {} })
const utils = { cn: (...values) => values.filter(Boolean).join(' ') }

/** Renders a component with working state, as React would, re-running it when state changes while rendering. */
function component(path, name, props, imports, globals) {
  const slots = [], effects = []
  let cursor = 0, again = false
  const react = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { const next = typeof value === 'function' ? value(slots[i]) : value; if (!Object.is(next, slots[i])) { slots[i] = next; again = true } }] },
    useRef: value => ({ current: value }), useMemo: fn => fn(), useEffect: fn => { effects.push(fn) },
  }
  const Component = load(path, { react, '@/lib/chat-room-list': list, '@/lib/chat-unread-rooms': unreadLib, '@/lib/utils': utils, ...imports }, globals)[name]
  return {
    props, effects,
    render() {
      let tree, passes = 0
      do { cursor = 0; again = false; effects.length = 0; tree = Component(props) } while (again && ++passes < 5)
      return nodes(tree)
    },
  }
}

function roomList(props) {
  const chosen = []
  const ui = component('components/chat/ChatRoomList.tsx', 'ChatRoomList', { rooms: ROOMS, openId: null, unread: {}, onSelect: room => chosen.push(room.id), onHelp() {}, ...props }, { './ChatRoomAvatar': { ChatRoomAvatar: 'Avatar' } })
  const rows = () => ui.render().filter(node => node.type === 'li').map(row => nodes(row).find(node => node.type === 'button'))
  return {
    ui, chosen, rows,
    names: () => rows().map(row => text(nodes(row).filter(node => node.type === 'span')[1])),
    filter: label => ui.render().find(node => node.type === 'button' && node.props['aria-pressed'] !== undefined && text(node).startsWith(label)),
    search(value) { ui.render().find(node => node.props?.['aria-label'] === 'Search chats').props.onChange({ target: { value } }) },
  }
}

function frame(props) {
  const selected = []
  const classes = new Set()
  const ui = component('components/chat/ChatWorkspace.tsx', 'ChatWorkspace',
    { rooms: ROOMS, selectedRoomId: program.id, wide: true, showConversation: false, children: 'CONVERSATION', onSelectRoom: room => selected.push(room.id), onRetry() {}, ...props },
    { './ChatRoomList': { ChatRoomList: 'ChatRoomList' }, '@/lib/native-shell': { isNativeShell: () => false }, '@/components/ui/button': { Button: 'Button' }, '@/components/ui/dialog': Object.fromEntries(['Dialog', 'DialogContent', 'DialogDescription', 'DialogHeader', 'DialogTitle'].map(name => [name, name])) },
    { document: { documentElement: { classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name) }, remove: name => classes.delete(name) } } } })
  const tree = ui.render()
  return {
    selected, classes, first: ui.effects[0],
    list: tree.find(node => node.type === 'ChatRoomList'),
    listShown: !nodes(tree[0].props.children[0])[0].props.className.includes('hidden'),
    conversation: tree.some(node => node.props?.children === 'CONVERSATION'),
    alerts: tree.filter(node => typeof node.type === 'function').length,
  }
}

test('the list names every room, keeps a program together, and marks what is unread', () => {
  const ui = roomList({ unread: {} })
  assert.deepEqual(ui.names(), ['Convention', 'Retreat', 'Music Ministers', 'Pastor A', 'Team Wisdom', 'Alpha Oscar'])
  assert.deepEqual(ROOMS.map(list.chatRoomDetail), ['Team chat', 'Program chat', 'Papa · Convention', 'Convention', 'Program chat', 'Oscar chat'])

  const busy = roomList({ unread: { [papa.id]: count(4), [oscar.id]: count(1, 1) } })
  assert.deepEqual(busy.names().slice(0, 4), ['Convention', 'Retreat', 'Alpha Oscar', 'Pastor A'], 'the main programme chats, then a mention, then unread')
  assert.match(text(busy.rows()[2]), /1 unread, you were mentioned/)
  assert.match(text(busy.rows()[3]), /4 unread$/)
  busy.rows()[3].props.onClick()
  assert.deepEqual(busy.chosen, [papa.id])
})

test('news puts a room up: mentions, then unread, then read; reading one moves nothing', () => {
  const news = ui => ui.names().slice(2, 5)
  const ui = roomList({ unread: { [papa.id]: count(4), [team.id]: count(1) } })
  assert.deepEqual(news(ui).slice(0, 2), ['Pastor A', 'Team Wisdom'])
  // Pastor A is opened and read: nothing jumps.
  ui.ui.props.openId = papa.id
  ui.ui.props.unread = { [team.id]: count(1) }
  assert.deepEqual(news(ui).slice(0, 2), ['Pastor A', 'Team Wisdom'])
  assert.equal(ui.rows()[2].props['aria-current'], 'true')
  // A message elsewhere puts what still waits before what was read.
  ui.ui.props.unread = { [team.id]: count(1), [music.id]: count(1) }
  assert.deepEqual(news(ui), ['Music Ministers', 'Team Wisdom', 'Pastor A'])
  // A mention goes before every other unread chat, whichever came last.
  ui.ui.props.unread = { [team.id]: count(2, 1), [music.id]: count(1) }
  assert.deepEqual(news(ui), ['Team Wisdom', 'Music Ministers', 'Pastor A'])
  ui.ui.props.unread = { [team.id]: count(2, 1), [music.id]: count(5) }
  assert.deepEqual(news(ui), ['Team Wisdom', 'Music Ministers', 'Pastor A'])
  // The main programme chats never move.
  ui.ui.props.unread = { [team.id]: count(2, 1), [music.id]: count(5), [other.id]: count(1) }
  assert.deepEqual(ui.names().slice(0, 2), ['Convention', 'Retreat'])
})

test('back at the list on a phone, a chat that was read there makes room for the ones still waiting', () => {
  const ui = roomList({ unread: { [papa.id]: count(4), [team.id]: count(1) } })
  assert.deepEqual(ui.names().slice(2, 4), ['Pastor A', 'Team Wisdom'])
  ui.ui.props.openId = papa.id
  ui.ui.props.unread = { [team.id]: count(1) }
  ui.names()
  ui.ui.props.openId = null
  assert.deepEqual(ui.names().slice(2, 4), ['Team Wisdom', 'Pastor A'])
})

test('filters and search narrow the list; the open room stays under Unread, and a search ignores the filter', () => {
  const ui = roomList({ openId: program.id, unread: { [papa.id]: count(2), [program.id]: count(9) } })
  assert.equal(text(ui.filter('Unread')), 'Unread2', 'the open room is not counted')
  ui.filter('Unread').props.onClick()
  assert.deepEqual([...ui.names()].sort(), ['Convention', 'Pastor A'])
  ui.filter('Teams').props.onClick()
  assert.deepEqual(ui.names(), ['Team Wisdom'])
  ui.search('convention')
  assert.deepEqual([...ui.names()].sort(), ['Convention', 'Music Ministers', 'Pastor A'], 'a program name finds its rooms')
  ui.search('nobody')
  assert.match(ui.ui.render().filter(node => node.props?.role === 'status').map(text).join(), /No chat matches “nobody”/)
  assert.deepEqual(plain(list.chatListFilters([team])), ['all', 'unread'], 'no filter for a single kind of chat')
  assert.deepEqual(plain(list.chatListFilters([team, program])), ['all', 'unread', 'program', 'team'])
})

test('a wide screen shows the list beside the conversation', () => {
  const ui = frame({ wide: true })
  assert.equal(ui.listShown, true)
  assert.equal(ui.conversation, true)
  assert.equal(ui.list.props.openId, program.id)
  ui.list.props.onSelect(program)
  assert.deepEqual(ui.selected, [], 'the open room is not opened again')
  ui.list.props.onSelect(team)
  assert.deepEqual(ui.selected, [team.id])
})

test('a phone shows one at a time, and never mounts a conversation behind the list', () => {
  const onList = frame({ wide: false, showConversation: false })
  assert.equal(onList.listShown, true)
  assert.equal(onList.conversation, false, 'mounting a conversation would mark it read')
  assert.equal(onList.list.props.openId, null)
  onList.first()
  assert.equal(onList.classes.has('chat-conversation-open'), false)
  onList.list.props.onSelect(program)
  assert.deepEqual(onList.selected, [program.id])

  const open = frame({ wide: false, showConversation: true })
  assert.equal(open.listShown, false)
  assert.ok(open.list, 'kept, so Back returns to the same place in it')
  assert.equal(open.conversation, true)
  const close = open.first()
  assert.equal(open.classes.has('chat-conversation-open'), true, 'the tab bar makes way')
  close()
  assert.equal(open.classes.has('chat-conversation-open'), false)
})

test('a failed or empty directory says so on both sizes', () => {
  for (const wide of [true, false]) {
    const failed = frame({ wide, rooms: [], selectedRoomId: null, error: 'Conversations could not load.' })
    assert.equal(failed.list, undefined)
    assert.equal(failed.conversation, false)
    assert.equal(failed.alerts, 1, 'said once')
  }
  assert.match(roomList({ rooms: [] }).ui.render().filter(node => node.props?.role === 'status').map(text).join(), /will appear here/)
})
