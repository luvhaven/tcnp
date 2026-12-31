const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Optional runtime: see tests/settings-theme.test.cjs.
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const plain = value => JSON.parse(JSON.stringify(value))
/** Loads a source file with everything it imports from this repository, except what is replaced. */
function loader(replaced = {}, globals = {}) {
  const loaded = new Map()
  const load = file => {
    if (loaded.has(file)) return loaded.get(file).exports
    const mod = { exports: {} }
    loaded.set(file, mod)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    const find = name => {
      if (name in replaced) return replaced[name]
      const base = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? path.join(path.dirname(file), name) : null
      if (!base) return require(name)
      return load(['.ts', '.tsx'].map(end => base + end).find(item => fs.existsSync(item)))
    }
    new Function('module', 'exports', 'require', ...Object.keys(globals), code)(mod, mod.exports, find, ...Object.values(globals))
    return mod.exports
  }
  return load
}
const rules = loader()('lib/chat-polls.ts')
const ID = '00000000-0000-4000-8000-000000000001'
const poll = (extra = {}) => ({ question: 'Which gate?', options: ['North', 'South', 'East'], multiple: false, anonymous: false, closes_at: null, ...extra })
const results = (version, counts, extra = {}) => ({ message_id: ID, version, closed_at: null, voters: counts.reduce((a, b) => a + b, 0), counts, faces: counts.map(() => []), ...extra })

test('a poll is read from its message, and anything malformed is not a poll', () => {
  const wire = extra => [{ type: 'poll', ...poll(), ...extra }]
  assert.deepEqual(rules.chatPollOf(wire()), poll())
  assert.equal(rules.chatPollOf(wire({ closes_at: 'soon' })).closes_at, null)
  for (const bad of [null, [], {}, [null], [{ type: 'image' }], wire({ options: ['One'] }), wire({ options: ['A', 2] }), wire({ question: 1 }), [...wire(), ...wire()]]) assert.equal(rules.chatPollOf(bad), null)
})

test('what was typed is tidied, or the officer is told what is missing', () => {
  const now = Date.parse('2026-12-31T10:00:00Z')
  const draft = extra => ({ question: ' Which\n gate? ', options: [' North ', '', 'South', ''], multiple: true, anonymous: false, closesAt: null, ...extra })
  assert.deepEqual(rules.readPollDraft(draft(), now), { poll: poll({ options: ['North', 'South'], multiple: true }) })
  assert.equal(rules.readPollDraft(draft({ closesAt: '2026-12-31T12:00:00+01:00' }), now).poll.closes_at, '2026-12-31T11:00:00.000Z')
  const problem = extra => rules.readPollDraft(draft(extra), now).problem
  assert.match(problem({ question: ' ' }), /question/)
  assert.match(problem({ options: ['One', ' '] }), /at least two/)
  assert.match(problem({ options: ['Yes', 'yes '] }), /the same/)
  assert.match(problem({ closesAt: '' }), /Choose when/)
  assert.match(problem({ closesAt: '2026-12-31T09:00:00Z' }), /passed/)
  assert.match(problem({ closesAt: '2028-12-31T09:00:00Z' }), /within a year/)
})

test('a tap votes, changes the vote or takes it back', () => {
  assert.deepEqual(rules.tapOption([], 1, false), [1])
  assert.deepEqual(rules.tapOption([1], 2, false), [2])
  assert.deepEqual(rules.tapOption([1], 1, false), [])
  assert.deepEqual(rules.tapOption([2], 0, true), [0, 2])
  assert.deepEqual(rules.tapOption([0, 2], 0, true), [2])
})

test('a vote is counted once, whichever arrives first: the answer or the live news of it', () => {
  const start = { [ID]: { results: results(1, [1, 0, 0]), mine: [] } }
  const shown = held => { const { counts, voters, mine } = rules.shownPoll(held[ID], 'me'); return [counts, voters, mine] }
  const asked = rules.askForVote(start, ID, [1])
  assert.deepEqual(shown(asked), [[1, 1, 0], 2, [1]])
  assert.deepEqual(rules.shownPoll(asked[ID], 'me').faces[1], ['me'])
  const heard = rules.applyPollNews(asked, results(2, [1, 1, 0]))
  assert.deepEqual(shown(heard), [[1, 1, 0], 2, [1]], 'the news waits for the answer')
  const answer = { results: results(2, [1, 1, 0]), mine: [1] }
  assert.deepEqual(shown(rules.settleVote(heard, ID, answer)), [[1, 1, 0], 2, [1]])
  // Somebody else voted after it.
  const later = rules.settleVote(rules.applyPollNews(asked, results(3, [2, 1, 0])), ID, answer)
  assert.deepEqual(shown(later), [[2, 1, 0], 3, [1]])
  assert.equal(rules.applyPollNews(later, results(2, [9, 9, 9])), later, 'older news changes nothing')
  assert.deepEqual(shown(rules.settleVote(asked, ID, null)), [[1, 0, 0], 1, []], 'refused: taken back')
  assert.equal(rules.applyPollNews(null, results(2, [1, 1, 0])), null)
})

