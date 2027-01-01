// A planned trip that never ran leaves Tango, by the same rule as Journeys.
const test = require('node:test'), assert = require('node:assert/strict')
const { JSDOM, database, mount } = require('./planning-harness.cjs')
const skip = { skip: !JSDOM }

const OVER = { status: 'completed', end_date: '2026-12-20' }
const recent = new Date(Date.now() - 2 * 3_600_000).toISOString()
const journey = (id, change) => ({
  id, name: `Trip ${id}`, origin: 'Eagle Square', destination: 'Theatre', status: 'planned', program_id: 'p1', assigned_cheetah_id: 'c1', assigned_duty_officer_id: 'me',
  etd: '2026-12-20T17:00:00Z', scheduled_departure: null, created_at: '2026-12-18T09:00:00Z', is_deleted: false, programs: OVER, ...change,
})
const ROWS = [
  journey('Never'),
  journey('Onroad', { status: 'first_course' }),
  journey('Leaving', { etd: recent }),
  journey('Running', { programs: { ...OVER, status: 'active' } }),
]

async function openTango(t, tab, rows = ROWS) {
  const db = database(call => {
    if (call.table === 'journeys') return { data: rows }
    if (call.table === 'journey_cheetahs') return { data: rows.map(row => ({ id: `a-${row.id}`, journey_id: row.id, cheetah_id: 'c1', assignment_role: 'primary', status: 'assigned', driver_name: 'Driver One', journeys: row })) }
    return { data: [] }
  })
  const access = { isMember: true, isCommand: true, canCoordinate: true, canManage: true, currentUser: { id: 'me' } }
  const page = await mount(t, (h, load) => h(load('components/tango/TangoOperations.tsx').default, { cheetahs: [{ id: 'c1', call_sign: 'CHEETAH-004' }], programs: [] }), (h, nothing) => ({
    'next/navigation': { useSearchParams: () => new URLSearchParams(`tab=${tab}`) },
    '@/components/ui/tabs': { Tabs: ({ children, value }) => h('div', { 'data-tab': value }, children), TabsList: () => null, TabsTrigger: () => null, TabsContent: ({ value, children }) => h('section', { id: `tab-${value}` }, children) },
    '@/components/ui/empty-state': { EmptyState: ({ title }) => h('p', null, title) },
    '@/lib/supabase/client': { createClient: () => db.client }, '@/hooks/useUnitAccess': { useUnitAccess: () => access },
    '@/components/recognition/StarInput': nothing, '@/components/units/UnitTasks': nothing, '@/components/units/UnitProgrammeTeam': nothing, '@/components/units/UnitTeam': nothing,
    '@/components/units/unit-work-tabs': { canSeeUnitWork: () => false },
  }))
  return { db, text: page.doc.getElementById(`tab-${tab}`).textContent }
}

for (const tab of ['board', 'allocations', 'feedback']) {
  test(`Tango ${tab}: a trip that never ran is gone, every other one stays`, skip, async t => {
    const { text, db } = await openTango(t, tab)
    assert.doesNotMatch(text, /Trip Never/)
    for (const id of ['Onroad', 'Leaving', 'Running']) assert.match(text, new RegExp(`Trip ${id}`))
    assert.equal(db.writes().length, 0, 'it is only hidden: nothing is changed')
  })
}

test('with only trips that never ran, the board says nothing is moving', skip, async t => {
  const { text, db } = await openTango(t, 'board', [journey('Never')])
  assert.match(text, /No active transport movements/)
  for (const table of ['journeys', 'journey_cheetahs']) {
    const { columns } = db.calls.find(call => call.table === table)
    for (const needed of [/programs:programs!program_id\(status,end_date\)/, /\betd\b/, /\bscheduled_departure\b/, /\bcreated_at\b/]) assert.match(columns, needed, `${table} reads what the rule needs`)
  }
})

test('an officer who declined a journey is not named as being on duty for it', () => {
  const source = require('node:fs').readFileSync('components/tango/TangoOperations.tsx', 'utf8').match(/export (function dutyNames[\s\S]+?\r?\n\}\r?\n)/)[1]
  const ts = require('typescript')
  const dutyNames = new Function(`${ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return dutyNames`)()
  const journey = { id: 'j1', assigned_do_id: 'u1', assigned_do: { full_name: 'Ada Obi' }, assigned_duty_officer: null }
  const duty = (user_id, status, rest = {}) => ({ journey_id: 'j1', user_id, status, is_lead: false, users: { full_name: user_id }, ...rest })
  const names = team => dutyNames(journey, team)
  assert.deepEqual(names([]), ['Ada Obi'], 'no team yet: the officer on the journey')
  assert.deepEqual(names([duty('u1', 'rejected')]), [])
  assert.deepEqual(names([duty('u2', 'rejected')]), ['Ada Obi'], 'somebody else declined')
  assert.deepEqual(names([duty('u2', 'confirmed'), duty('u3', 'assigned', { is_lead: true }), duty('u1', 'removed')]), ['u3', 'u2'])
  assert.deepEqual(names([duty('u1', 'rejected', { journey_id: 'j2' })]), ['Ada Obi'], 'declined another journey')
})
