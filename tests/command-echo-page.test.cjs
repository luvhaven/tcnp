const test = require('node:test')
const assert = require('node:assert/strict')
const { screen, called, skip } = require('./command-dom.cjs')

const item = { id: 'mic-1', name: 'Shure SM58', type: 'microphone', subtype: null, quantity: 2, status: 'available', program_id: null, serial_number: null, location: null, additional_info: null, created_at: '2026-12-01T08:00:00Z', programs: null }

async function echo(t, { programmeStatus = 'active', isMember = true, canCoordinate = false, granted = true, address = '/echo' } = {}) {
  const user = { id: 'echo-1', role: 'echo_oscar', has_admin_access: false }
  const page = await screen(t, {
    user, address,
    answer: query => ({
      data: query.table === 'equipment' ? [item]
        : query.table === 'current_title_assignments' ? [{ program_id: 'programme-1' }]
          : query.table === 'rpc:can_work_unit_programme' ? granted
            : called(query, 'maybeSingle') ? null : [],
      error: null,
    }),
    mocks: {
      '@/hooks/useUnitAccess': { useUnitAccess: () => ({ currentUser: user, isMember, canCoordinate, canManage: canCoordinate, isLoading: false, loadFailed: false }) },
      '@/lib/use-programmes': {
        useProgrammes: () => ({ programmes: [{ id: 'programme-1', name: 'Convention', status: programmeStatus }], isLoading: false }),
        isOpenProgramme: programme => ['planning', 'active'].includes(programme.status),
      },
      '@/components/echo/EchoBriefings': { __esModule: true, default: () => null },
      '@/components/units/UnitTasks': { UnitTasks: () => null },
      '@/components/units/UnitProgrammeTeam': { UnitProgrammeTeam: () => null },
    },
  })
  await page.show('app/(dashboard)/echo/page.tsx')
  const selected = [...page.window.document.querySelectorAll('[role="tablist"][aria-label="Echo sections"] [role="tab"]')].find(tab => tab.getAttribute('aria-selected') === 'true')
  return { page, selected: selected?.textContent.trim() }
}

test('an Echo officer on an open programme starts at the pre-op check', { skip }, async t => {
  const { page, selected } = await echo(t)
  assert.equal(selected, 'Pre-op')
  assert.match(page.text(), /Not checked today/)
})

test('an officer still waiting for Echo access on the programme can read the inventory but not change it', { skip }, async t => {
  const { page } = await echo(t, { granted: false, address: '/echo?tab=equipment' })
  assert.match(page.text(), /Shure SM58/)
  for (const name of ['Edit Shure SM58', 'Delete Shure SM58', 'More for Shure SM58', 'Status of Shure SM58']) assert.equal(page.has(name), false, name)
})

test('with no open programme the page opens on the inventory', { skip }, async t => {
  const { page, selected } = await echo(t, { programmeStatus: 'completed' })
  assert.equal(selected, 'Equipment')
  assert.match(page.text(), /Shure SM58/)
})

test('a link to the equipment tab still opens it', { skip }, async t => {
  const { page, selected } = await echo(t, { address: '/echo?tab=equipment' })
  assert.equal(selected, 'Equipment')
  assert.match(page.text(), /Shure SM58/)
})

test('a look at the inventory keeps the ticks made so far', { skip }, async t => {
  const { page } = await echo(t)
  const ticked = () => page.window.document.querySelectorAll('[role="checkbox"][aria-checked="true"]').length
  await page.click(page.window.document.querySelector('[role="checkbox"]'))
  assert.equal(ticked(), 1)
  const open = async name => {
    const tab = [...page.window.document.querySelectorAll('[role="tab"]')].find(node => node.textContent.trim() === name)
    await page.act(async () => tab.dispatchEvent(new page.window.MouseEvent('mousedown', { bubbles: true, button: 0 })))
    await page.settle()
  }
  await open('Equipment')
  assert.match(page.text(), /Shure SM58/)
  await open('Pre-op')
  assert.equal(ticked(), 1)
})

test('an Echo lead changes the status on the row, with edit and delete in its menu', { skip }, async t => {
  const { page } = await echo(t, { granted: true, canCoordinate: true, address: '/echo?tab=equipment' })
  assert.ok(page.has('Status of Shure SM58'))
  assert.ok(page.has('More for Shure SM58'))
  assert.ok(page.has('Add equipment'))
})