test('results read again never replace newer ones, nor a vote on its way', () => {
  const read = { [ID]: { results: results(2, [1, 1, 0]), mine: [1] } }
  const newsFirst = rules.applyPollNews(undefined, results(3, [1, 2, 0]))
  assert.deepEqual(plain(rules.mergePollRead(newsFirst, read)[ID]), { results: results(3, [1, 2, 0]), mine: [1] })
  const asked = rules.askForVote({ [ID]: { results: results(1, [1, 0, 0]), mine: [] } }, ID, [2])
  assert.deepEqual(rules.mergePollRead(asked, read)[ID].wanted, [2])
  assert.deepEqual(rules.mergePollRead({ other: read[ID] }, read), read, 'polls no longer on the page are let go')
})

function pollsHook(answer, { pollIds = [ID], mayCreate = false } = {}) {
  const calls = [], cache = new Map(), invalidated = [], timers = [], refs = []
  let query, cursor = 0
  const client = { getQueryData: key => cache.get(key.join('|')), setQueryData: (key, change) => cache.set(key.join('|'), typeof change === 'function' ? change(cache.get(key.join('|'))) : change), async invalidateQueries({ queryKey }) { invalidated.push(queryKey.join('|')) } }
  const load = loader({
    react: { useCallback: fn => fn, useMemo: fn => fn(), useEffect: fn => fn(), useRef: value => refs[cursor++] ??= { current: value } },
    '@tanstack/react-query': { useQueryClient: () => client, useQuery: input => { query = input; return { data: cache.get(input.queryKey.join('|')) } } },
    '@/lib/supabase/client': { createClient: () => ({ rpc: async (name, args) => { calls.push([name, plain(args)]); return answer(name, args) } }) },
  }, { setTimeout: fn => timers.push(fn), clearTimeout: id => { timers[id - 1] = null } })
  const { useChatPolls } = load('hooks/useChatPolls.ts')
  const use = (allowed = true) => { cursor = 0; return useChatPolls({ scope: { team: 'swift' }, userId: 'me', allowed, pollIds, mayCreate }) }
  return { use, calls, invalidated, timers, query: () => query, async read() { cache.set('chat-polls|me|team:swift', await query.queryFn()) } }
}

test('a chat without polls reads nothing; one with polls reads once and never on a timer', async () => {
  const none = pollsHook(() => ({ data: [] }), { pollIds: [] })
  none.use()
  assert.equal(none.query().enabled, false)
  const leader = pollsHook(() => ({ data: null, error: { code: 'PGRST202' } }), { pollIds: [], mayCreate: true })
  leader.use()
  assert.equal(leader.query().enabled, true)
  await leader.read()
  assert.equal(leader.use().ready, false, 'a database without polls offers none')
  assert.deepEqual([leader.query().refetchOnMount({ state: { data: null } }), leader.query().refetchOnWindowFocus({ state: { data: null } })], [true, false])

  const app = pollsHook(() => ({ data: [{ ...results(1, [1, 0, 0]), mine: [0] }] }))
  app.use(false)
  assert.equal(app.query().enabled, false)
  app.use()
  assert.equal(app.query().refetchInterval, undefined)
  await app.read()
  const { polls } = app.use()
  assert.deepEqual(polls[ID].mine, [0])
  assert.deepEqual(app.calls, [['get_chat_polls', { target_program_id: null, target_papa_id: null, target_team: 'swift', message_ids: [ID] }]])
  assert.deepEqual(app.invalidated, [])
  assert.deepEqual(app.use(false).polls, {}, 'nothing stays once access is lost')
  // One the server leaves out is not asked for again and again.
  const gone = pollsHook(() => ({ data: [] }))
  gone.use(); await gone.read(); gone.use()
  assert.deepEqual(gone.invalidated, [])
})

