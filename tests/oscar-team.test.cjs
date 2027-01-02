// The team list on every Oscar's page, where Sub-Team Leads are chosen.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { screen, skip } = require('./command-dom.cjs')

const ada = { user_id: 'ada', full_name: 'Ada Obi', photo_url: null, access_level: 'head', set_by_leadership: false, can_change: false }
const bayo = { user_id: 'bayo', full_name: 'Bayo Ade', photo_url: null, access_level: 'member', set_by_leadership: false, can_change: true }
const chi = { user_id: 'chi', full_name: 'Chi Eze', photo_url: null, access_level: 'sub_lead', set_by_leadership: true, can_change: false }

/** A database whose oscar_team() answers `rows`, and which records appointments. */
function database(rows, { refusal } = {}) {
  const changes = []
  return {
    changes,
    answer(query) {
      if (query.table === 'rpc:oscar_team') return rows ? { data: rows, error: null } : { data: null, error: { code: 'PGRST202', message: 'missing' } }
      if (query.table === 'rpc:set_oscar_sub_lead') {
        changes.push(query)
        if (refusal) return { data: null, error: refusal }
        const level = rows.find(row => row.user_id === 'bayo')?.access_level === 'sub_lead' ? 'member' : 'sub_lead'
        rows = rows.map(row => row.user_id === 'bayo' ? { ...row, access_level: level } : row)
        return { data: level, error: null }
      }
      if (query.table === 'rpc:oscar_sub_leads') {
        return rows ? { data: rows.filter(row => row.access_level === 'sub_lead').map(row => ({ ...row, unit_slug: 'alpha', unit_name: 'Alpha' })), error: null } : { data: null, error: { code: 'PGRST202', message: 'missing' } }
      }
      return { data: [], error: null }
    },
  }
}

test('every Oscar page shows its team, with its own unit', () => {
  const pages = {
    alpha: 'app/(dashboard)/alpha/page.tsx', compliance: 'app/(dashboard)/compliance/page.tsx', november_nest: 'app/(dashboard)/nests/NestsClient.tsx',
    serial: 'app/(dashboard)/serial/page.tsx', training: 'app/(dashboard)/training/page.tsx', victor: 'app/(dashboard)/victor/TheatresClient.tsx',
    welfare: 'app/(dashboard)/welfare/page.tsx', tango: 'components/tango/TangoOperations.tsx', command: 'app/(dashboard)/command/page.tsx',
  }
  for (const [slug, file] of Object.entries(pages)) assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`<UnitTeam unitSlug="${slug}"`), file)
  assert.match(fs.readFileSync('components/den/DenTeam.tsx', 'utf8'), /useOscarTeam\(DEN_UNIT_SLUG\)/)
})

test('a sub-lead is chosen with one tap, only where the database allows it', { skip }, async t => {
  const db = database([ada, chi, bayo])
  const page = await screen(t, { user: { id: 'ada' }, answer: db.answer })
  await page.show('components/units/UnitTeam.tsx', { unitSlug: 'alpha' })
  assert.match(page.text(), /Ada ObiTeam Lead/)
  assert.match(page.text(), /Chi EzeSub-Team LeadSet by leadership/)
  assert.equal(page.has('Make Ada Obi a Sub-Team Lead'), false)
  assert.equal(page.has('Remove Chi Eze as Sub-Team Lead'), false, 'the database said no')
  await page.click(page.button('Make Bayo Ade a Sub-Team Lead'))
  assert.equal(db.changes.length, 1)
  assert.deepEqual(page.toasts.map(([kind, title]) => [kind, title]), [['success', 'Bayo Ade is now a Sub-Team Lead']])
  assert.equal(page.has('Remove Bayo Ade as Sub-Team Lead'), true, 'the list is read again')
  await page.click(page.button('Remove Bayo Ade as Sub-Team Lead'))
  assert.equal(db.changes.length, 2)
  assert.deepEqual(page.toasts[1].slice(0, 2), ['success', 'Bayo Ade is no longer a Sub-Team Lead'])
  assert.equal(page.has('Make Bayo Ade a Sub-Team Lead'), true)
})

test("a Team Lead removes a sub-lead leadership appointed, when the database allows it", { skip }, async t => {
  const db = database([ada, { ...chi, can_change: true }])
  const page = await screen(t, { user: { id: 'ada' }, answer: db.answer })
  await page.show('components/units/UnitTeam.tsx', { unitSlug: 'alpha' })
  assert.match(page.text(), /Chi EzeSub-Team LeadSet by leadership/)
  assert.equal(page.button('Remove Chi Eze as Sub-Team Lead').textContent, 'Remove sub-lead')
})

