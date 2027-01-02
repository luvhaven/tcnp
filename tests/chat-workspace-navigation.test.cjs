const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const program = { id: 'program:one', kind: 'program', label: 'Operation One', programId: 'one', programName: 'Operation One', papaId: null, team: null }
const papa = { id: 'papa:two', kind: 'papa', label: 'Papa Two', programId: 'one', programName: 'Operation One', papaId: 'two', team: null }
const music = { id: 'music:one', kind: 'music', label: 'Music Ministers', programId: 'one', programName: 'Operation One', papaId: null, team: 'music_ministers' }
const team = { id: 'team:wisdom', kind: 'team', label: 'Team Wisdom', programId: null, papaId: null, team: 'wisdom' }

const mentionRoom = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/chat-mention-room.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: mentionRoom, exports: mentionRoom.exports })
const { programChatFor } = mentionRoom.exports

function nodes(element) {
  if (!element || typeof element !== 'object') return []
  if (Array.isArray(element)) return element.flatMap(nodes)
  return [element, ...nodes(element.props?.children)]
}

function workspace(initialUrl = '', initialRooms = [team, program, papa], { wide = true } = {}) {
  let params = new URLSearchParams(initialUrl)
  // Pages behind this one, as the browser keeps them.
  const entries = [{ query: initialUrl, state: null }]
  let profile = { id: 'captain', role: 'captain', team: null }
  let query = { data: { rooms: initialRooms, canManageMembers: true }, isPending: false, isError: false, refetch() {} }
  let profileError = false
  let memberLists = {}
  const asked = []
  const state = []
  let cursor = 0
  let pendingEffects = []
  // Like React, a state update made during render re-runs the render before it is used.
  let rendering = false
  let renderPhaseUpdate = false
  const imports = {
    react: {
      Suspense: 'Suspense',
      startTransition(update) { update() },
      useState(initial) {
        const index = cursor++
        if (!(index in state)) state[index] = initial
        return [state[index], update => {
          const next = typeof update === 'function' ? update(state[index]) : update
          if (rendering && !Object.is(next, state[index])) renderPhaseUpdate = true
          state[index] = next
        }]
      },
      useEffect(effect, deps) {
        const index = cursor++
        const previous = state[index]
        if (!previous || deps.some((value, key) => !Object.is(value, previous[key]))) pendingEffects.push(effect)
        state[index] = deps
      },
    },
    '@tanstack/react-query': {
      useQuery: () => query,
      // Who is in each Program chat: memberLists[programId] is the ids, 'failed', or absent while still being read.
      useQueries: ({ queries }) => queries.map(item => {
        const list = memberLists[item.queryKey[2].replace('program:', '')]
        asked.push(item.queryKey[2])
        return list === 'failed' ? { isError: true } : list ? { data: { members: list.map(id => typeof id === 'string' ? { id } : id) } } : { isPending: true }
      }),
    },
    '@/hooks/useChatConversation': { getChatRoomMembers() {} },
    '@/lib/chat-conversation': { conversationKey: scope => `program:${scope.programId}` },
    '@/lib/chat-mention-room': mentionRoom.exports,
    'next/navigation': { useSearchParams: () => params },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: profile, isLoading: false, isError: profileError }) },
    '@/hooks/useChatUnreadRooms': { useChatUnreadRooms: () => ({}) },
    '@/hooks/useMediaQuery': { useMediaQuery: () => wide },
    '@/hooks/useWarmChats': { useWarmChats() {} },
    '@/lib/chat-room-list': { chatRoomTitle: room => room.label, chatRoomDetail: room => room.kind },
    '@/components/chat/ChatRoomAvatar': { ChatRoomAvatar: 'ChatRoomAvatar' },
    '@/lib/utils': { isPlatformAdministrator: role => ['captain', 'vice_captain', 'head_of_command', 'admin', 'super_admin'].includes(role) },
    '@/components/chat/ChatSystem': { default: 'ChatSystem' },
    '@/components/chat/TeamChatRoom': { default: 'TeamChatRoom' },
    '@/components/chat/ChatWorkspace': { ChatWorkspace: 'ChatWorkspace' },
    '@/components/chat/ChatMembersPanel': { ChatMembersPanel: 'ChatMembersPanel' },
    '@/components/chat/AdminChatControls': { AdminChatControls: 'AdminChatControls' },
    '@/components/ErrorBoundary': { ErrorBoundary: 'ErrorBoundary' },
    '@/components/ui/button': { Button: 'Button' },
  }
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('app/(dashboard)/chat/page.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: mod, exports: mod.exports, require: name => name in imports ? imports[name] : require(name),
    // The page writes the chosen room into the address. As in a browser with
    // the App Router, replaceState is what useSearchParams then reports.
    URL,
    window: {
      get location() { return { href: `http://localhost/chat${params.toString() ? `?${params}` : ''}` } },
      history: {
        get state() { return entries.at(-1).state },
        replaceState(state, _title, url) { params = new URLSearchParams(new URL(String(url)).search); entries[entries.length - 1] = { query: String(params), state } },
        pushState(state, _title, url) { params = new URLSearchParams(new URL(String(url)).search); entries.push({ query: String(params), state }) },
        back() { entries.pop(); params = new URLSearchParams(entries.at(-1).query) },
      },
    },
  })
  const Content = mod.exports.default().props.children.type
  return {
    entries, back() { entries.pop(); params = new URLSearchParams(entries.at(-1).query) },
    navigate(url) { params = new URLSearchParams(url); entries.push({ query: url, state: null }) },
    setRooms(rooms) { query = { ...query, data: { ...query.data, rooms } } },
    setQuery(changes) { query = { ...query, ...changes } },
    setProfile(value) { profile = value },
    setProfileError(value) { profileError = value },
    setMemberLists(value) { memberLists = value }, asked,
    commitEffects() { const effects = pendingEffects; pendingEffects = []; effects.forEach(effect => effect()) },
    render() {
      let tree
      let passes = 0
      do {
        cursor = 0
        renderPhaseUpdate = false
        rendering = true
        try { tree = Content() } finally { rendering = false }
      } while (renderPhaseUpdate && ++passes < 5)
      const elements = nodes(tree)
      return {
        tree,
        frame: elements.find(node => node.type === 'ChatWorkspace'),
        engine: elements.find(node => node.type === 'ChatSystem'),
        members: elements.find(node => node.type === 'ChatMembersPanel'),
        statuses: elements.filter(node => node.props?.role === 'status'),
      }
    },
  }
}