test('quick taps are sent one at a time, only the latest waits, and held-back counts are announced', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  let version = 1
  const app = pollsHook(async (name, args) => {
    if (name === 'get_chat_polls') return { data: [{ ...results(1, [0, 0, 0]), mine: [] }] }
    if (name === 'announce_chat_poll') return { error: null }
    if (version === 1) await gate
    return { data: { ...results(++version, [0, 1, 2].map(i => args.choices.includes(i) ? 1 : 0)), mine: args.choices, announced: false } }
  })
  app.use(); await app.read()
  const first = app.use().vote(ID, [0])
  void app.use().vote(ID, [1]); void app.use().vote(ID, [2])
  assert.deepEqual(rules.shownPoll(app.use().polls[ID], 'me').mine, [2])
  release()
  await first
  assert.deepEqual(app.calls.filter(([name]) => name === 'vote_chat_poll').map(([, args]) => args.choices), [[0], [2]])
  assert.deepEqual(plain(app.use().polls[ID]).mine, [2])
  assert.equal(app.use().polls[ID].wanted, undefined)
  const waiting = app.timers.filter(Boolean)
  assert.equal(waiting.length, 1)
  waiting[0]()
  assert.equal(app.calls.filter(([name]) => name === 'announce_chat_poll').length, 1)
})

test('a vote that is refused is taken back, and the results are read again', async () => {
  const app = pollsHook(name => name === 'get_chat_polls' ? { data: [{ ...results(1, [1, 0, 0]), mine: [0] }] } : { error: { code: '22023', message: 'This poll has closed.' } })
  app.use(); await app.read()
  await assert.rejects(app.use().vote(ID, [1]), error => error.code === '22023')
  assert.deepEqual(plain(app.use().polls[ID]), { results: results(1, [1, 0, 0]), mine: [0] })
  assert.deepEqual(app.invalidated, ['chat-polls|me|team:swift'])
})

// ─── On screen ──────────────────────────────────────────────────────────────

function page() {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true, url: 'http://localhost' })
  const names = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MutationObserver', 'getComputedStyle', 'navigator']
  const before = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === 'window' ? dom.window : dom.window[name] })
  dom.window.ResizeObserver = globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const React = require('react'), { createRoot } = require('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root'))
  const act = work => React.act(async () => { await work() })
  return {
    React, act, document: dom.window.document, render: element => act(() => root.render(element)),
    press: element => act(() => element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))),
    type: (element, value) => act(() => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value); element.dispatchEvent(new dom.window.Event('input', { bubbles: true })) }),
    async close() { await act(() => root.unmount()); dom.window.close(); for (const [name, value] of before) if (value) Object.defineProperty(globalThis, name, value); else delete globalThis[name] },
  }
}
const domTest = (name, work) => test(name, { skip: !JSDOM && 'Optional DOM runtime is not installed.' }, async t => { const view = page(); t.after(() => view.close()); await work(view) })

domTest('voting in the bubble: a tap votes and does nothing else, and closed polls take none', async view => {
  const { ChatPoll } = loader()('components/chat/ChatPoll.tsx')
  const votes = [], opened = []
  let bubbleTaps = 0
  const actions = { vote: (id, choices) => votes.push([id, choices]), open: id => opened.push(id), names: new Map([['ada', 'Ada Obi']]), photos: new Map() }
  const draw = (extra = {}, entry = { results: results(2, [2, 1, 0], { faces: [['ada'], [], []] }), mine: [0] }, more = {}) => view.render(view.React.createElement('div', { onClick: () => { bubbleTaps += 1 } },
    view.React.createElement(ChatPoll, { messageId: ID, poll: poll(extra), entry, userId: 'me', mayManage: false, actions, ...more })))
  const options = () => [...view.document.querySelectorAll('[role="group"] button')]
  await draw()
  assert.deepEqual(options().map(button => button.getAttribute('aria-label')), ['North, 2 votes, 67%', 'South, 1 vote, 33%', 'East, 0 votes, 0%'])
  assert.deepEqual(options().map(button => button.getAttribute('aria-pressed')), ['true', 'false', 'false'])
  assert.match(view.document.body.textContent, /AO.*3 people have voted.*View votes/s)
  await view.press(options()[1]); await view.press(options()[0])
  assert.deepEqual(votes, [[ID, [1]], [ID, []]])
  await view.press([...view.document.querySelectorAll('button')].at(-1))
  assert.deepEqual([opened, bubbleTaps], [[ID], 0])

  await draw({}, { results: results(3, [2, 1, 0], { closed_at: '2026-12-31T10:00:00Z' }), mine: [0] })
  assert.ok(options().every(button => button.disabled))
  assert.match(options()[0].getAttribute('aria-label'), /most votes/)
  assert.match(view.document.body.textContent, /Voting has ended/)
  await draw({}, undefined, { pending: true })
  assert.ok(options().every(button => button.disabled), 'not before the server has it')
  await draw({ anonymous: true }, { results: results(1, [1, 0, 0], { faces: null }), mine: [] })
  assert.match(view.document.body.textContent, /Anonymous/)
  assert.doesNotMatch(view.document.body.textContent, /View votes|Manage/)
})