test('the Programmes page lists every Sub-Team Lead for leadership and the HOP, who remove one after confirming', { skip }, async t => {
  const db = database([ada, chi, { ...bayo, access_level: 'sub_lead' }])
  const page = await screen(t, { user: { id: 'hop' }, answer: db.answer })
  await page.show('components/programs/SubTeamLeadsDialog.tsx', { program: { id: 'p1', name: 'Retreat' }, onClose() {} })
  assert.match(page.text(), /Every Sub-Team Lead is on Retreat/)
  assert.match(page.text(), /Chi EzeAlpha · Set by leadership/)
  assert.equal(page.has('Remove Ada Obi as Sub-Team Lead of Alpha'), false, 'a Team Lead is not listed')
  await page.click(page.button('Remove Bayo Ade as Sub-Team Lead of Alpha'))
  assert.equal(db.changes.length, 0, 'nothing before the confirmation')
  await page.click(page.button('Remove'))
  assert.equal(db.changes.length, 1)
  assert.deepEqual(page.toasts.map(([kind, title]) => [kind, title]), [['success', 'Bayo Ade is no longer a Sub-Team Lead']])
  assert.equal(page.has('Remove Bayo Ade as Sub-Team Lead of Alpha'), false, 'the list is read again')
})

test('the Sub-Team Leads list is offered on open programmes to leadership and the programme\'s HOP', () => {
  const page = fs.readFileSync('app/(dashboard)/programs/ProgramsClient.tsx', 'utf8')
  assert.match(page, /const canRemoveSubLeads = canAddOfficers \|\| currentUser\?\.role === 'head_of_command'/)
  assert.match(page, /const showSubLeads = \(canRemoveSubLeads \|\| heads\) && \['planning', 'active'\]\.includes\(program\.status\)/)
  // In the menu on every screen size, so the menu button shows for it.
  assert.match(page, /\$\{canExport \|\| showSubLeads \? '' : 'sm:hidden'\}/)
  assert.match(page, /\{showSubLeads && \(\s*<DropdownMenuItem onSelect=\{\(\) => setSubLeadsFor\(/)
})

test('a refusal is said as written', { skip }, async t => {
  const db = database([ada, bayo], { refusal: { code: '42501', message: "Leadership has decided this officer's level" } })
  const page = await screen(t, { user: { id: 'ada' }, answer: db.answer })
  await page.show('components/units/UnitTeam.tsx', { unitSlug: 'alpha' })
  await page.click(page.button('Make Bayo Ade a Sub-Team Lead'))
  assert.equal(page.toasts[0][0], 'error')
  assert.match(JSON.stringify(page.toasts[0]), /Leadership has decided/)
})

test('nothing is shown while the database cannot answer yet', { skip }, async t => {
  const page = await screen(t, { user: { id: 'ada' }, answer: database(null).answer })
  await page.show('components/units/UnitTeam.tsx', { unitSlug: 'alpha' })
  assert.equal(page.text(), '')
})

test('the Den list follows the database when it answers, and works as before when it does not', { skip }, async t => {
  const people = [ada, chi, bayo].map(row => ({ id: row.user_id, full_name: row.full_name, role: 'noscar_den', oscar: 'November (Den)', is_active: true, activation_status: 'active' }))
  const den = (rows, canManage) => {
    const db = database(rows), updates = []
    const answer = query => {
      if (query.table === 'units') return { data: { id: 'den' }, error: null }
      if (query.table === 'unit_memberships') {
        if (query.calls.some(([name]) => name === 'update')) { updates.push(query); return { data: [{ id: 'm' }], error: null } }
        return { data: [ada, chi, bayo].map(row => ({ id: `m-${row.user_id}`, user_id: row.user_id, access_level: row.access_level })), error: null }
      }
      return query.table === 'users' ? { data: people, error: null } : db.answer(query)
    }
    return { db, updates, answer, props: { canManage, onOpenProfile() {} } }
  }
  await t.test('Head of Command, who does not manage the Den', async t => {
    const world = den([ada, chi, bayo], false)
    const page = await screen(t, { user: { id: 'hoc' }, answer: world.answer })
    await page.show('components/den/DenTeam.tsx', world.props)
    assert.match(page.text(), /Set by leadership/)
    assert.equal([...page.window.document.querySelectorAll('button')].filter(node => /^Make /.test(node.textContent)).length, 1)
    await page.click(page.button('Make sub-lead'))
    assert.deepEqual([world.db.changes.length, world.updates.length], [1, 0])
  })
  await t.test('before the migration', async t => {
    const world = den(null, true)
    const page = await screen(t, { user: { id: 'ada' }, answer: world.answer })
    await page.show('components/den/DenTeam.tsx', world.props)
    await page.click(page.button('Make sub-lead'))
    assert.deepEqual([world.db.changes.length, world.updates.length], [0, 1])
  })
})
