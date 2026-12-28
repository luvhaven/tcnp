const test = require('node:test'), assert = require('node:assert/strict')
const { JSDOM, plain, loader, database, mount } = require('./planning-harness.cjs')
const skip = { skip: !JSDOM }

const PROGRAMMES = [
  { id: 'retreat', name: 'Retreat', description: null, theatre_id: null, start_date: '2026-12-28', end_date: null, status: 'active', created_at: '2026-12-01', hop_user_id: null, theatres: null },
  { id: 'old', name: 'Old Crusade', description: null, theatre_id: null, start_date: '2025-12-29', end_date: null, status: 'archived', created_at: '2025-12-01', hop_user_id: null, theatres: null },
]
async function openProgrammes(t, user) {
  const db = database(call => ({ data: call.table === 'programs' ? call.action === 'select' ? PROGRAMMES : [{ id: 'retreat' }] : [] })), asked = [], fetched = []
  const page = await mount(t, (h, load) => h(load('app/(dashboard)/programs/ProgramsClient.tsx').default, { initialPrograms: PROGRAMMES, initialTheatres: [] }), h => ({
    '@/lib/supabase/client': { createClient: () => db.client }, '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: user }) },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async options => { asked.push(options); return true } },
    '@/components/programs/ProgramSchedule': { __esModule: true, default: () => null }, '@/components/programs/AddProgramOfficersDialog': { AddProgramOfficersDialog: () => null },
    '@/components/missions/MissionAvailability': { RequestAvailabilityButton: () => null, AvailabilityRosterButton: () => null }, '@/components/platform/OfficerPicker': { OfficerPicker: () => null },
  }), { fetch: async (url, init) => { fetched.push([url, init?.method]); return { ok: true, json: async () => ({}) } } })
  /** Tapping a row opens its panel, where the programme's own actions are. */
  const row = async name => { const node = [...page.doc.querySelectorAll('li > button')].find(button => button.textContent.includes(name)); assert.ok(node, `row of ${name}`); await page.act(async () => node.click()); await page.settle() }
  return { page, db, asked, fetched, row }
}

test('a programme without an end date is saved with none, not with an empty text', skip, async t => {
  const { page, db } = await openProgrammes(t, { id: 'boss', role: 'admin', has_admin_access: false })
  await page.click('Add programme')
  assert.deepEqual(page.dirty(), [false])
  await page.set('name', 'Convention'); await page.set('start_date', '2026-12-30')
  assert.deepEqual(page.dirty(), [true])
  await page.submit()
  const [write] = db.writes()
  assert.equal(write.action, 'insert'); assert.equal(write.row.end_date, null); assert.equal(write.row.theatre_id, null)
})

test('the list opens on what is planned or running; the rest is one tap or a search away', skip, async t => {
  const { page } = await openProgrammes(t, { id: 'boss', role: 'admin', has_admin_access: false })
  assert.match(page.text(), /Retreat/); assert.doesNotMatch(page.text(), /Old Crusade/)
  await page.set('Search programmes', 'crusade'); await page.settle()
  assert.match(page.text(), /Old Crusade/)
  await page.set('Search programmes', ''); await page.click('Show all programmes')
  assert.match(page.text(), /Old Crusade/)
})

test('deleting names the programme and asks for its name; only those the database admits see the button', skip, async t => {
  await t.test('Command', async t => {
    const { page, asked, fetched, row } = await openProgrammes(t, { id: 'boss', role: 'admin', has_admin_access: false })
    await row('Retreat')
    await page.click('Delete Retreat')
    assert.match(asked[0].title, /Retreat/); assert.equal(asked[0].requireInput, 'Retreat'); assert.match(asked[0].message, /titles/)
    assert.deepEqual(fetched.at(-1), ['/api/programs/retreat', 'DELETE'])
  })
  for (const role of ['hod', 'hop', 'viewer']) await t.test(role, async t => {
    const { page, row } = await openProgrammes(t, { id: 'x', role, has_admin_access: false })
    await row('Retreat')
    assert.equal(page.buttons('Delete Retreat').length + page.buttons('Delete programme').length + page.buttons('Export programme').length, 0)
    assert.equal(page.buttons('Schedule').length, 1, 'the schedule is never inside the menu')
    if (role === 'viewer') assert.equal(page.buttons('Complete').length, 0, 'no step he would be refused')
  })
})

test('a refused delete gives every officer their title back', async () => {
  const id = '11111111-1111-4111-8111-111111111111', TITLES = [{ id: 't1', user_id: 'ada', title_id: 'x', program_id: id, is_active: true }]
  const remove = async ({ role = 'admin', answer = {}, restoreError = null }) => {
    const db = database(call => {
      if (call.table === 'users') return { data: { role, has_admin_access: false, activation_status: 'active', is_active: true } }
      if (call.table === 'title_assignments') return call.action === 'delete' ? { data: TITLES } : { error: restoreError }
      return call.action === 'delete' ? { error: null, count: 1, ...answer } : { data: { id } }
    })
    const route = loader({
      'next/server': { NextResponse: { json: (data, init) => ({ data: plain(data), status: init?.status ?? 200 }) } },
      '@/lib/supabase/server': { createClient: async () => db.client }, '@/lib/supabase/admin': { createAdminClient: () => db.client },
    })('app/api/programs/[id]/route.ts')
    return { ...await route.DELETE({}, { params: Promise.resolve({ id }) }), writes: db.writes().map(call => [call.table, call.action, call.row]) }
  }
  assert.deepEqual((await remove({})).writes.map(([table, action]) => `${table} ${action}`), ['title_assignments delete', 'programs delete'])
  for (const [answer, status] of [[{ error: { code: '23503', message: 'still referenced' } }, 409], [{ count: 0 }, 403]]) {
    const refused = await remove({ answer })
    assert.equal(refused.status, status); assert.deepEqual(refused.writes.at(-1), ['title_assignments', 'insert', TITLES[0]])
  }
  assert.match((await remove({ answer: { count: 0 }, restoreError: { message: 'x' } })).data.error, /must be assigned again/)
  // Roles SQL is_admin() refuses never get as far as the titles.
  for (const role of ['hod', 'hop']) { const { status, writes } = await remove({ role }); assert.equal(status, 403); assert.deepEqual(writes, []) }
})

