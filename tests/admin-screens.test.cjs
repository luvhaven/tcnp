// The Officers, password reset, audit log, after-op and Finance screens,
// mounted with their real parts over a stand-in database and server.
const test = require('node:test')
const assert = require('node:assert/strict')
const { screen, called, skip } = require('./command-dom.cjs')

// React Query keeps a finished mutation for five minutes; that timer must not
// keep the test run open.
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (run, ms, ...args) => {
  const timer = realTimeout(run, ms, ...args)
  if (ms >= 60_000) timer.unref?.()
  return timer
}

const viewer = { id: 'boss', email: 'boss@x.test', role: 'super_admin', has_admin_access: true }
const base = { phone: null, oscar: null, unit: null, team: null, is_team_head: false, current_title_id: null, is_active: true, activation_status: 'active', created_at: '2026-10-01T00:00:00Z', has_admin_access: false }
const officers = [
  ...['Ada', 'Ben', 'Cleo'].map(name => ({ ...base, id: name.toLowerCase(), email: `${name.toLowerCase()}@x.test`, full_name: name, role: 'delta_oscar' })),
  { ...base, id: 'dan', email: 'dan@x.test', full_name: 'Dan New', role: 'viewer', oscar: 'Tango Oscar', activation_status: 'pending', is_active: false },
]

/** Answers fetch by path; keeps every request. */
function server(t, answer) {
  const calls = [], before = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const call = { url: String(url), method: options.method ?? 'GET', body: options.body ? JSON.parse(options.body) : null }
    calls.push(call)
    const { status = 200, ...body } = answer(call) ?? {}
    return { ok: status < 400, status, json: async () => body }
  }
  t.after(() => { globalThis.fetch = before })
  return calls
}
const answerNothing = () => ({ data: [], error: null })

async function officersPage(t, { address = '/officers', answer = answerNothing, reply = () => null } = {}) {
  const page = await screen(t, { user: viewer, answer, address })
  const calls = server(t, call => reply(call)
    ?? (call.url === '/api/officers/list' ? { officers } : call.url === '/api/officers/online' ? { officers: [{ id: 'ada' }] } : call.url === '/api/admin/password-resets' ? { requests: [] } : {}))
  await page.show('app/(dashboard)/officers/OfficersClient.tsx', { viewer, initialOfficers: officers })
  return { page, calls }
}
const typeAndConfirm = async (page, word, button) => {
  const input = page.window.document.querySelector('[role="dialog"] input, [role="alertdialog"] input')
  await page.type(input, word)
  await page.click(page.button(button))
}

test('the directory asks only who is online each minute, not for the whole list again', { skip }, async t => {
  const { page, calls } = await officersPage(t)
  assert.ok(calls.some(call => call.url === '/api/officers/online'))
  assert.ok(!calls.some(call => call.url === '/api/officers/list'), 'the list the server sent is still fresh')
  assert.match(page.text(), /refreshes every minute/)
  assert.ok(page.has('Manage'), 'the administrator the server confirmed keeps the management tabs')
})

test('bulk delete goes one by one, stops at the limit and keeps the rest selected', { skip }, async t => {
  const { page, calls } = await officersPage(t, {
    address: '/officers?tab=manage',
    reply: call => (call.method === 'DELETE' && call.url.endsWith('ben') ? { status: 429, error: 'Too many' } : null),
  })
  const box = name => page.window.document.querySelector(`input[aria-label="Select ${name}"]`)
  for (const name of ['Ada', 'Ben', 'Cleo']) await page.click(box(name))
  await page.click(page.button('Delete Selected (3)'))
  await typeAndConfirm(page, 'DELETE', 'Delete selected')
  assert.deepEqual(calls.filter(call => call.method === 'DELETE').map(call => call.url.split('=')[1]), ['ada', 'ben'], 'nothing is sent after the limit')
  assert.deepEqual(page.toasts.map(([kind]) => kind), ['success', 'warning'], 'one summary, not one message per officer')
  assert.match(page.toasts[1][1], /2 officers not deleted yet/)
  assert.equal(box('Ada').checked, false)
  assert.equal(box('Ben').checked, true)
  assert.equal(box('Cleo').checked, true)
})

