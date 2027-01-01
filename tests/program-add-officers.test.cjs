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

test('officers already assigned stay in the list with an Added badge; a "yes" alone does not count as assigned', () => {
  const dialog = read('components/programs/AddProgramOfficersDialog.tsx')
  assert.match(dialog, /const assigned = useMemo\(\(\) => onProgramme\.filter\(officer => !officer\.is_available_only\), \[onProgramme\]\)/)
  assert.match(dialog, /const added = useMemo\(\(\) => new Map\(assigned\.map\(officer => \[officer\.id, "Added"\]\)\), \[assigned\]\)/)
  assert.match(dialog, /marked=\{added\}/)
  // Nobody is hidden from this list.
  assert.doesNotMatch(dialog, /exclude=/)
  // A badged officer is a plain row, not a tick box, so they cannot be added twice.
  const picker = read('components/platform/OfficerPicker.tsx')
  assert.match(picker, /const badge = marked\?\.get\(officer\.id\) \?\? \(officer\.status === 'inactive' \? 'Deactivated' : null\)/)
  assert.match(picker, /if \(badge\) \{[\s\S]{0,200}return \(\s*<div key=\{officer\.id\}/)
})

test('the list shows every officer: no cap of 30, and officers who are not active are listed too', () => {
  assert.match(read('components/programs/AddProgramOfficersDialog.tsx'), /<OfficerPicker[\s\S]{0,300}showAll\s*everyone\s*\/>/)
  const picker = read('components/platform/OfficerPicker.tsx')
  assert.match(picker, /\.slice\(0, showAll \? undefined : 30\)/)
  assert.match(picker, /\.filter\(officer => everyone \|\| officer\.status === 'active'\)/)
  // Other users of the picker keep the short list of active officers, from their own cache entry.
  assert.match(picker, /showAll = false, everyone = false, marked,/)
  assert.match(picker, /queryKey: everyone \? \['officers-for-picker', 'everyone'\] : \['active-officers-for-picker'\]/)
  // The route behind Add skips deactivated officers, so the list does not offer them a tick box.
  assert.match(read('app/api/admin/bulk-assign-program/route.ts'), /const mappedUsers = loadedUsers\.filter\(\(u: any\) => isActive\(u\) \|\| \(platformAdministrator && isPending\(u\)\)\)/)
})

test('the programmes page offers Add officers to platform administrators and the programme\'s HOP, on programmes that can take officers', () => {
  const page = read('app/(dashboard)/programs/ProgramsClient.tsx')
  assert.match(page, /const canAddOfficers = isPlatformAdministrator\(currentUser\?\.role, currentUser\?\.has_admin_access\)/)
  assert.match(page, /const showAddOfficers = \(canAddOfficers \|\| heads\) && \['planning', 'active'\]\.includes\(program\.status\)/)
  // One button in the programme's panel, on every screen, and never inside its menu.
  assert.equal((page.match(/setAddOfficersTo\(\{ id: program\.id, name: program\.name \}\)/g) || []).length, 1)
  assert.match(page, /\{showAddOfficers && \(\s*<Button [^{]*?onClick=\{\(\) => setAddOfficersTo/)
  // Everything left in the menu has a rule of its own, and an empty menu is not drawn.
  assert.match(page, /hasOverflowActions = canExport \|\| showAvailability \|\| canDeletePrograms/)
  // The routes behind it apply the same rule, so nobody is offered a button that refuses them.
  const assign = read('app/api/admin/bulk-assign-program/route.ts')
  assert.match(assign, /const platformAdministrator = isPlatformAdministrator\(role, currentUser\?\.has_admin_access\)/)
  assert.match(assign, /!platformAdministrator && !await callerHeadsProgramme\(supabase, program_id\)/)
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