const DAYS = [{ id: 'd1', date: '2026-12-28', title: 'Opening' }]
const SESSIONS = [{ id: 's1', day_id: 'd1', title: 'Evening', session_type: 'evening', start_time: '18:00:00', end_time: '20:00:00', venue: null }]
const SPEAKERS = [{ id: 'k1', session_id: 's1', papa_id: 'sam', topic: null, time_slot: null, duration_minutes: null, is_keynote: false }]
async function openSchedule(t, canManage, failing = { on: false }) {
  const db = database(call => failing.on ? { data: null, error: { message: 'down' } } : call.action === 'delete' ? { data: [] }
    : { data: { program_days: DAYS, program_sessions: SESSIONS, session_speakers: SPEAKERS, papas_basic: [{ id: 'sam', full_name: 'Sam', title: 'Pastor' }] }[call.table] })
  const page = await mount(t, (h, load) => h(load('components/programs/ProgramSchedule.tsx').default, { programId: 'p1', canManage }), () => ({ '@/lib/supabase/client': { createClient: () => db.client } }))
  return { page, db }
}

test('an officer who cannot change the schedule reads it without buttons he would be refused', skip, async t => {
  const { page, db } = await openSchedule(t, false)
  assert.match(page.text(), /28 Dec 2026/); assert.match(page.text(), /Pastor Sam/); assert.doesNotMatch(page.text(), /null|NaN|undefined/)
  assert.equal(page.doc.querySelectorAll('button').length, 0)
  const read = table => db.calls.find(call => call.table === table).filters
  assert.deepEqual(plain(read('program_sessions')), [['in', 'day_id', ['d1']]]); assert.deepEqual(plain(read('session_speakers')), [['in', 'session_id', ['s1']]])
})

test('a schedule that could not be read says so, and loads on retry', skip, async t => {
  const failing = { on: true }
  const { page } = await openSchedule(t, false, failing)
  assert.match(page.text(), /couldn't load the schedule/); assert.doesNotMatch(page.text(), /No days scheduled/)
  failing.on = false
  await page.click('Retry')
  assert.match(page.text(), /Evening/)
})

test('assigning a speaker without a time sends none, and a delete that removed nothing is not called done', skip, async t => {
  const { page, db } = await openSchedule(t, true)
  await page.click('Add Speaker')
  await page.set('Papa (speaker)', 'sam'); await page.set('Duration (minutes)', '')
  await page.submit()
  const [write] = db.writes()
  assert.deepEqual([write.row.time_slot, write.row.topic, write.row.duration_minutes, write.row.session_id], [null, null, null, 's1'])
  await page.click('Remove Sam from Evening')
  assert.deepEqual(page.said.map(([kind]) => kind), ['success', 'error'])
})

test('the export is one file, saved before it is recorded, and a failure is never called done', skip, async t => {
  const data = { papas: [{ name: '=SUM(A1)', city: 'Lagos' }], journeys: [], programme: { name: 'Retreat' } }
  const run = async (t, { save = async () => {}, recordError = null } = {}) => {
    const order = [], saved = []
    const db = database(call => { order.push(`${call.table} ${call.action}`); return { error: recordError } })
    db.client.rpc = async () => ({ data, error: null })
    const page = await mount(t, (h, load) => h(load('components/programs/ProgramExport.tsx').default, { programId: 'p1', programName: 'Retreat 2026' }), () => ({
      '@/lib/supabase/client': { createClient: () => db.client }, '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: { id: 'boss', role: 'admin' } }) },
      '@/lib/save-file': { saveFileError: error => error.message, saveFile: async (blob, name) => { order.push('save'); saved.push([blob, name]); await save() } },
    }), { Uint8Array })
    await page.click('Export programme')
    return { page, order, saved, db }
  }
  await t.test('done', async t => {
    const { page, order, saved, db } = await run(t)
    assert.deepEqual(order, ['save', 'program_exports insert'])
    assert.match(saved[0][1], /^Retreat_2026_export_\d{4}-\d\d-\d\d\.zip$/)
    const { strFromU8, unzipSync } = require('fflate'), files = unzipSync(new Uint8Array(await saved[0][0].arrayBuffer()))
    assert.deepEqual(Object.keys(files).sort(), ['Papas.csv', 'Programme.json'])
    assert.equal(strFromU8(files['Papas.csv']), 'name,city\n"\'=SUM(A1)","Lagos"')
    assert.deepEqual(db.writes()[0].row.export_data, { rows: { papas: 1, journeys: 0 } }, 'the contents are not sent back up')
    assert.deepEqual(page.said.map(([kind]) => kind), ['success'])
  })
  await t.test('the file could not be saved', async t => {
    const { page, order } = await run(t, { save: async () => { throw new Error('This phone has nowhere to send the file.') } })
    assert.deepEqual(order, ['save']); assert.deepEqual(page.said, [['error', 'This phone has nowhere to send the file.']])
  })
  await t.test('only the record failed', async t => {
    const { page } = await run(t, { recordError: { message: 'x' } })
    assert.equal(page.said[0][0], 'warning'); assert.match(page.said[0][1], /was exported/)
  })
})
