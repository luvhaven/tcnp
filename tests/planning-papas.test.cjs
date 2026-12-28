const test = require('node:test'), assert = require('node:assert/strict')
const { JSDOM, plain, loader, database, mount } = require('./planning-harness.cjs')
const skip = { skip: !JSDOM }

const form = (t, props, sent) => mount(t, (h, load) => h(load('components/papas/PapaFormTabs.tsx').default, { events: [{ id: 'p1', name: 'Retreat' }], onSubmit: async data => { sent.push(plain(data)) }, ...props }))

test('a Papa is never saved without a programme, title or name, whatever tab is open', skip, async t => {
  const sent = [], dirty = []
  const page = await form(t, { onDirtyChange: value => dirty.push(value) }, sent)
  assert.equal(dirty.at(-1), false)
  await page.submit()
  assert.deepEqual(sent, [])
  assert.equal(page.doc.activeElement.id, 'event_id', 'taken to the first thing missing')
  for (const id of ['event_id', 'title', 'full_name']) {
    const field = page.doc.getElementById(id)
    assert.equal(field.getAttribute('aria-invalid'), 'true', id)
    assert.ok(page.doc.getElementById(field.getAttribute('aria-describedby')).textContent, id)
  }
  await page.set('event_id', 'p1'); await page.set('title', 'Pastor'); await page.set('full_name', '   ')
  assert.equal(dirty.at(-1), true, 'closing now would lose something')
  await page.submit()
  assert.deepEqual(sent, []); assert.equal(page.doc.activeElement.id, 'full_name')
  await page.set('full_name', '  Sam Speaker ')
  await page.submit()
  assert.equal(sent[0].full_name, 'Sam Speaker')
})

test('text saved over the speaking list no longer breaks the form, and every row is named', skip, async t => {
  const sent = []
  const page = await form(t, { isEditing: true, initialData: { event_id: 'p1', title: 'Pastor', full_name: 'Sam', speaking_schedule: 'Friday at ten', personal_assistants: null } }, sent)
  assert.equal(page.doc.querySelector('[aria-label="Speaking time 1, topic"]').value, 'Friday at ten', 'kept, not lost')
  await page.click('Add PA'); await page.click('Add PA')
  await page.set('Assistant 2 phone', '0800')
  assert.equal(page.buttons('Remove assistant 2').length, 1)
  await page.submit()
  assert.deepEqual(sent[0].speaking_schedule, [{ day: '', time: '', topic: 'Friday at ten' }])
  assert.deepEqual(sent[0].personal_assistants, [{ name: '', role: '', phone: '0800' }], 'the row left empty is not saved')
})

const PAPA = { id: 'papa', full_name: 'Sam', title: 'Pastor', flight_number: 'BA75', airline: 'BA', flight_arrival_time: '2026-12-27T15:00:00+00:00', entourage_count: 0, entourage_size: 4, speaking_schedule: [{ day: 'Friday', time: '10:00 AM', topic: 'Grace' }], personal_assistants: [{ name: 'Ada', role: 'PA', phone: '+234 800 1' }] }
async function openCard(t, unit, papa = PAPA) {
  const requests = []
  const element = (h, load, row) => h(load('components/papas/PapaBriefingCard.tsx').default, { papa: row, canEdit: true, config: load('lib/constants/papaBriefingFields.ts').ROLE_BRIEFING_CONFIG[unit], onSaved() {} })
  const page = await mount(t, (h, load) => element(h, load, papa), () => ({ '@/lib/supabase/client': { createClient: () => ({}) } }), {
    fetch: async (_url, init) => { requests.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ updated: [] }) } },
  })
  return { page, requests, show: row => page.show(element(page.h, page.load, row)) }
}