domTest('a poll closes on screen when its time comes', async view => {
  const { ChatPoll } = loader()('components/chat/ChatPoll.tsx')
  const closes_at = new Date(Date.now() + 400).toISOString()
  await view.render(view.React.createElement(ChatPoll, { messageId: ID, poll: poll({ closes_at }), entry: { results: results(1, [1, 0, 0]), mine: [] }, userId: 'me', mayManage: false, actions: { vote() {}, open() {}, names: new Map(), photos: new Map() } }))
  const ended = () => /Voting has ended/.test(view.document.body.textContent)
  for (let tries = 0; tries < 200 && !ended(); tries += 1) await view.act(() => new Promise(resolve => setTimeout(resolve, 25)))
  assert.ok(ended())
  assert.match(view.document.body.textContent, /Closed (today|tomorrow) at/)
})

domTest('the form: a new box opens as the last is filled, a problem is said, and the poll is sent once', async view => {
  const { PollComposer } = loader()('components/chat/PollComposer.tsx')
  const created = []
  let closed = 0
  await view.render(view.React.createElement(PollComposer, { roomLabel: 'Team Swift', onClose: () => { closed += 1 }, onCreate: value => created.push(value) }))
  const boxes = () => [...view.document.querySelectorAll('input[aria-label^="Option"]')]
  const button = name => [...view.document.querySelectorAll('button')].find(item => item.textContent === name || item.getAttribute('aria-label') === name)
  const send = () => view.act(() => view.document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(boxes().length, 2)
  await send()
  assert.match(view.document.querySelector('[role="alert"]').textContent, /question/)
  await view.type(view.document.querySelector('textarea'), 'Which gate?')
  await view.type(boxes()[0], 'North'); assert.equal(boxes().length, 2)
  await view.type(boxes()[1], 'South'); assert.equal(boxes().length, 3)
  await view.type(boxes()[2], 'East'); assert.equal(boxes().length, 4)
  await view.press(button('Remove option 2'))
  assert.deepEqual(boxes().map(box => box.value), ['North', 'East', ''])
  await view.press(view.document.querySelectorAll('[role="switch"]')[1])
  await send()
  assert.deepEqual(created, [poll({ options: ['North', 'East'], anonymous: true })])
  await view.press(button('Cancel'))
  assert.equal(closed, 0, 'a half-written poll is not lost to one tap')
  assert.match(view.document.body.textContent, /Leave without saving/)
})

domTest('who voted: under each option, and for whoever manages it, who has not', async view => {
  const rows = [{ user_id: 'ada', full_name: 'Ada Obi', choice: 0, voted_at: '2026-12-30T10:00:00Z' }, { user_id: 'left', full_name: 'Left Early', choice: 1, voted_at: '2026-12-30T10:00:00Z' }]
  const closedPolls = []
  const load = loader({
    '@tanstack/react-query': { useQuery: ({ enabled }) => enabled ? { data: rows, isPending: false, isError: false } : { isPending: true } },
    '@/lib/supabase/client': {}, '@/lib/notify': { notifyError() {} },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
  })
  const { PollVotesDialog } = load('components/chat/PollVotesDialog.tsx')
  const members = [{ id: 'ada', full_name: 'Ada Obi' }, { id: 'dee', full_name: 'Dee Musa' }]
  const draw = (mayManage, extra = {}) => view.render(view.React.createElement(PollVotesDialog, { key: `${mayManage}${extra.anonymous}`, messageId: ID, poll: poll(extra), entry: { results: results(2, [1, 1, 0]), mine: [] }, userId: 'me', members, mayManage, onClosePoll: async id => { closedPolls.push(id) }, onClose() {} }))
  await draw(false)
  assert.match(view.document.body.textContent, /North1 · 50%.*Ada Obi.*South1 · 50%.*Left Early.*East0 · 0%/s)
  assert.doesNotMatch(view.document.body.textContent, /Not voted yet|Close poll/)
  await draw(true)
  assert.match(view.document.body.textContent, /Not voted yet1.*Dee Musa/s)
  await view.press([...view.document.querySelectorAll('button')].find(item => item.textContent === 'Close poll'))
  assert.deepEqual(closedPolls, [ID])
  await draw(true, { anonymous: true })
  assert.match(view.document.body.textContent, /Votes are anonymous.*North1 · 50%/s)
  assert.doesNotMatch(view.document.body.textContent, /Ada Obi|Not voted yet/)
})