test('a refused delete says why, and the others still go ahead', { skip }, async t => {
  const { page, calls } = await officersPage(t, {
    address: '/officers?tab=manage',
    reply: call => (call.method === 'DELETE' && call.url.endsWith('ada') ? { status: 409, error: 'Other records still depend on this officer.' } : null),
  })
  for (const name of ['Ada', 'Ben']) await page.click(page.window.document.querySelector(`input[aria-label="Select ${name}"]`))
  await page.click(page.button('Delete Selected (2)'))
  await typeAndConfirm(page, 'DELETE', 'Delete selected')
  assert.deepEqual(calls.filter(call => call.method === 'DELETE').map(call => call.url.split('=')[1]), ['ada', 'ben'])
  const [, title, more] = page.toasts.find(([kind]) => kind === 'error')
  assert.equal(title, 'Not deleted: Ada.')
  assert.match(more.description, /Other records still depend on this officer\. They are still selected/)
})

test('a sign-up hidden by a search says so, and is declined with a reason, not deleted', { skip }, async t => {
  const { page, calls } = await officersPage(t, { address: '/officers?tab=pending' })
  assert.match(page.text(), /Dan New/)
  assert.ok(!page.has('Delete Dan New'))
  await page.type(page.window.document.querySelector('input[aria-label="Search officers"]'), 'nobody')
  await page.settle()
  assert.match(page.text(), /No pending sign-ups match your filters/)
  await page.click(page.button('Clear filters'))
  await page.click(page.button('Decline Dan New'))
  const send = () => page.button('Decline signup')
  await page.click(send())
  assert.ok(!calls.some(call => call.method === 'POST'), 'a reason is required')
  await page.type(page.window.document.getElementById('decline-reason'), 'Not known to the unit')
  await page.click(send())
  assert.deepEqual(calls.find(call => call.method === 'POST'), { url: '/api/officers/signup-approvals', method: 'POST', body: { officerId: 'dan', decision: 'decline', reason: 'Not known to the unit' } })
})

test('the title dialog opens on the title held, and cannot save when nothing changed', { skip }, async t => {
  const { page } = await officersPage(t, {
    address: '/officers?tab=manage',
    answer: query => {
      if (query.table === 'official_titles') return { data: [{ id: 'tl', code: 'TL', name: 'Transport Lead', unit: 'oscar', is_team_lead: true, max_positions: 1 }], error: null }
      if (query.table === 'title_assignments') return { data: [{ title_id: 'tl', program_id: null }], error: null }
      return { data: [], error: null }
    },
  })
  await page.click(page.button('Title of Ada'))
  assert.match(page.text(), /Now: Transport Lead\./)
  assert.equal(page.button('Save title assignment').disabled, true)
})

test('a choice in the menu of a row names the officer, opens its dialog, and the keyboard returns to that row', { skip }, async t => {
  const { page } = await officersPage(t, { address: '/officers?tab=manage' })
  const { document, KeyboardEvent } = page.window
  const key = (node, name) => page.act(async () => { node.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })) })
  await key(page.button('More for Ada'), 'Enter')
  const items = [...document.querySelectorAll('[role="menuitem"]')]
  assert.ok(items.every(item => item.getAttribute('aria-label') === `${item.textContent.trim()} Ada`), 'what is seen is what is read out, with the name')
  await page.click(items.find(item => item.textContent.trim() === 'Role and title'))
  assert.match(document.querySelector('[role="dialog"]').textContent, /Ada/)
  await key(document.activeElement, 'Escape')
  await page.settle()
  assert.ok(!document.querySelector('[role="dialog"]'))
  assert.ok(document.activeElement === page.button('More for Ada'), document.activeElement?.getAttribute('aria-label') ?? 'nothing')
})