test('Alpha changes a flight time in a date and time field, and only that is sent', skip, async t => {
  const { page, requests, show } = await openCard(t, 'head_alpha_oscar')
  assert.match(page.text(), /27 Dec 2026, 16:00/, 'Lagos time')
  assert.match(page.text(), /Entourage4/, 'one figure, although only the older column has it')
  await page.click('Edit briefing for Sam')
  const field = page.byLabel('Arrival Time')
  assert.equal(field.type, 'datetime-local')
  await page.set(field, '2026-12-28T18:30')
  await page.submit()
  assert.deepEqual(requests, [{ flight_arrival_time: new Date('2026-12-28T18:30').toISOString() }], 'the old flight number is not put back')
  // Command corrects it afterwards: the card follows the server, not its own copy.
  await show({ ...PAPA, flight_arrival_time: '2026-12-29T07:00:00+00:00' })
  assert.match(page.text(), /29 Dec 2026, 08:00/)
  // Nothing changed: nothing to send.
  await page.click('Edit briefing for Sam'); await page.submit()
  assert.equal(requests.length, 1); assert.equal(page.buttons('Save').length, 0)
})

test('Victor reads and edits speaking times as rows, and calls an assistant', skip, async t => {
  const { page, requests } = await openCard(t, 'head_victor_oscar')
  assert.doesNotMatch(page.text(), /[{}]|object Object|Not specified/)
  assert.match(page.text(), /Friday 10:00 AM/); assert.match(page.text(), /Not yet given: .*Microphone Preference/)
  assert.equal(page.doc.querySelector('a[href="tel:+2348001"]').textContent, '+234 800 1')
  await page.click('Edit briefing for Sam')
  await page.set('Speaking time 1, time', '11:00 AM')
  await page.submit()
  assert.deepEqual(requests, [{ speaking_schedule: [{ day: 'Friday', time: '11:00 AM', topic: 'Grace' }] }])
})

test('one Entourage figure for every unit, and the Nest head edits that one', () => {
  const load = loader(), { withOneEntourage, entourageOf } = load('components/papas/briefing-values.ts'), configs = load('lib/constants/papaBriefingFields.ts').ROLE_BRIEFING_CONFIG
  for (const [role, config] of Object.entries(configs)) {
    const keys = plain(withOneEntourage(config).viewFields.map(field => field.key)).filter(key => key.startsWith('entourage'))
    assert.deepEqual(keys, config.viewFields.some(field => field.key.startsWith('entourage')) ? ['entourage_count'] : [], role)
  }
  assert.ok(withOneEntourage(configs.head_noscar_nest).editableFields.includes('entourage_count'))
  assert.equal(entourageOf({ entourage_count: 6, entourage_size: 4 }), 6)
  assert.equal(entourageOf({ entourage_count: null, entourage_size: 4 }), 4)
  assert.equal(entourageOf({ entourage_count: 0, entourage_size: null }), null, 'the form\'s 0 means not filled in')
})

