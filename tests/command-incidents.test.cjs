const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModule, screen, called, skip } = require('./command-dom.cjs')

const list = loadModule('app/(dashboard)/incidents/incident-list.ts')
const PAGE = 'app/(dashboard)/incidents/page.tsx'

const incident = (id, more = {}) => ({
  id, journey_id: null, type: 'VEHICLE ISSUE', severity: 'medium', status: 'open', description: `What happened in ${id}`,
  created_at: '2026-12-27T09:00:00Z', resolved_at: null, acknowledged_at: null, journeys: null, reporter: { full_name: 'Ada Obi', oscar: 'Delta' }, ...more,
})
const officer = { id: 'officer-1', role: 'delta_oscar', has_admin_access: false }
const leader = { id: 'leader-1', role: 'admin', has_admin_access: true }
const reads = rows => query => query.table === 'incidents' && !called(query, 'insert') && !called(query, 'update')
  ? { data: called(query, 'in') ? [] : rows, error: null }
  : { data: [], error: null }

test('open incidents come worst first, then newest', () => {
  const rows = [
    incident('old-low', { severity: 'low' }), incident('medium', { created_at: '2026-12-27T12:00:00Z' }),
    incident('early-critical', { severity: 'critical' }), incident('late-critical', { severity: 'critical', created_at: '2026-12-27T11:00:00Z' }),
  ]
  assert.deepEqual(list.byUrgency(rows).map(row => row.id), ['late-critical', 'early-critical', 'medium', 'old-low'])
  assert.equal(list.readStatusFilter(null), 'open')
  assert.equal(list.readStatusFilter('open'), 'open')
  assert.equal(list.readStatusFilter('all'), 'all')
})

test('Broken Arrow cannot be filed on the plain form, and a medical emergency starts as critical', () => {
  assert.ok(!list.typeChoices('').includes('BROKEN ARROW'))
  assert.equal(list.typeChoices('BROKEN ARROW')[0], 'BROKEN ARROW', 'an existing one keeps its type when edited')
  assert.equal(list.severityFor('MEDICAL EMERGENCY'), 'critical')
  assert.equal(list.severityFor('TRAFFIC DELAY'), 'medium')
  assert.equal(list.typeLabel('BROKEN ARROW'), 'Broken Arrow')
  assert.equal(list.typeLabel('VEHICLE ISSUE'), 'Vehicle issue')
})

test('an officer reads the description on the row and opens a read-only incident', { skip }, async t => {
  const page = await screen(t, { user: officer, answer: reads([incident('one')]) })
  await page.show(PAGE)
  assert.match(page.text(), /Open incidents/)
  assert.match(page.text(), /What happened in one/)
  // Only the open ones are asked for until Resolved is chosen.
  assert.equal(page.db.queries.filter(query => query.table === 'incidents').length, 1)
  await page.click(page.window.document.querySelector('li button'))
  assert.match(page.text(), /Reported .* by Ada Obi/)
  for (const name of ['Edit', 'Resolve', 'Delete']) assert.equal(page.has(name), false, name)
})

test('leadership can resolve and edit from the same view', { skip }, async t => {
  const page = await screen(t, { user: leader, answer: reads([incident('one')]) })
  await page.show(PAGE)
  await page.click(page.window.document.querySelector('li button'))
  assert.ok(page.has('Resolve'))
  await page.click(page.button('Edit'))
  assert.match(page.text(), /Edit incident/)
  assert.equal(page.window.document.querySelector('textarea').value, 'What happened in one')
})

test('a failed read says so instead of showing no incidents', { skip }, async t => {
  const page = await screen(t, { user: officer, answer: () => ({ data: null, error: { message: 'timeout', code: '57014' } }) })
  await page.show(PAGE)
  assert.match(page.text(), /We couldn't load incidents/)
  assert.doesNotMatch(page.text(), /No open incidents/)
  assert.ok(page.has('Report incident'), 'a report can still be made')
})

test('a report made with no signal is queued under the officer who made it, before any list has loaded', { skip }, async t => {
  const queued = []
  const page = await screen(t, {
    user: officer,
    answer: () => { throw new TypeError('Failed to fetch') },
    mocks: {
      '@/lib/offline-queue': { offlineQueue: { addToQueue: async (type, record) => { queued.push({ type, record }) } } },
      '@/hooks/useJourneyStatus': { isNetworkFailure: error => error instanceof TypeError },
      '@/components/ui/select': (() => {
        const React = require('react')
        const Pass = ({ children }) => React.createElement('div', null, children)
        return {
          // Radix menus need a real browser; a plain one is enough to choose a value.
          Select: ({ value, onValueChange, children }) => React.createElement('div', { 'data-value': value, onClick: event => { const chosen = event.target.getAttribute('data-choice'); if (chosen) onValueChange(chosen) } }, children),
          SelectItem: ({ value, children }) => React.createElement('button', { type: 'button', 'data-choice': value }, children),
          SelectTrigger: Pass, SelectContent: Pass, SelectValue: () => null,
        }
      })(),
    },
  })
  await page.show(PAGE)
  await page.click(page.button('Report incident'))
  const doc = page.window.document
  await page.click(doc.querySelector('[data-choice="MEDICAL EMERGENCY"]'))
  await page.type(doc.querySelector('textarea'), 'He fainted at the gate')
  await page.act(async () => doc.querySelector('form').dispatchEvent(new page.window.Event('submit', { bubbles: true, cancelable: true })))
  await page.settle()
  assert.equal(queued.length, 1)
  assert.equal(queued[0].type, 'incident')
  assert.equal(queued[0].record.reported_by, 'officer-1')
  assert.equal(queued[0].record.severity, 'critical')
  const [kind, title, more] = page.toasts.at(-1)
  assert.equal(kind, 'warning')
  assert.match(title, /not sent yet/)
  assert.match(more.description, /call Command/, 'nobody is alerted by a report, so the officer is told to call')
})
