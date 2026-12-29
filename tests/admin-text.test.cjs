// The wording and search helpers behind the audit log, after-op reports and manuals.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { loadModule } = require('./command-dom.cjs')

const audit = loadModule('app/(dashboard)/audit-logs/audit-log-list.ts')
const row = more => ({ id: 'e1', action: 'update', target_type: 'users', target_id: 't1', description: 'Update on users', created_at: '2026-12-20T10:00:00Z', user_full_name: 'Ada Obi', ...more })

test('an audit row names the record that was changed', () => {
  assert.equal(audit.describeRow(row({ after_full_name: 'John Doe', before_full_name: 'Jon Doe' })), 'Ada Obi changed Officer John Doe')
  assert.equal(audit.describeRow(row({ action: 'insert', target_type: 'journeys', after_origin: 'Eagle Square', after_destination: 'The Nest', description: 'Insert on journeys' })), 'Ada Obi added Journey Eagle Square to The Nest')
  assert.equal(audit.describeRow(row({ action: 'password_reset_approved', description: 'Admin approved password reset for john@x.test' })), 'Ada Obi: Admin approved password reset for john@x.test', 'a written sentence is kept, with who did it')
  assert.equal(audit.describeRow(row({ action: 'PAPA_BRIEFING_UPDATE', target_type: 'papa', description: 'Ada Obi (alpha_oscar) updated Papa briefing fields: bio' })), 'Ada Obi (alpha_oscar) updated Papa briefing fields: bio', 'who is not said twice')
  assert.equal(audit.describeRow(row({ user_full_name: null, user_email: null })), 'The system changed Officer', "the trigger's own text says nothing")
})

test('changed fields read in words, compare by content and never show a secret', () => {
  assert.deepEqual(audit.changedFields({
    before: { role: 'viewer', is_active: false, tags: ['a'], updated_at: '1', reset_token: 'one' },
    after: { role: 'delta_oscar', is_active: true, tags: ['a'], updated_at: '2', reset_token: 'two' },
  }), ['Role: Viewer to Delta Oscar (DO)', 'Active: No to Yes'])
  assert.deepEqual(audit.changedFields(null), [])
  // The app's own entries have no before and after; they must not read as "nothing changed".
  assert.deepEqual(audit.changedFields({ previous_status: 'open' }), ['Previous status: open'])
  assert.deepEqual(audit.changedFields({ updated_fields: ['bio'], values: { bio: 'Pastor' }, units: ['alpha'] }), ['Bio: Pastor'])
  assert.doesNotMatch(audit.technicalJson({ after: { reset_token: 'two' } }), /two/)
})

/** Records the calls made on a query. */
function recorder(rows = []) {
  const calls = []
  const chain = new Proxy({}, { get: (_, name) => name === 'then' ? ok => Promise.resolve({ data: rows, error: null }).then(ok) : (...args) => { calls.push([name, ...args]); return chain } })
  return { calls, db: { from: table => { calls.push(['from', table]); return chain } } }
}

test('audit filters run in the database, page by time and id, and leave the full changes out', () => {
  const { calls, db } = recorder()
  audit.auditPageQuery(db, { person: '', action: 'create', target: 'papas', from: '2026-12-01', to: '2026-12-02' }, ['u1'], { created_at: '2026-12-02T08:00:00+00:00', id: 'e9' })
  const select = calls.find(([name]) => name === 'select')[1]
  assert.ok(!select.split(', ').includes('changes'))
  assert.match(select, /after_full_name:changes->after->>full_name/)
  const has = expected => assert.ok(calls.some(call => JSON.stringify(call) === JSON.stringify(expected)), JSON.stringify(expected))
  has(['in', 'action', ['insert', 'create']])
  has(['in', 'target_type', ['papas', 'papa']])
  has(['in', 'user_id', ['u1']])
  has(['gte', 'created_at', '2026-12-01T00:00:00+01:00'])
  has(['limit', audit.AUDIT_PAGE_SIZE])
  // Bulk changes share one time, so the id decides where the next page starts.
  has(['or', 'created_at.lt."2026-12-02T08:00:00+00:00",id.lt.e9'])
  assert.ok(!calls.some(([name]) => name === 'range'))
})