test('a new notification target supersedes a manual selection and remounts the mobile workspace', () => {
  const app = workspace('programId=one')
  const initial = app.render()
  assert.equal(initial.engine.props.programId, 'one')
  assert.equal(initial.engine.props.papaId, undefined)
  initial.frame.props.onSelectRoom(team)
  assert.equal(app.render().engine.props.team, 'wisdom')
  const manualKey = app.render().frame.key
  app.navigate('programId=one&papaId=two&highlight=message-two')
  const linked = app.render()
  assert.equal(linked.frame.props.selectedRoomId, papa.id)
  assert.equal(linked.engine.props.programId, 'one')
  assert.equal(linked.engine.props.papaId, 'two')
  assert.equal(linked.engine.props.team, undefined)
  assert.equal(linked.frame.props.showConversation, true)
  assert.notEqual(linked.frame.key, manualKey)
})

test('direct roomId, legacy program/Papa aliases and team links select exact scopes', () => {
  for (const [url, expected] of [['roomId=papa%3Atwo', papa], ['program=one&papa=two', papa], ['program=one', program], ['team=wisdom', team]]) {
    const rendered = workspace(url).render()
    assert.equal(rendered.frame.props.selectedRoomId, expected.id)
    assert.equal(rendered.engine.props.programId, expected.programId ?? undefined)
    assert.equal(rendered.engine.props.papaId, expected.papaId ?? undefined)
    assert.equal(rendered.engine.props.team, expected.team ?? undefined)
    assert.equal(rendered.members.props.room, expected)
  }
})

test('a program link opens the Program chat, and with the team value its Music Ministers room', () => {
  // The music room listed first, so the match cannot be by luck of the order.
  const rooms = [team, music, program, papa]
  for (const [url, expected] of [['programId=one', program], ['programId=one&team=music_ministers', music], ['roomId=music%3Aone', music], ['programId=one&papaId=two', papa], ['team=wisdom', team]]) {
    const { frame, engine, members } = workspace(url, rooms).render()
    assert.equal(frame.props.selectedRoomId, expected.id, url)
    assert.equal(engine.props.programId, expected.programId ?? undefined); assert.equal(engine.props.papaId, expected.papaId ?? undefined); assert.equal(engine.props.team, expected.team ?? undefined)
    assert.equal(members.props.room, expected)
  }
})

