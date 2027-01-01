const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, mocks = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports: mod.exports, module: mod, require: name => mocks[name] ?? require(name), Response, Request, console, Date, setTimeout, clearTimeout })
  return mod.exports
}

const journey = { origin: 'Eagle Square', destination: 'Nest', assigned_nest_id: null, do_return_destination: null, do_completion_reason: null }

test('a cancelled journey is told to the units at both ends, the duty team and Command', () => {
  const { journeyUpdateAudience, journeyUpdateMessage } = load('lib/journey-updates.ts')
  const heard = journeyUpdateAudience({
    event: 'cancelled', callSign: '', journey, actorId: 'admin-1', leaderIds: ['admin-1', 'command-1'], dutyOfficerIds: ['do-1'], programmeTeamIds: [],
    unitMembers: [{ userId: 'alpha', unit: 'alpha', isHead: true }, { userId: 'nest', unit: 'november_nest', isHead: true }, { userId: 'victor', unit: 'victor', isHead: true }],
  }).map(entry => entry.userId)
  assert.deepEqual([...heard].sort(), ['alpha', 'command-1', 'do-1', 'nest'])
  const said = journeyUpdateMessage({ event: 'cancelled', callSign: '', journey, papaName: 'Rev Test', actorName: 'An Admin' })
  assert.equal(said.title, 'Journey cancelled: Rev Test')
  assert.match(said.message, /An Admin cancelled Rev Test's journey, Eagle Square to Nest/)
})

test('the server announces a cancellation only when the journey really is cancelled', () => {
  const route = fs.readFileSync('app/api/journeys/notify/route.ts', 'utf8')
  assert.match(route, /const EVENTS = .*'cancelled'/)
  assert.match(route, /event === 'cancelled'\) truthful = journey\.status === 'cancelled'/)
})

test('the Nest reminder finds a journey by its hotel, or by where its Papa is booked', () => {
  const { journeysToHotels } = load('hooks/useNestETAReminder.ts', {
    react: {}, sonner: {}, '@/lib/supabase/client': {}, '@/lib/services/notificationService': {},
  })
  const rows = [
    { id: 'named', destination: 'Nest', assigned_nest_id: 'h1', papa_id: 'p1' },
    { id: 'other hotel', destination: 'Nest', assigned_nest_id: 'h2', papa_id: 'p2' },
    { id: 'booked', destination: 'Hotel', assigned_nest_id: null, papa_id: 'p2' },
    { id: 'going to the Theatre', destination: 'Theatre', assigned_nest_id: null, papa_id: 'p2' },
    { id: 'booked elsewhere', destination: 'Nest', assigned_nest_id: null, papa_id: 'p3' },
  ]
  assert.deepEqual(Array.from(journeysToHotels(rows, ['h1'], ['p2']), row => row.id), ['named', 'booked'])
})

/** Runs the confirm route for one account. Returns the status and what was written. */
async function confirmReset({ account, approvedBy, approver }) {
  const wrote = []
  const table = name => {
    let action = 'select', body, id
    const query = {
      select: () => query,
      update: value => { action = 'update'; body = value; return query },
      insert: value => { wrote.push([name, 'insert', value]); return Promise.resolve({ error: null }) },
      eq: (column, value) => { if (column === 'id') id = value; return query },
      maybeSingle: async () => ({ error: null, data: name === 'password_reset_requests'
        ? { id: 'r1', user_id: 'owner-of-account', email: 'x@example.test', status: 'approved', expires_at: '2999-01-01', approved_by: approvedBy }
        : id === 'owner-of-account' ? { email: 'x@example.test', is_active: true, activation_status: 'active', has_admin_access: false, ...account } : approver ?? null }),
      then: resolve => { wrote.push([name, action, body]); return resolve({ data: [{ id: 'r1' }], error: null }) },
    }
    return query
  }
  const rank = { super_admin: 100, admin: 80, delta_oscar: 20 }
  const { POST } = load('app/api/auth/reset-password/confirm/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/supabase/admin': { createAdminClient: () => ({ from: table, rpc: async () => ({ error: null }), auth: { admin: { updateUserById: async () => { wrote.push(['auth', 'password']); return { error: null } } } } }) },
    '@/lib/security/rate-limit': { checkRateLimit: async () => ({ success: true }), checkValueRateLimit: async () => ({ success: true }), getClientIp: () => '127.0.0.1' },
    '@/lib/security/reset-token': { clearResetCookie() {}, hashResetToken: value => value, readResetToken: () => 'token' },
    '@/app/api/auth/password-rule': { PASSWORD_MIN: 8, PASSWORD_MAX: 72 },
    '@/lib/platform-owner': { isPermanentOwnerEmail: () => false },
    '@/lib/monitoring/report-server-error': { reportServerError(error) { throw error } },
    '@/lib/utils': { isSuperAdmin: role => role === 'super_admin', platformAuthorityRank: role => rank[role] ?? 0 },
  })
  const response = await POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ newPassword: 'long enough' }) }))
  return { status: response.status, wrote }
}

test("an administrator's password is only reset when another Super Admin approved it", async () => {
  const refused = [
    { account: { role: 'super_admin' }, approvedBy: 'a', approver: { role: 'admin' } },
    { account: { role: 'admin' }, approvedBy: 'owner-of-account', approver: { role: 'super_admin' } },
    { account: { role: 'admin' }, approvedBy: null },
  ]
  for (const attempt of refused) {
    const { status, wrote } = await confirmReset(attempt)
    assert.equal(status, 403)
    assert.deepEqual(wrote, [], 'nothing is written on a refusal')
  }
  assert.equal((await confirmReset({ account: { role: 'admin' }, approvedBy: 'a', approver: { role: 'super_admin' } })).status, 200)
})

test('an ordinary reset still works, and its audit entry has the fields the table requires', async () => {
  const { status, wrote } = await confirmReset({ account: { role: 'delta_oscar' }, approvedBy: 'a', approver: { role: 'admin' } })
  assert.equal(status, 200)
  assert.ok(wrote.some(([name]) => name === 'auth'))
  const entry = wrote.find(([name, action]) => name === 'audit_logs' && action === 'insert')[2]
  assert.equal(entry.target_type, 'users')
  assert.equal(entry.target_id, 'owner-of-account')
})

test('the incident list still loads on a database without the acknowledgement columns', () => {
  const page = fs.readFileSync('app/(dashboard)/incidents/page.tsx', 'utf8')
  const start = page.indexOf('const INCIDENT_COLUMNS = `')
  const end = page.indexOf('const isUnknownColumn')
  const columns = vm.runInNewContext(`${page.slice(start, end)}; INCIDENT_COLUMNS_BEFORE_ACKNOWLEDGEMENT`)
  assert.doesNotMatch(columns, /acknowledge/)
  assert.match(columns, /resolved_at,\s+journeys:journey_id/)
  assert.match(columns, /reporter:reported_by \(full_name, oscar\)\s*$/)
  assert.equal(page.match(/isUnknownColumn\(error\)\) \(\{ data, error \} = await read/g).length, 2)
})
