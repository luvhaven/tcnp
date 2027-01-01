// The meeting register while it is being marked by hand, its download in the
// phone app, and the address that keeps it open.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const plain = value => JSON.parse(JSON.stringify(value))
function load(file, imports) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { module: mod, exports: mod.exports, URL, Blob, require: name => name in imports ? imports[name] : require(name) })
  return mod.exports
}
const lib = load('lib/meeting-attendance.ts', {
  '@/lib/supabase/client': { createClient: () => ({}) },
  '@/lib/notify': { UserFacingError: class extends Error {} },
  '@/lib/platform-controls': { isMissingPlatformFunction: () => false },
  '@/lib/utils': { OFFICER_TEAMS: [] },
})

const officer = (id, attendance = null, expected = true) => ({ user_id: id, full_name: id, team: null, oscar: null, photo_url: null, expected, attendance })
const joined = { status: 'joined', channel: 'online', method: 'join_link', checked_in_at: '2026-12-27T10:00:00Z', note: null }
const register = () => ({
  meeting: { id: 'm1', title: 'Muster', status: 'scheduled', mode: 'in_person', starts_at: '2026-12-27T10:00:00Z', ends_at: '2026-12-27T11:00:00Z', audience_kind: 'general', check_in_code: 'ABCDEF' },
  counts: { expected: 3, present: 0, late: 0, joined: 1, excused: 0, absent: 2 },
  officers: [officer('Ada'), officer('Bola'), officer('Chidi', joined), officer('Guest', null, false)],
})

test('a mark shows at once, with its figures, and leaves the saved register alone', () => {
  const saved = register(), at = '2026-12-27T10:05:00Z'
  const shown = lib.withPendingMarks(saved, {
    Ada: { mark: 'present', channel: null, at }, Chidi: { mark: 'late', channel: 'online', at }, Guest: { mark: 'present', channel: null, at },
  })
  assert.deepEqual(plain(shown.counts), { expected: 3, present: 2, late: 1, joined: 0, excused: 0, absent: 1 })
  assert.equal(shown.officers[0].attendance.checked_in_at, at)
  assert.equal(shown.officers[2].attendance.checked_in_at, joined.checked_in_at, 'the time he joined is kept')
  assert.deepEqual(plain(saved), plain(register()))
  assert.equal(lib.withPendingMarks(saved, {}), saved)
  const cleared = lib.withPendingMarks(saved, { Chidi: { mark: 'remove', channel: null, at } })
  assert.equal(cleared.officers[2].attendance, null)
  assert.equal(cleared.counts.absent, 3)
})

test('an officer marked under "Not yet" keeps the place in the list until the filter changes', () => {
  const shown = lib.withPendingMarks(register(), { Ada: { mark: 'present', channel: null, at: '' } })
  assert.deepEqual(Array.from(lib.filterRegister(shown.officers, 'none', '', new Set(['Ada'])), row => row.user_id), ['Ada', 'Bola', 'Guest'])
  assert.deepEqual(Array.from(lib.filterRegister(shown.officers, 'none'), row => row.user_id), ['Bola', 'Guest'])
})

// ── The register on screen ──────────────────────────────────────────────────
const nodes = element => !element || typeof element !== 'object' ? [] : Array.isArray(element) ? element.flatMap(nodes) : [element, ...nodes(element.props?.children)]
function screen({ mark, saveFile }) {
  let cached = register(), cursor = 0
  const slots = [], errors = []
  const react = {
    useId: () => 'id', useMemo: fn => fn(),
    useRef(value) { return slots[cursor++] ??= { current: value } },
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }] },
  }
  const ui = new Proxy({}, { get: (_target, name) => String(name) })
  const page = load('components/meetings/MeetingRegister.tsx', {
    react, sonner: { toast: { success() {}, error(message) { errors.push(message) } } }, 'lucide-react': ui,
    '@tanstack/react-query': {
      useQuery: () => ({ data: cached, isLoading: false, isFetching: false, refetch: async () => ({}) }),
      useQueryClient: () => ({ setQueryData: (_key, value) => { cached = value }, cancelQueries: async () => {} }),
      useMutation: () => ({ isPending: false, mutate() {} }),
    },
    '@/components/ui/avatar': ui, '@/components/ui/badge': ui, '@/components/ui/button': ui, '@/components/ui/tabs': ui, '@/components/ui/dialog': ui,
    '@/components/ui/error-state': ui, '@/components/route/EmptyRoad': ui, '@/components/route/HoodTabs': ui, '@/components/route/PageHood': ui, '@/components/route/PageParts': ui, '@/components/ui/list-state': ui, '@/components/ui/skeleton': ui,
    '@/components/providers/ConfirmProvider': { useConfirm: () => async () => true },
    '@/components/meetings/MeetingFormDialog': ui,
    '@/lib/notify': { notifyError: (_error, message) => { errors.push(message); return message } },
    '@/lib/save-file': { saveFile, saveFileError: error => error.message },
    '@/lib/unit-access': { plainUnitOscar: () => null },
    '@/lib/utils': { cn: (...values) => values.filter(Boolean).join(' '), OFFICER_TEAMS: [], oscarToRole: () => null },
    '@/lib/meeting-attendance': { ...lib, markMeetingAttendance: mark },
  })
  const render = () => { cursor = 0; return nodes(page.MeetingRegister({ meetingId: 'm1', onBack() {} })) }
  return { errors, render, row: id => render().find(node => node.props?.officer?.user_id === id)?.props }
}
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve() }