const reset = { id: 'r1', user_id: 'ada', email: 'ada@x.test', status: 'pending', requested_at: '2026-12-27T08:00:00Z', expires_at: '2026-12-27T10:00:00Z', ip_address: '102.0.0.1', user_agent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537', user: { id: 'ada', full_name: 'Ada Obi', email: 'ada@x.test', phone: '+234 801 000', role: 'viewer', oscar: null, unit: null, photo_url: null } }

test('approving a password reset shows who asked and from where before anything is sent', { skip }, async t => {
  const page = await screen(t, { user: viewer, answer: answerNothing })
  const calls = server(t, call => (call.method === 'GET' ? { requests: [reset] } : { success: true }))
  const { PasswordResetRequestsTab } = page.load('components/officers/PasswordResetRequestsTab.tsx')
  // The harness shows default exports.
  page.load.cache.set('admin-reset-tab', { __esModule: true, default: PasswordResetRequestsTab })
  await page.show('admin-reset-tab')
  await page.click(page.button('Approve password reset for Ada Obi'))
  assert.ok(!calls.some(call => call.method === 'POST'), 'one tap does not approve')
  const dialog = page.window.document.querySelector('[role="dialog"]')
  for (const text of [/Call the officer to confirm/, /Ada Obi/, /Chrome on Android/, /102\.0\.0\.1/, /27 Dec 2026/]) assert.match(dialog.textContent, text)
  assert.equal(dialog.querySelector('a[href^="tel:"]').getAttribute('href'), 'tel:+234801000')
  await page.click(page.button('Confirmed, approve'))
  assert.deepEqual(calls.find(call => call.method === 'POST').body, { requestId: 'r1' })
})

test('the audit log tells "could not confirm" from "not allowed", and reads the changes only when opened', { skip }, async t => {
  await t.test('no profile', async inner => {
    const page = await screen(inner, { user: null, answer: answerNothing })
    await page.show('app/(dashboard)/audit-logs/page.tsx')
    assert.match(page.text(), /couldn't confirm your access/)
    assert.ok(!/Only Command and administrators/.test(page.text()))
  })
  await t.test('not allowed', async inner => {
    const page = await screen(inner, { user: { ...viewer, role: 'viewer', has_admin_access: false }, answer: answerNothing })
    await page.show('app/(dashboard)/audit-logs/page.tsx')
    assert.match(page.text(), /Only Command and administrators/)
    assert.equal(page.db.queries.length, 0)
  })
  await t.test('allowed', async inner => {
    const event = { id: 'e1', action: 'update', target_type: 'users', target_id: 't1', description: 'Update on users', created_at: '2026-12-20T10:00:00Z', user_full_name: 'Ada Obi', user_role: 'admin', after_full_name: 'John Doe' }
    const page = await screen(inner, { user: viewer, answer: query => (called(query, 'eq')?.[1] === 'id' ? { data: { changes: { before: { role: 'viewer' }, after: { role: 'captain' } } }, error: null } : { data: [event], error: null }) })
    await page.show('app/(dashboard)/audit-logs/page.tsx')
    assert.match(page.text(), /Ada Obi changed Officer John Doe/)
    assert.equal(page.db.queries.length, 1)
    await page.click([...page.window.document.querySelectorAll('button[aria-expanded]')].find(node => /John Doe/.test(node.textContent)))
    assert.match(page.text(), /Role: Viewer to Captain/)
    assert.equal(page.db.queries.length, 2)
  })
})

const report = more => ({ submitted_at: '2026-12-20T10:00:00Z', submitted_by_name: 'Ada', overall_rating: 5, principal_wellbeing: 'Well', logistics_notes: null, what_went_well: null, what_didnt_go_as_plan: null, team_feedback: null, finance_expenses: null, accommodation_notes: null, incidents: null, monetary_gifts: null, improvements: null, journey: null, ...more })

test('after-op reports: "None" is no note, a gift under Finance is flagged, and the export reads every page', { skip }, async t => {
  const all = Array.from({ length: 60 }, (_, i) => report({ id: `r${i}`, incidents: i === 0 ? 'None' : null, finance_expenses: i === 1 ? 'Gift of 50,000 from the host' : null }))
  const saved = []
  const page = await screen(t, {
    user: viewer,
    answer: query => { const [, from, to] = called(query, 'range'); return { data: all.slice(from, to + 1), error: null } },
    mocks: { '@/lib/save-file': { saveFile: async (blob, name) => { saved.push([await blob.text(), name]) }, saveFileError: () => 'x' } },
  })
  await page.show('app/(dashboard)/after-op-reports/page.tsx')
  const badges = () => page.window.document.querySelectorAll('button[aria-expanded]')
  assert.ok(![...badges()].some(node => /Has notes|Incident/.test(node.textContent)))
  assert.equal([...badges()].filter(node => /Finance or gifts/.test(node.textContent)).length, 1)
  await page.click(page.button('Export CSV'))
  await page.settle()
  assert.equal(saved.length, 1)
  assert.equal(saved[0][0].trim().split('\n').length, 61, 'a heading and all 60 reports, not the 50 on screen')
  assert.match(page.toasts.at(-1)[1], /60 reports exported/)
})

test('a Finance download keeps the name the file was uploaded with', { skip }, async t => {
  const doc = { id: 'd1', title: 'December budget', category: 'budget', period: null, program_id: null, storage_path: 'budget/1-x.pdf', file_name: 'Rent & fuel #3.pdf', file_size: 10, notes: null, uploaded_by: null, created_at: '2026-12-01T00:00:00Z' }
  const signed = [], opened = []
  const page = await screen(t, {
    user: viewer,
    answer: () => ({ data: [doc], error: null }),
    mocks: { '@/lib/save-file': { openStoredFile: async (url, name) => { opened.push([url, name]) } } },
  })
  page.db.client.storage = { from: () => ({ createSignedUrl: async (...args) => { signed.push(args); return { data: { signedUrl: 'https://files.test/x?token=t' }, error: null } } }) }
  await page.show('app/(dashboard)/finance/page.tsx')
  await page.click(page.button('Download December budget'))
  assert.deepEqual(signed, [['budget/1-x.pdf', 300]])
  assert.equal(opened[0][1], 'Rent & fuel #3.pdf')
  const link = new URL(opened[0][0])
  assert.equal(link.searchParams.get('token'), 't')
  assert.equal(link.searchParams.get('download'), 'Rent & fuel #3.pdf', 'the whole name, not cut at "&" or "#"')
})

test('after-op reports: a profile that did not load is not "no reports"', { skip }, async t => {
  const page = await screen(t, { user: null, answer: answerNothing })
  await page.show('app/(dashboard)/after-op-reports/page.tsx')
  assert.match(page.text(), /couldn't confirm your access/)
  assert.ok(!/No reports yet/.test(page.text()))
})

test('Approvals tells someone with nothing to decide so, and opens the declined list', { skip }, async t => {
  const page = await screen(t, { user: viewer, answer: answerNothing })
  server(t, call => (call.url.includes('signup-approvals')
    ? { scope: 'none', canReopen: true, pending: [], declined: [{ id: 'x', full_name: 'Eve', email: 'eve@x.test', phone: null, oscar: null, reason: 'Unknown', declined_at: '2026-12-20T10:00:00Z', declined_by_name: 'Boss' }] }
    : { additions: [], requests: [], pending: [] }))
  await page.show('app/(dashboard)/approvals/ApprovalsClient.tsx')
  assert.match(page.text(), /Nothing waiting for you/)
  assert.equal(page.window.document.querySelector('details').open, true)
})

for (const [name, body, expected] of [
  ['the whole read failed', { status: 500, error: 'x' }, { titles: /couldn't load this officer's titles/, duty: /couldn't load this officer's duties/ }],
  ['one part failed', { officer: {}, secondOscars: [], titleAssignments: [], dutyAssignments: [], titlesFailed: true, dutiesFailed: false }, { titles: /couldn't load this officer's titles/, duty: /No recent journeys/ }],
]) test(`the officer profile: ${name}, which is never shown as "none"`, { skip }, async t => {
  const page = await screen(t, { user: viewer, answer: answerNothing })
  server(t, () => body)
  const { OfficerProfileDialog } = page.load('components/officers/OfficerProfileDialog.tsx')
  page.load.cache.set('admin-profile', { __esModule: true, default: OfficerProfileDialog })
  await page.show('admin-profile', { officer: officers[0], open: true, onOpenChange() {}, canManage: true })
  const dialog = page.window.document.querySelector('[role="dialog"]')
  assert.equal(page.window.document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'Ada')
  const tabs = [...dialog.querySelectorAll('[role="tab"]')]
  for (const [tab, text] of [[tabs[2], expected.titles], [tabs[3], expected.duty]]) {
    // Radix tabs open on the press, not the click.
    await page.act(async () => tab.dispatchEvent(new page.window.MouseEvent('mousedown', { bubbles: true, button: 0 })))
    await page.settle()
    assert.match(dialog.textContent, text)
  }
})

test('Participation names a source that failed on the page and in the first line of the file', { skip }, async t => {
  const saved = []
  const page = await screen(t, { user: viewer, answer: answerNothing, mocks: { '@/lib/save-file': { saveFile: async (blob, name) => { saved.push([await blob.text(), name]) }, saveFileError: () => 'x' } } })
  server(t, () => ({ since: '2027-01-01', today: '2027-02-01', programs: [{ id: 'p1', name: 'WOFBEC', status: 'completed', start_date: '2027-01-02', end_date: '2027-01-05' }], officers: [{ id: 'ada', full_name: 'Ada', email: 'ada@x.test', role: 'viewer', oscar: null, team: null, photo_url: null, is_active: true, activation_status: 'active' }], records: [], incomplete: ['Den shifts'] }))
  const { OfficerParticipation } = page.load('components/officers/OfficerParticipation.tsx')
  page.load.cache.set('admin-participation', { __esModule: true, default: OfficerParticipation })
  await page.show('admin-participation')
  assert.match(page.text(), /could not be read \(Den shifts\)/)
  await page.click([...page.window.document.querySelectorAll('button')].find(node => /Export/.test(node.textContent)))
  assert.equal(saved.length, 1, 'the shared file saver, which works in the phone app')
  assert.match(saved[0][0].split('\n')[0], /INCOMPLETE: Den shifts/)
})

test('a Finance entry that was refused takes its file with it; a dropped connection does not', { skip }, async t => {
  for (const [error, removed] of [[{ code: '42501', message: 'no' }, 1], [{ code: '', message: 'TypeError: Failed to fetch' }, 0]]) await t.test(error.code || 'dropped', async inner => {
    const page = await screen(inner, { user: viewer, answer: query => (called(query, 'insert') ? { data: null, error } : { data: [], error: null }) })
    const gone = []
    page.db.client.storage = { from: () => ({ upload: async () => ({ data: {}, error: null }), remove: async paths => { gone.push(...paths); return { error: null } } }) }
    await page.show('app/(dashboard)/finance/page.tsx')
    await page.click(page.button('Upload document'))
    const dialog = page.window.document.querySelector('[role="dialog"]')
    await page.type(dialog.querySelector('input[type="text"], input:not([type])'), 'Rent')
    const input = dialog.querySelector('input[type="file"]')
    Object.defineProperty(input, 'files', { configurable: true, value: [new page.window.File(['x'], 'rent.pdf', { type: 'application/pdf' })] })
    await page.act(async () => input.dispatchEvent(new page.window.Event('change', { bubbles: true })))
    await page.act(async () => dialog.querySelector('form').dispatchEvent(new page.window.Event('submit', { bubbles: true, cancelable: true })))
    await page.settle()
    assert.equal(page.toasts.at(-1)?.[0], 'error')
    assert.equal(gone.length, removed)
    assert.ok(page.window.document.querySelector('[role="dialog"]'), 'the form stays open with what was typed')
  })
})

test('a link to a unit SOP opens it as typed, and a dropped connection says the documents are missing', { skip }, async t => {
  const docs = [{ id: 'd1', title: 'Gate rules', content: 'Line one\nLine two', doc_type: 'sop', oscar: 'all' }]
  const open = async (inner, getUser) => {
    const page = await screen(inner, {
      user: viewer, address: '/sop?section=unit-sops',
      answer: query => (query.table === 'users' ? { data: { role: 'viewer', has_admin_access: false }, error: null } : query.table === 'oscar_documents' ? { data: docs, error: null } : { data: [], error: null }),
      mocks: { '@/hooks/useUnitAccess': { useMyUnitMemberships: () => ({ memberships: [] }) } },
    })
    page.db.client.auth.getUser = getUser
    await page.show('app/(dashboard)/sop/page.tsx')
    return page
  }
  await t.test('opened', async inner => {
    const page = await open(inner, async () => ({ data: { user: { id: 'boss' } }, error: null }))
    const body = [...page.window.document.querySelectorAll('p')].find(node => node.textContent === 'Line one\nLine two')
    assert.ok(body, 'the card is open on arrival')
    assert.match(body.className, /whitespace-pre-line/)
  })
  await t.test('dropped', async inner => {
    const page = await open(inner, async () => ({ data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } }))
    assert.match(page.text(), /couldn.t load|could not load|didn.t load/i)
    assert.ok(page.has('Try again'))
  })
})