test('a typed name cannot change the audit query, and an empty one asks nothing', async () => {
  const { calls, db } = recorder([{ id: 'u1' }])
  assert.deepEqual(await audit.matchingUserIds(db, 'ada,role.eq.admin)*%'), ['u1'])
  assert.deepEqual(calls.find(([name]) => name === 'or'), ['or', 'full_name.ilike."%ada role.eq.admin%",email.ilike."%ada role.eq.admin%"'])
  assert.equal(await audit.matchingUserIds(recorder().db, '  '), null)
})

const reports = loadModule('app/(dashboard)/after-op-reports/report-text.ts')

test('"None" or "N/A" in a post-op report is not a note', () => {
  for (const text of [null, '', '  ', 'None', 'none.', 'NIL', 'N/A', 'n/a.', '-', 'No', 'Thank you', 'Nothing to report']) assert.equal(reports.hasContent(text), false, String(text))
  for (const text of ['Minor accident at the gate', 'No fuel at 6pm', 'None of the cars came']) assert.equal(reports.hasContent(text), true, text)
})

test('the export reads every page, reports progress and drops a repeated report', async () => {
  const all = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}` }))
  const progress = []
  // A report sent during the export moves everything down by one.
  const pages = { 0: all.slice(0, 2), 2: [all[1], all[2]], 4: [all[3]] }
  const found = await reports.loadAllPages(async from => pages[from], 2, count => progress.push(count))
  assert.deepEqual(found.map(report => report.id), ['r0', 'r1', 'r2', 'r3'])
  assert.deepEqual(progress, [2, 3, 4])
  await assert.rejects(reports.loadAllPages(async from => { if (from) throw new Error('offline'); return pages[0] }, 2), /offline/, 'never a partial file')
})

test('the SOP search reads tables, scripts and highlights, so every call sign is found', () => {
  const { subsectionMatches } = loadModule('app/(dashboard)/sop/sop-search.ts')
  const card = { heading: 'Journey', table: { cols: ['Call Sign Code'], rows: [['Chapman', 'At the gate']] }, script: ['ETA revised'], highlight: 'Know this', link: { href: '/x', label: 'Open checklist' } }
  for (const word of ['chapman', 'gate', 'call sign code', 'eta revised', 'know this', 'open checklist', 'journey']) assert.equal(subsectionMatches(card, word), true, word)
  assert.equal(subsectionMatches(card, 'vanguard'), false)
  const page = fs.readFileSync('app/(dashboard)/sop/page.tsx', 'utf8')
  const table = page.slice(page.indexOf("heading: 'Journey Status Call Signs'")).split('],\n                },')[0].split('\n            },')[0]
  const { SITREP_CODES } = loadModule('lib/constants/call-signs.ts')
  for (const { code } of SITREP_CODES) assert.ok(table.includes(`['${code}'`), `${code} is in the manual`)
})

test('the guide uses the buttons officers see and no technical names', () => {
  const guide = fs.readFileSync('app/(dashboard)/guide/page.tsx', 'utf8')
  assert.match(guide, /\*\*Acknowledge for Command\*\*/)
  assert.match(guide, /\*\*Close alarm\*\*/)
  const alarm = fs.readFileSync('components/operations/BrokenArrowAlert.tsx', 'utf8')
  assert.match(alarm, /Acknowledge for Command/)
  assert.match(alarm, /Close alarm/)
  for (const word of ['Acknowledge & Dismiss', 'Create New Journey', 'Supabase', 'JWT', 'Row Level Security', 'enterprise']) assert.ok(!guide.includes(word), word)
})