test('marking locks one row, saves in order, and a failure undoes only that mark', async () => {
  const calls = [], answers = []
  const app = screen({ mark: (_meeting, id, as) => { calls.push(`${id} ${as}`); return new Promise((resolve, reject) => answers.push({ resolve, reject })) } })
  app.row('Ada').onMark('present')
  app.row('Bola').onMark('late')
  app.row('Ada').onMark('excused')
  assert.equal(app.row('Ada').officer.attendance.status, 'present', 'shown before it is saved')
  assert.equal(app.row('Ada').disabled, true)
  assert.equal(app.row('Chidi').disabled, false, 'the next officer can be marked straight away')
  await settle()
  assert.deepEqual(calls, ['Ada present'], 'one at a time')
  const saved = register()
  saved.officers[0].attendance = { status: 'present', channel: null, method: 'marked', checked_in_at: '2026-12-27T10:05:00Z', note: null }
  answers[0].resolve(saved)
  await settle()
  assert.deepEqual(calls, ['Ada present', 'Bola late'])
  assert.equal(app.row('Ada').disabled, false)
  assert.equal(app.row('Bola').officer.attendance.status, 'late', 'the first answer does not undo the second mark')
  answers[1].reject(new Error('Offline'))
  await settle()
  assert.equal(app.row('Bola').officer.attendance, null)
  assert.equal(app.row('Ada').officer.attendance.status, 'present')
  assert.deepEqual(app.errors, ['Bola could not be marked. Please try again.'])
})

test('the CSV goes through the helper that works in the phone app, and a failure is said', async () => {
  const files = []
  let fail = false
  const app = screen({ mark: async () => register(), saveFile: async (blob, name) => { if (fail) throw new Error('The file could not be prepared. Please retry.'); files.push({ name, text: await blob.text() }) } })
  const button = () => app.render().find(node => node.type === 'Button' && JSON.stringify(node.props.children ?? '').includes('Download CSV'))
  button().props.onClick()
  assert.equal(button().props.pending, true)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(files[0].name, 'muster-2026-12-27-register.csv')
  assert.match(files[0].text, /Ada/)
  assert.equal(button().props.pending, false)
  fail = true
  button().props.onClick()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(app.errors, ['The file could not be prepared. Please retry.'])
  assert.doesNotMatch(read('components/meetings/MeetingRegister.tsx'), /createObjectURL/)
})

test('a register or list whose refresh failed says it may be out of date', () => {
  const app = screen({ mark: async () => register() })
  const state = app.render().find(node => node.type === 'ListState')
  assert.equal(state.props.query.data.officers.length, 4, 'the shared line reads the register\'s own request')
  assert.match(read('components/meetings/MeetingsClient.tsx'), /<ListState query=\{list\}/)
})

test('the open register is in the address: Back returns to the list, a refresh stays on the meeting', () => {
  let query = ''
  const steps = []
  const history = {
    pushState(_state, _title, url) { steps.push(`push ${url}`); query = url.split('?')[1] ?? '' },
    replaceState(_state, _title, url) { steps.push(`replace ${url}`); query = '' }, back() { steps.push('back'); query = '' },
  }
  const mount = () => {
    const refs = []
    let cursor = 0
    const mod = { exports: {} }
    const ui = new Proxy({}, { get: (_target, name) => String(name) })
    const imports = {
      react: { useRef: value => refs[cursor++] ??= { current: value }, useMemo: fn => fn(), useState: value => [value, () => {}] },
      'next/navigation': { useSearchParams: () => new URLSearchParams(query) },
      '@/lib/meetings-access': { canUseMeetings: () => false },
    }
    vm.runInNewContext(ts.transpileModule(read('components/meetings/MeetingsClient.tsx'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, { module: mod, exports: mod.exports, window: { history }, require: name => imports[name] ?? (name.startsWith('react/') ? require(name) : ui) })
    return () => { cursor = 0; return mod.exports.MeetingsClient().props.children }
  }
  let render = mount()
  render().props.onOpenRegister('m1')
  assert.equal(render().props.meetingId, 'm1')
  render().props.onBack()
  assert.deepEqual(steps, ['push /meetings?register=m1', 'back'])
  // A refresh during check-in: the same meeting, and the button still leads to the list.
  query = 'register=m1'
  render = mount()
  assert.equal(render().props.meetingId, 'm1')
  render().props.onBack()
  assert.equal(steps.at(-1), 'replace /meetings')
})

test('a failed access check is not "not open yet", and nobody is told officers can see a limited page', () => {
  const page = read('app/(dashboard)/meetings/page.tsx')
  assert.ok(page.indexOf('if (isError && !currentUser)') > 0 && page.indexOf('if (isError && !currentUser)') < page.indexOf('if (!canUseMeetings('))
  assert.match(read('components/meetings/MeetingFormDialog.tsx'), /canUseMeetings\(null\) \? 'Officers who are expected can see it now\./)
})