test('the server refuses a value of the wrong kind and never shows a database message', async () => {
  const patch = async (body, updateError = null) => {
    const updates = []
    const db = database(call => {
      if (call.table === 'users') return { data: { role: 'super_admin', has_admin_access: true, full_name: 'Me', activation_status: 'active', is_active: true } }
      if (call.table === 'papas' && call.action === 'update') { updates.push(call.row); return { error: updateError } }
      return { data: { id: 'papa', program_id: 'p1', is_music_minister: false } }
    })
    const route = loader({
      'next/server': { NextResponse: { json: (data, init) => ({ data: plain(data), status: init?.status ?? 200 }) } },
      '@/lib/supabase/server': { createClient: async () => db.client }, '@/lib/supabase/admin': { createAdminClient: () => db.client },
      '@/lib/unit-access': { fetchActiveUnitMemberships: async () => ({ memberships: [], error: null }), isPlatformAdminAuthority: () => true, unitAccess: () => ({ isMember: true, canCoordinate: true }) },
    })('app/api/papas/[id]/role-update/route.ts')
    return { ...await route.PATCH({ json: async () => body }, { params: Promise.resolve({ id: 'papa' }) }), updates }
  }
  for (const wrong of [
    { speaking_schedule: '[object Object]' }, { speaking_schedule: ['Friday'] }, { flight_arrival_time: 'around noon' },
    { flight_arrival_time: '2026-12-27T15:00' }, { has_slides: 'yes' }, { mic_preference: { a: 1 } }, { entourage_count: -1 }, { entourage_count: 'four' },
  ]) {
    const { status, data, updates } = await patch(wrong)
    assert.equal(status, 400, JSON.stringify(wrong)); assert.deepEqual(updates, []); assert.match(data.error, /[.]$/)
  }
  const good = await patch({ flight_arrival_time: '2026-12-27T16:00:00+01:00', entourage_count: 3, airline: '', speaking_schedule: [{ day: 'Friday', time: '', topic: '' }, { day: '', time: '', topic: '' }] })
  assert.equal(good.status, 200)
  const { updated_at, ...row } = good.updates[0]
  assert.ok(updated_at)
  assert.deepEqual(row, { flight_arrival_time: '2026-12-27T15:00:00.000Z', entourage_count: 3, entourage_size: 3, airline: null, speaking_schedule: [{ day: 'Friday', time: '', topic: '' }] })
  const failed = await patch({ airline: 'BA' }, { message: 'null value in column "x" violates not-null constraint' })
  assert.equal(failed.status, 500); assert.doesNotMatch(failed.data.error, /column|constraint/)
  assert.equal((await patch(null)).status, 400)
})

test('arrivals: Lagos day and time, the next to land first', () => {
  const { arrivalLine, byArrival, matchesArrival } = loader()('components/papas/papa-arrivals.ts')
  const now = new Date('2026-12-27T10:00:00Z')
  const papa = (full_name, flight_arrival_time = null, flight_number = null) => ({ full_name, flight_arrival_time, flight_number, arrival_city: 'Lagos' })
  assert.equal(arrivalLine(papa('A', '2026-12-27T14:40:00Z'), now), 'Arrives Sun 27 Dec, 15:40, Lagos')
  assert.match(arrivalLine(papa('A', '2026-12-27T09:00:00Z'), now), /^Due /)
  assert.equal(arrivalLine(papa('A'), now), '')
  // 23:30 UTC is already tomorrow in Lagos.
  assert.equal(matchesArrival(papa('A', '2026-12-27T23:30:00Z'), 'today', now), false)
  assert.equal(matchesArrival(papa('A', '2026-12-27T23:30:00Z'), '24h', now), true)
  assert.equal(matchesArrival(papa('A', '2026-12-26T23:30:00Z'), 'today', now), true)
  assert.equal(matchesArrival(papa('A'), 'none', now), true)
  assert.equal(matchesArrival(papa('A', null, 'BA75'), 'none', now), false)
  assert.deepEqual([papa('Zed'), papa('Late', '2026-12-28T08:00:00Z'), papa('Soon', '2026-12-27T12:00:00Z'), papa('Abe')].sort(byArrival).map(row => row.full_name), ['Soon', 'Late', 'Abe', 'Zed'])
})

test('the list is grouped by day, the next to arrive first, and never says he has landed', () => {
  const { arrivalParts, groupByArrival } = loader()('components/papas/papa-arrivals.ts')
  const now = new Date('2026-12-27T10:00:00Z')
  const papa = (full_name, flight_arrival_time = null) => ({ full_name, flight_arrival_time })
  const groups = groupByArrival([papa('Zed'), papa('Early', '2026-12-26T08:00:00Z'), papa('Later', '2026-12-30T08:00:00Z'), papa('Evening', '2026-12-27T18:20:00Z'), papa('This morning', '2026-12-27T09:00:00Z'), papa('Noon', '2026-12-27T12:00:00Z'), papa('Night', '2026-12-27T23:30:00Z')], now)
  assert.deepEqual(plain(groups.map(group => [group.key, group.papas.map(row => row.full_name)])), [
    ['today', ['Noon', 'Evening']], ['tomorrow', ['Night']], ['later', ['Later']], ['passed', ['This morning', 'Early']], ['untimed', ['Zed']],
  ], 'Lagos days: 23:30 UTC is tomorrow')
  assert.deepEqual(plain(arrivalParts(papa('A', '2026-12-27T09:00:00Z'), now)), { time: '10:00', day: 'Today', due: true })
  assert.deepEqual(plain(arrivalParts(papa('A', '2026-12-30T08:00:00Z'), now)), { time: '09:00', day: 'Wed 30 Dec', due: false })
  assert.equal(arrivalParts(papa('A'), now), null)
  assert.doesNotMatch(groups.map(group => group.title).join(), /land|here|with us/i)
})