test('a URL message seed is delivered once and never follows manual room switching', () => {
  const app = workspace('programId=one&message=Program+update')
  const initial = app.render()
  assert.equal(initial.engine.props.initialMessage, 'Program update')
  app.commitEffects()
  assert.equal(app.render().engine.props.initialMessage, undefined)
  app.render().frame.props.onSelectRoom(team)
  assert.equal(app.render().engine.props.initialMessage, undefined)
  app.render().frame.props.onSelectRoom(program)
  assert.equal(app.render().engine.props.initialMessage, undefined)
  app.navigate('papaId=two&message=Papa+update')
  assert.equal(app.render().engine.props.initialMessage, 'Papa update')
  app.commitEffects()
  assert.equal(app.render().engine.props.initialMessage, undefined)
  app.navigate('programId=one&message=Program+update')
  assert.equal(app.render().engine.props.initialMessage, undefined)
})

test('a requested seed waits for the authorized directory instead of being consumed while loading', () => {
  const app = workspace('programId=one&message=Ready', [])
  app.setQuery({ isPending: true, data: undefined })
  assert.equal(app.render().engine, undefined)
  app.commitEffects()
  app.setQuery({ isPending: false, data: { rooms: [program], canManageMembers: true } })
  assert.equal(app.render().engine.props.initialMessage, 'Ready')
  app.commitEffects()
  assert.equal(app.render().engine.props.initialMessage, undefined)
})

test('an unavailable or archived requested room never falls back to an unrelated conversation', () => {
  const app = workspace('programId=archived&message=Private+update')
  let rendered = app.render()
  assert.equal(rendered.engine, undefined)
  assert.equal(rendered.frame.props.selectedRoomId, null)
  assert.equal(rendered.statuses.length, 1)
  assert.match(rendered.statuses[0].props.children, /unavailable/)
  rendered.frame.props.onSelectRoom(team)
  rendered = app.render()
  assert.equal(rendered.engine.props.team, 'wisdom')
  assert.equal(rendered.engine.props.initialMessage, undefined)
  assert.equal(rendered.statuses.length, 0)
  app.setRooms([program, papa]) // A membership removal or archive removes the selected room from the directory.
  assert.equal(app.render().engine, undefined)
  assert.equal(app.render().members, undefined)
})

test('a refused directory refresh hides cached rooms and their conversations; one that got no answer keeps them', () => {
  const app = workspace('programId=one')
  assert.ok(app.render().engine)
  const open = app.render().engine.key
  // Weak signal: the held rooms and the open conversation stay as they are.
  app.setQuery({ isError: true, error: Object.assign(new Error('Could not load chats. Please retry.'), { status: 503 }) })
  assert.equal(app.render().engine.key, open)
  assert.equal(app.render().frame.props.error, null)
  app.setQuery({ error: new TypeError('Failed to fetch') })
  assert.equal(app.render().engine.key, open)
  // The same for a profile already held.
  app.setProfileError(true)
  assert.equal(app.render().engine.key, open)
  assert.equal(app.render().frame.props.error, null)
  // Refused: hidden at once.
  app.setQuery({ error: Object.assign(new Error('Forbidden'), { status: 403 }) })
  const rendered = app.render()
  assert.equal(rendered.frame.props.rooms.length, 0)
  assert.equal(rendered.engine, undefined)
  assert.equal(rendered.members, undefined)
  assert.match(rendered.frame.props.error, /could not load/)
  // Nothing held at all: the error shows.
  app.setQuery({ data: undefined, error: new TypeError('Failed to fetch') })
  assert.match(app.render().frame.props.error, /could not load/)
  app.setProfile(undefined)
  assert.match(app.render().frame.props.error, /account could not be loaded/)
})

test('room actions and member management retain the exact selected scope', () => {
  const app = workspace('programId=one&papaId=two')
  let rendered = app.render()
  assert.equal(rendered.engine.props.actions.props.programId, 'one')
  assert.equal(rendered.engine.props.actions.props.papaId, 'two')
  assert.equal(rendered.engine.props.actions.props.team, null)
  rendered.engine.props.onOpenMembers()
  assert.equal(app.render().members.props.open, true)
  rendered.frame.props.onSelectRoom(team)
  rendered = app.render()
  assert.equal(rendered.members.props.open, false)
  assert.equal(rendered.members.props.room, team)
  assert.equal(rendered.engine.props.actions.props.programId, null)
  assert.equal(rendered.engine.props.actions.props.papaId, null)
  assert.equal(rendered.engine.props.actions.props.team, 'wisdom')
  app.setProfile({ id: 'officer', role: 'tango_oscar', team: 'wisdom' })
  assert.equal(app.render().engine.props.actions, null)
})

