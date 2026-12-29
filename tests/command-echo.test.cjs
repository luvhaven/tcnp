const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModule, screen, called, skip } = require('./command-dom.cjs')

const { eoStatus } = loadModule('components/echo/eo-check.ts')
const full = Array(9).fill(true)
const check = (performed_at, more = {}) => ({ performed_at, performed_by_name: 'Tola Eze', checks: full, all_passed: true, ...more })

test('only a full check logged today, in Lagos, counts as ready', () => {
  const now = new Date('2026-12-27T10:00:00Z')
  assert.equal(eoStatus(check('2026-12-27T07:00:00Z'), now), 'ready')
  assert.equal(eoStatus(check('2026-12-26T18:00:00Z'), now), 'none', 'yesterday')
  assert.equal(eoStatus(check('2026-12-26T23:30:00Z'), now), 'ready', '00:30 in Lagos is already today')
  assert.equal(eoStatus(check('2026-12-27T07:00:00Z', { all_passed: false }), now), 'part')
  assert.equal(eoStatus(null, now), 'none')
})

const programmes = [{ id: 'programme-1', name: 'Convention', status: 'active' }]
const checklist = async (t, last, { props = {}, error = null } = {}) => {
  const page = await screen(t, {
    user: { id: 'echo-1', full_name: 'Tola Eze', email: 'x@example.com', role: 'echo_oscar', has_admin_access: false },
    answer: query => ({ data: called(query, 'maybeSingle') ? last : null, error }),
  })
  await page.show('components/echo/EOChecklist.tsx', { programs: programmes, ...props })
  const ticks = () => page.window.document.querySelectorAll('[role="checkbox"][aria-checked="true"]').length
  return { page, ticks }
}

test('an earlier day\'s 9/9 is shown as history, with nothing ticked and nothing ready', { skip }, async t => {
  const { page, ticks } = await checklist(t, check('2026-01-05T17:40:00Z'))
  assert.equal(ticks(), 0)
  assert.match(page.text(), /Not checked today/)
  assert.match(page.text(), /Last check: 9\/9, 5 Jan 2026, 18:40, by Tola Eze/)
  assert.equal(page.button('Log equipment check (0/9)').disabled, true)
})

test('a part-finished check from today can be carried on, and is logged once under this officer', { skip }, async t => {
  const { page, ticks } = await checklist(t, check(new Date().toISOString(), { checks: [...Array(8).fill(true), false], all_passed: false }))
  assert.match(page.text(), /Not complete today/)
  assert.equal(ticks(), 0)
  await page.click(page.button('Continue today\'s check'))
  assert.equal(ticks(), 8)
  await page.click([...page.window.document.querySelectorAll('[role="checkbox"]')].at(-1))
  await page.click(page.button('Log equipment check (9/9)'))
  const [[row]] = page.db.queries.map(query => called(query, 'insert')).filter(Boolean).map(call => call[1])[0] ? [page.db.queries.map(query => called(query, 'insert')).find(Boolean)[1]] : [[]]
  assert.equal(row.performed_by, 'echo-1')
  assert.equal(row.all_passed, true)
  assert.match(page.text(), /Ready today/)
  assert.equal(ticks(), 0, 'empty again, so another tap does not log it twice')
})

test('a last check that could not be read is not reported as "not checked today"', { skip }, async t => {
  const { page } = await checklist(t, null, { error: { code: '57014', message: 'timeout' } })
  assert.match(page.text(), /Last check not known/)
  assert.doesNotMatch(page.text(), /Not checked today/)
  assert.ok(page.has('Try again'))
})

test('programmes that could not be read are not "no programmes", and no check is filed under none', { skip }, async t => {
  let asked = 0
  const { page } = await checklist(t, null, { props: { programs: [], programsFailed: true, onRetryPrograms: () => { asked += 1 } } })
  assert.match(page.text(), /programmes could not be loaded/)
  assert.doesNotMatch(page.text(), /No programmes yet/)
  await page.click(page.window.document.querySelector('[role="checkbox"]'))
  assert.equal(page.button('Log equipment check (1/9)').disabled, true)
  await page.click(page.button('Try again'))
  assert.equal(asked, 1)
})