test('the Papa list opens on the one active programme, with every programme one tap away', skip, async t => {
  const rows = [
    { id: 'now', full_name: 'Now', title: '', program_id: 'live', phone: '', created_at: '' }, { id: 'then', full_name: 'Then', title: '', program_id: 'old', phone: '0801', created_at: '' },
  ]
  const programmes = [{ id: 'live', name: 'Retreat', status: 'active' }, { id: 'old', name: 'Crusade', status: 'completed' }]
  const open = async (t, address) => {
    const db = database(call => call.table === 'programs' ? { data: programmes } : call.table === 'papas' && call.action === 'update' ? { data: [] } : { data: rows })
    const alpha = { isCommand: true, isMember: true, canCoordinate: true, loadFailed: false, currentUser: { id: 'me' } }
    const page = await mount(t, (h, load) => h(load('app/(dashboard)/papas/PapasClient.tsx').default, { initialPapas: rows }), () => ({
      'next/navigation': { useSearchParams: () => new URLSearchParams(address) }, '@/lib/supabase/client': { createClient: () => db.client },
      '@/hooks/useUnitAccess': { useUnitAccess: () => alpha }, '@/components/papas/PapaPhotoStep': { __esModule: true, default: () => null }, '@/components/papas/PapaDetailsView': { __esModule: true, default: () => null },
    }))
    // A row opens the Papa beside the list; the form is opened from there.
    const listed = name => [...page.doc.querySelectorAll('li button')].filter(node => node.textContent.includes(name))
    const edit = async name => { await page.act(async () => listed(name)[0].click()); await page.settle(); await page.click('Add flight details') }
    return Object.assign(page, { writes: db.writes, rows: listed, edit })
  }
  await t.test('default', async t => {
    const page = await open(t, '')
    assert.equal(page.rows('Now').length, 1); assert.equal(page.rows('Then').length, 0)
    await page.click('Show all programmes')
    assert.equal(page.rows('Then').length, 1)
  })
  await t.test('a search with no result can be cleared where it is said, and calling says who', async t => {
    const page = await open(t, '')
    await page.set('Search Papas', 'Nobody'); await page.settle()
    assert.match(page.text(), /No Papas found/); assert.equal(page.buttons('Add First Papa').length, 0)
    await page.click('Clear filters')
    assert.equal(page.rows('Now').length, 1); assert.equal(page.rows('Then').length, 1)
    await page.act(async () => page.rows('Then')[0].click()); await page.settle()
    assert.equal(page.doc.querySelector('a[href="tel:0801"]').textContent, 'Call Then')
  })
  await t.test('a link wins, and a save that changed nothing is not called saved', async t => {
    const page = await open(t, 'programme=old')
    assert.equal(page.rows('Now').length, 0)
    await page.edit('Then')
    await page.set('title', 'Pastor'); await page.settle()
    assert.equal(page.dirty().at(-1), true, 'closing the form asks first')
    await page.submit()
    assert.ok(page.said.some(([kind, message]) => kind === 'error' && /Nothing was saved/.test(message)), JSON.stringify(page.said))
    assert.ok(!page.said.some(([kind]) => kind === 'success'))
    assert.ok(!('entourage_size' in page.writes().at(-1).row), 'an older entourage figure is left alone')
    await page.set('entourage_count', '5'); await page.submit()
    assert.equal(page.writes().at(-1).row.entourage_size, 5, 'a changed one goes to both columns')
  })
})