test('the chat that opened by itself stays open when the order of the chats changes', () => {
  const second = { ...program, id: 'program:two', label: 'Operation Two', programId: 'two', programName: 'Operation Two' }
  const app = workspace('', [program, second])
  assert.equal(app.render().engine.props.programId, 'one')
  app.setRooms([second, program])
  assert.equal(app.render().engine.props.programId, 'one', 'nothing is swapped under the officer')
  app.setRooms([second])
  assert.equal(app.render().engine.props.programId, 'two', 'until that chat is gone')
})

test('on a phone the list comes first, and Back returns to it from a conversation', () => {
  const app = workspace('', undefined, { wide: false })
  let rendered = app.render()
  assert.equal(rendered.engine, undefined, 'nothing is opened, so nothing is marked read')
  assert.equal(rendered.frame.props.showConversation, false)
  const key = rendered.frame.key

  rendered.frame.props.onSelectRoom(papa)
  rendered = app.render()
  assert.equal(rendered.engine.props.papaId, 'two')
  assert.equal(rendered.frame.props.showConversation, true)
  assert.equal(app.entries.length, 2, 'the conversation is a step the phone can go back from')

  for (const goBack of [() => app.back(), () => app.render().engine.props.onBack()]) {
    goBack()
    rendered = app.render()
    assert.equal(rendered.engine, undefined)
    assert.equal(rendered.frame.props.showConversation, false)
    assert.equal(rendered.frame.key, key, 'the list keeps its place')
    assert.equal(app.entries.length, 1)
    rendered.frame.props.onSelectRoom(team)
    assert.equal(app.render().engine.props.team, 'wisdom')
  }
})

test('a conversation opened by a notification also has a way back to the list', () => {
  const app = workspace('programId=one&papaId=two&highlight=message-two', undefined, { wide: false })
  assert.equal(app.render().engine.props.papaId, 'two')
  app.render().engine.props.onBack()
  const rendered = app.render()
  assert.equal(rendered.engine, undefined)
  assert.equal(rendered.statuses.length, 0)
  assert.equal(app.entries.length, 1)
  assert.equal(app.entries[0].query, '')
})

test('a wide screen needs no back button and adds no steps while moving between rooms', () => {
  const app = workspace('')
  assert.equal(app.render().engine.props.programId, 'one', 'the first program chat opens beside the list')
  app.render().frame.props.onSelectRoom(papa)
  app.render().frame.props.onSelectRoom(team)
  assert.equal(app.render().engine.props.onBack, undefined)
  assert.equal(app.entries.length, 1)
})

test('an officer picked from Online now opens the Program chat with them to mention, once', () => {
  for (const wide of [true, false]) {
    const app = workspace('mention=officer-nine', [team, papa, program], { wide })
    const opened = app.render()
    assert.equal(opened.frame.props.selectedRoomId, program.id)
    assert.equal(opened.frame.props.showConversation, true)
    assert.equal(opened.engine.props.programId, 'one')
    assert.equal(opened.engine.props.papaId, undefined)
    assert.equal(opened.engine.props.initialMention, 'officer-nine')
    assert.equal(opened.statuses.length, 0)
    const key = opened.engine.key
    app.commitEffects()
    // Same conversation, not remounted; the mention is not handed over again.
    assert.equal(app.render().engine.key, key)
    assert.equal(app.render().engine.props.initialMention, undefined)
    // Choosing another chat drops the mention from the address.
    app.render().frame.props.onSelectRoom(team)
    assert.equal(app.render().engine.props.team, 'wisdom')
    assert.equal(app.render().engine.props.initialMention, undefined)
    assert.equal(app.entries.at(-1).query, 'roomId=team%3Awisdom')
  }
})

test('a mention with a room in the address is for that room', () => {
  const rendered = workspace('team=wisdom&mention=officer-nine').render()
  assert.equal(rendered.frame.props.selectedRoomId, team.id)
  assert.equal(rendered.engine.props.initialMention, 'officer-nine')
})

