const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const team = { id: 'team:wisdom', kind: 'team', team: 'wisdom', programId: null, papaId: null, label: 'Team Wisdom' }
const program = { id: 'program:one', kind: 'program', programId: 'one', papaId: null, team: null, label: 'Convention', programName: 'Convention' }
const papa = { id: 'papa:two', kind: 'papa', programId: 'one', papaId: 'two', team: null, label: 'Pastor A', programName: 'Convention' }
const onlyPapa = { ...papa, id: 'papa:three', papaId: 'three', programId: 'other', programName: 'Retreat', label: 'Pastor B' }
// Opens the room list too: the rest of the parts are only named.
const nodes = element => !element || typeof element !== 'object' ? [] : Array.isArray(element) ? element.flatMap(nodes)
  : [element, ...nodes(typeof element.type === 'function' ? element.type(element.props) : element.props?.children), ...['leading', 'quick', 'actions', 'trailing'].flatMap(slot => nodes(element.props?.[slot]))]
const names = new Proxy({}, { get: (_target, name) => String(name) })

function app(rooms, selectedRoomId, more = {}) {
  let props, selected
  const slots = []
  let cursor = 0
  const react = { useRef: value => ({ current: value }), useEffect() {}, useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }] } }
  const load = (file, imports) => {
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText, { module: mod, exports: mod.exports, require: name => imports[name] || require(name) })
    return mod.exports
  }
  const imports = {
    react, 'lucide-react': names,
    '@/lib/chat-unread-rooms': load('lib/chat-unread-rooms.ts', { '@/lib/chat-access': {} }),
    '@/components/route/PageHood': names, '@/components/route/PageParts': names, '@/components/route/EmptyRoad': names,
    '@/components/route/shell': { useNavWide: () => Boolean(more.wide) },
    '@/components/ui/button': names, '@/components/ui/dialog': names,
  }
  imports['@/components/chat/ChatRoomList'] = load('components/chat/ChatRoomList.tsx', imports)
  const { ChatWorkspace } = load('components/chat/ChatWorkspace.tsx', imports)
  props = { rooms, selectedRoomId, children: { type: 'conversation', props: {} }, onSelectRoom(room) { selected = room; props.selectedRoomId = room.id }, onRetry() {}, ...more.props }
  const render = () => { cursor = 0; return nodes(ChatWorkspace(props)) }
  return {
    render, get selected() { return selected },
    /** Taps the control that shows every chat. */
    openRooms() { render().find(node => node.props?.['aria-label']?.startsWith('All chats')).props.onClick() },
    /** The rooms on offer. Outside the sheet there are none while a conversation is open. */
    rows: () => render().filter(node => node.type === 'Row'),
    sheet: () => render().find(node => node.type === 'Dialog').props.open,
  }
}
const row = (ui, title) => ui.rows().find(node => node.props.title === title)

test('the list of chats offers exactly the authorized rooms, over a single conversation pane', () => {
  for (const wide of [false, true]) {
    const ui = app([team, program, papa, onlyPapa], program.id, { wide })
    const tree = ui.render()
    assert.equal(tree.some(node => node.type === 'aside' || node.type === 'nav'), false)
    assert.equal(tree.filter(node => node.type === 'conversation').length, 1)
    ui.openRooms()
    assert.equal(ui.sheet(), true)
    // Rooms stand under their own programme, the open one's first.
    assert.deepEqual(ui.render().filter(node => node.type === 'Section').map(node => [node.props.title, nodes(node.props.children).filter(child => child.type === 'Row').map(child => child.props.title)]),
      [['Convention', ['Programme chat', 'Pastor A']], ['Retreat', ['Pastor B']], ['Teams', ['Team Wisdom']]])
    assert.deepEqual(ui.rows().filter(node => node.props.selected).map(node => node.props.title), ['Programme chat'])
    row(ui, 'Pastor A').props.onOpen()
    assert.equal(ui.selected, papa)
    assert.equal(ui.sheet(), false, 'choosing a room shows its conversation')
    ui.openRooms()
    row(ui, 'Pastor B').props.onOpen()
    assert.equal(ui.selected, onlyPapa)
  }
})

test('looking through the chats keeps the open Papa room until another is chosen', () => {
  const ui = app([team, program, papa], papa.id)
  ui.openRooms()
  assert.equal(ui.selected, undefined)
  assert.equal(row(ui, 'Pastor A').props.selected, true)
  row(ui, 'Pastor A').props.onOpen()
  assert.equal(ui.selected, undefined, 'the open room is not opened again')
  assert.equal(ui.sheet(), false)
  ui.openRooms()
  row(ui, 'Team Wisdom').props.onOpen()
  assert.equal(ui.selected, team)
})

test('rooms with unread messages come first, mentions before the rest, and the count is on the way in', () => {
  const unread = { [team.id]: { unread: 9, mentions: 0 }, [papa.id]: { unread: 2, mentions: 1 }, [program.id]: { unread: 4, mentions: 4 } }
  const ui = app([team, program, papa], program.id, { props: { unread } })
  assert.equal(ui.render().find(node => node.type === 'button').props['aria-label'], 'All chats, 11 unread in other rooms, you were mentioned')
  ui.openRooms()
  assert.deepEqual(nodes(ui.render().find(node => node.type === 'Section' && node.props.title === 'Unread').props.children).filter(node => node.type === 'Row').map(node => node.props.title), ['Pastor A, Convention', 'Team Wisdom'])
})

test('an unavailable deep link still permits selecting an authorized team', () => {
  const ui = app([team], null)
  assert.equal(ui.render().some(node => node.type === 'conversation'), false)
  row(ui, 'Team Wisdom').props.onOpen()
  assert.equal(ui.selected, team)
  assert.equal(ui.render().some(node => node.type === 'conversation'), true)
})
