const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

test('officers are added to a programme through the route the availability roster assigns with', () => {
  const dialog = read('components/programs/AddProgramOfficersDialog.tsx')
  assert.match(dialog, /fetch\("\/api\/admin\/bulk-assign-program", \{\s*method: "POST"/)
  assert.match(dialog, /body: JSON\.stringify\(\{ officer_ids: picked\.map\(officer => officer\.id\), program_id: program\.id \}\)/)
  // No availability request is involved.
  assert.doesNotMatch(dialog, /request-availability|mission_requests|send_mission_availability_request/)
  // Officers who could not be added stay ticked so the administrator can retry them.
  assert.match(dialog, /setPicked\(current => current\.filter\(officer => failed\.has\(officer\.id\)\)\)/)
})

test('officers already assigned are left out of the list; a "yes" alone does not count as assigned', () => {
  const dialog = read('components/programs/AddProgramOfficersDialog.tsx')
  assert.match(dialog, /const assigned = onProgramme\.filter\(officer => !officer\.is_available_only\)/)
  assert.match(dialog, /exclude=\{assigned\.map\(officer => officer\.id\)\}/)
})

test('the list shows every officer, not the first 30', () => {
  assert.match(read('components/programs/AddProgramOfficersDialog.tsx'), /<OfficerPicker[\s\S]{0,300}showAll\s*\/>/)
  const picker = read('components/platform/OfficerPicker.tsx')
  assert.match(picker, /\.slice\(0, showAll \? undefined : 30\)/)
  // Other users of the picker keep the short list.
  assert.match(picker, /showAll = false,/)
})

test('the Programmes page offers Add officers to platform administrators, on programmes that can take officers', () => {
  const page = read('app/(dashboard)/programs/ProgramsClient.tsx')
  assert.match(page, /const canAddOfficers = isPlatformAdministrator\(currentUser\?\.role, currentUser\?\.has_admin_access\)/)
  assert.match(page, /const showAddOfficers = canAddOfficers && \['planning', 'active'\]\.includes\(program\.status\)/)
  // One button on wide screens and the same action in the phone menu.
  assert.equal((page.match(/setAddOfficersTo\(\{ id: program\.id, name: program\.name \}\)/g) || []).length, 2)
  assert.match(page, /hasOverflowActions = hasLifecycleStep \|\| showAvailability \|\| showAddOfficers \|\| canManagePrograms/)
  // The routes behind it apply the same rule, so nobody is offered a button that refuses them.
  assert.match(read('app/api/admin/bulk-assign-program/route.ts'), /!isPlatformAdministrator\(role, currentUser\?\.has_admin_access\)/)
  assert.match(read('app/api/officers/list/route.ts'), /!isPlatformAdministrator\(caller\.role, caller\.has_admin_access\)/)
})

test('an officer added by hand is offered as Duty Officer when a journey is planned', () => {
  // The route assigns a programme title...
  const assign = read('app/api/admin/bulk-assign-program/route.ts')
  assert.match(assign, /rpc\('assign_title', \{\s*p_user_id: u\.id,\s*p_title_code: titleCode,\s*p_program_id: program_id \|\| null,/)
  // ...the programme's officer list is everyone with an active title on it, plus anyone who said yes...
  const roster = read('app/api/officers/by-program/route.ts')
  assert.match(roster, /\.from\('current_title_assignments'\)\s*\.select\('user_id, full_name, title_name, title_code, unit'\)\s*\.eq\('program_id', programId\)\s*\.eq\('is_active', true\)/)
  assert.match(roster, /\.\.\.assignments\.map\(\(a: any\) => a\.user_id\)\.filter\(Boolean\),\s*\.\.\.availableUserIds,/)
  // ...and that list is what the journey form hands to the Duty Officer picker.
  const journeys = read('app/(dashboard)/journeys/JourneysClient.tsx')
  assert.match(journeys, /fetch\(`\/api\/officers\/by-program\?program_id=\$\{formData\.program_id\}`\)/)
  assert.match(journeys, /<DutyOfficerPicker[\s\S]{0,400}officers=\{programOfficers\}/)
})