test('with no Program chat to open, a mention says so and opens no other conversation', () => {
  const rendered = workspace('mention=officer-nine', [team, papa]).render()
  assert.equal(rendered.engine, undefined)
  assert.equal(rendered.frame.props.selectedRoomId, null)
  assert.equal(rendered.statuses.length, 1)
  assert.match(rendered.statuses[0].props.children, /not in an open programme chat/)
})

test('Online now links each officer but yourself to the chat, by id only', () => {
  const card = fs.readFileSync('components/dashboard/OnlineNow.tsx', 'utf8')
  assert.match(card, /isMe \|\| !officer\.full_name \? <div/)
  assert.match(card, /href=\{`\/chat\?mention=\$\{officer\.id\}`\}/)
  assert.doesNotMatch(card, /href=\{[^}]*full_name/)
})

// Two programmes open at once: the smaller one stands first in the list.
const teens = { id: 'program:teens', kind: 'program', label: 'Teens', programId: 'teens', programName: 'Teens', papaId: null, team: null }

test('with several programmes open, the chat of the officer picked is the one that opens', () => {
  const rooms = ['teens', 'main', 'third']
  // In one only: that one, wherever it stands and however small.
  assert.equal(programChatFor('ada', rooms, [['x', 'y', 'z'], ['ada'], ['x']]), 'main')
  // In several: the largest of them. In none: the largest of all.
  assert.equal(programChatFor('ada', rooms, [['ada', 'x'], ['ada', 'x', 'y'], ['x', 'y', 'z', 'w']]), 'main')
  assert.equal(programChatFor('ada', rooms, [['x'], ['x', 'y', 'z'], ['x', 'y']]), 'main')
  // Equal: the first in the list. A list that could not be read counts for nothing.
  assert.equal(programChatFor('ada', rooms, [['ada', 'x'], ['ada', 'y'], ['z']]), 'teens')
  assert.equal(programChatFor('ada', rooms, [null, ['x'], null]), 'main')
  assert.equal(programChatFor('ada', rooms, [null, null, null]), 'teens')
  // Still being read: wait. One programme, or none: nothing to read.
  assert.equal(programChatFor('ada', rooms, [['ada'], undefined, ['x']]), null)
  assert.equal(programChatFor('ada', ['main'], []), 'main')
  assert.equal(programChatFor('ada', [], []), undefined)
})

test('a mention waits for who is in each Program chat, opens the right one and keeps it', () => {
  for (const wide of [true, false]) {
    const app = workspace('mention=officer-nine', [team, teens, program], { wide })
    // Still reading: no conversation yet, no "unavailable" notice, and never the wrong chat.
    let rendered = app.render()
    assert.equal(rendered.engine, undefined)
    assert.equal(rendered.statuses.length, 0)
    assert.equal(rendered.frame.props.loading, true)
    assert.equal(rendered.frame.props.showConversation, true)
    assert.deepEqual([...new Set(app.asked)], ['program:teens', 'program:one'])
    app.setMemberLists({ teens: ['a', 'b', { id: 'officer-nine', removed: true }], one: ['a', 'officer-nine'] })
    rendered = app.render()
    assert.equal(rendered.frame.props.selectedRoomId, program.id)
    assert.equal(rendered.frame.props.loading, false)
    assert.equal(rendered.engine.props.programId, 'one')
    assert.equal(rendered.engine.props.initialMention, 'officer-nine')
    const key = rendered.engine.key
    app.commitEffects()
    // The officer joins the other chat meanwhile: the open conversation stays.
    app.asked.length = 0
    app.setMemberLists({ teens: ['a', 'b', 'c', 'officer-nine'], one: ['a'] })
    rendered = app.render()
    assert.equal(rendered.engine.props.programId, 'one')
    assert.equal(rendered.engine.key, key)
    assert.deepEqual(app.asked, [])
  }
})

test('member lists that cannot be read still open a Program chat; one programme reads none', () => {
  const failing = workspace('mention=officer-nine', [teens, program])
  failing.setMemberLists({ teens: 'failed', one: 'failed' })
  assert.equal(failing.render().engine.props.programId, 'teens')
  const single = workspace('mention=officer-nine', [team, papa, program])
  assert.equal(single.render().engine.props.programId, 'one')
  assert.deepEqual(single.asked, [])
  // A link that names its room reads none either.
  const named = workspace('programId=teens&mention=officer-nine', [teens, program])
  assert.equal(named.render().engine.props.programId, 'teens')
  assert.deepEqual(named.asked, [])
})
