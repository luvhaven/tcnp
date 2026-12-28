const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

test('Tailwind config remains loadable in the Next.js ESM development process', () => {
  const source = fs.readFileSync('tailwind.config.ts', 'utf8')
  assert.match(source, /import tailwindcssAnimate from ['"]tailwindcss-animate['"]/)
  assert.doesNotMatch(source, /require\(['"]tailwindcss-animate['"]\)/)
})

test('sidebar uses the same current-user profile source as the header', () => {
  const source = fs.readFileSync('components/layout/sidebar.tsx', 'utf8')
  assert.match(source, /useCurrentUser\(\)/)
  assert.doesNotMatch(source, /\.select\(['"]role, oscar['"]\)/)
})

test('chat composer and actions have an accessible keyboard path', () => {
  const source = fs.readFileSync('components/chat/ChatSystem.tsx', 'utf8')
  assert.match(source, /aria-label=\{editingMessage \? 'Edit message' : 'Write a message'\}/)
  assert.match(source, /aria-label=\{editingMessage \? 'Save edited message' : 'Send message'\}/)
  assert.match(source, /event\.key === 'Enter' && !event\.shiftKey/)
  assert.match(source, /textareaRef\.current\??\.setSelectionRange/)
  assert.doesNotMatch(source, /inputRef\.current/)
})

test('nothing in the stylesheet loops, and it holds no stray text', () => {
  const source = fs.readFileSync('app/globals.css', 'utf8')
  assert.doesNotMatch(source, /\binfinite\b/)
  // Every animation named has its keyframes.
  const keyframes = new Set([...source.matchAll(/@keyframes ([\w-]+)/g)].map(match => match[1]))
  for (const [, name] of source.matchAll(/^\s*animation: ([\w-]+)/gm)) if (name !== 'none') assert.ok(keyframes.has(name), name)
  assert.doesNotMatch(source, /^pulse-slow tokens$/m)
  assert.doesNotMatch(source, /^user-select$/m)
})

test('officer directory service-role reads require an active platform administrator', () => {
  const source = fs.readFileSync('app/api/officers/list/route.ts', 'utf8')
  const guard = source.indexOf('!isPlatformAdministrator(caller.role, caller.has_admin_access)')
  const serviceRead = source.indexOf('const adminClient = createAdminClient()')
  assert.ok(guard >= 0 && serviceRead > guard)
  assert.match(source, /caller\.activation_status !== 'active'/)
  assert.match(source, /caller\.is_active === false/)
})

test('officer activation service-role writes require an active platform administrator', () => {
  const source = fs.readFileSync('app/api/officers/toggle-activation/route.ts', 'utf8')
  const accountGuard = source.indexOf("callerRow.activation_status !== 'active' || callerRow.is_active === false")
  const platformGuard = source.indexOf('!isPlatformAdministrator(callerRow.role, callerRow.has_admin_access)')
  const serviceWrite = source.indexOf('const adminClient = buildAdminClient()')
  assert.ok(accountGuard >= 0 && platformGuard > accountGuard && serviceWrite > platformGuard)
  assert.match(source, /\.select\('role, has_admin_access, activation_status, is_active'\)/)
})

test('elevated operational writes reject inactive sessions before using service credentials', () => {
  const protectedRoutes = [
    ['app/api/missions/request-availability/route.ts', "profile.activation_status !== 'active' || profile.is_active === false", "rpc('send_mission_availability_request'"],
    ['app/api/welfare/food-ready/route.ts', "profile.activation_status !== 'active' || profile.is_active === false", '.from(\'notifications\').insert'],
    ['app/api/journey-duty-officers/route.ts', "currentUser.activation_status !== 'active' || currentUser.is_active === false", "rpc('replace_journey_duty_officers'"],
    ['app/api/papas/[id]/role-update/route.ts', "userData.activation_status !== 'active' || userData.is_active === false", 'const adminClient = createAdminClient()'],
  ]
  for (const [path, guard, privilegedWrite] of protectedRoutes) {
    const source = fs.readFileSync(path, 'utf8')
    assert.ok(source.indexOf(guard) >= 0, `${path} must verify account activation`)
    assert.ok(source.indexOf(privilegedWrite) > source.indexOf(guard), `${path} must check activation before writing`)
  }
})

test('journey reminders are rate limited, active-account and assignment scoped, and idempotent', () => {
  const source = fs.readFileSync('app/api/notifications/journey-reminder/route.ts', 'utf8')
  assert.match(source, /checkRateLimit\(req, 'journey-reminder'/)
  assert.match(source, /rateLimit\(`journey-reminder-user:\$\{user\.id\}`/)
  assert.match(source, /profile\.activation_status !== 'active' \|\| profile\.is_active === false/)
  assert.match(source, /journey_duty_officers[\s\S]*?\.eq\('user_id', user\.id\)/)
  assert.match(source, /assigned_duty_officer_id === user\.id/)
  assert.match(source, /\.contains\('metadata', \{ reminder_key: type \}\)/)
  assert.match(source, /\(dep\|arr\):\(15\|5\)/)
})

test('public signup always creates a pending Viewer request regardless of submitted role', () => {
  const source = fs.readFileSync('app/api/auth/signup/route.ts', 'utf8')
  assert.match(source, /const \{ password, full_name, phone, oscar: custom_oscar, team \} = body/)
  assert.match(source, /const role = 'viewer'/)
  assert.match(source, /activation_status: 'pending'/)
  assert.match(source, /is_active: false/)
})

test('officer full-profile endpoint limits access to self or approved profile viewers', () => {
  const source = fs.readFileSync('app/api/officers/[id]/details/route.ts', 'utf8')
  const guard = source.indexOf('user.id !== id && !(await canViewOfficerFullProfile(supabase, user.id, caller))')
  const serviceRead = source.indexOf('const adminClient = createAdminClient()')
  assert.ok(guard >= 0 && serviceRead > guard)
  assert.match(source, /caller\.activation_status !== 'active'/)
  // Admin/Command by role, or the Welfare head by an active membership read with
  // the caller's own session. The Oscar text grants nothing.
  assert.match(source, /isCommandAuthority\(caller\.role, caller\.has_admin_access\)/)
  assert.match(source, /fetchActiveUnitMemberships\(sessionClient as any, userId\)/)
  assert.match(source, /unitAccess\(memberships, 'welfare'\)\.isHead/)
  assert.doesNotMatch(source, /caller\.oscar|has_admin_access, oscar|effectiveOscarRole/)
})

test('program officer roster is restricted to journey managers or program participants', () => {
  const source = fs.readFileSync('app/api/officers/by-program/route.ts', 'utf8')
  assert.match(source, /if \(!isAdmin\(caller\.role, caller\.has_admin_access\) && !await callerHeadsProgramme\(supabase, programId\)\)/)
  assert.match(source, /current_title_assignments[\s\S]*?user\.id/)
  assert.match(source, /mission_responses[\s\S]*?user\.id/)
  assert.match(source, /You are not assigned to this program/)
})

test('Command flight watch is active-account and Command/Admin gated', () => {
  const source = fs.readFileSync('app/api/flights/watch/route.ts', 'utf8')
  assert.match(source, /supabase\.auth\.getUser\(\)/)
  assert.match(source, /caller\.activation_status !== 'active'/)
  // Role only: the Oscar label is neither read nor passed.
  assert.match(source, /canAccessCommandCentre\(caller\.role, null, caller\.has_admin_access\)/)
  assert.doesNotMatch(source, /\.select\('[^']*oscar/)
  assert.match(source, /Cache-Control': 'private, no-store'/)
})

test('flight search does not read the Oscar label for Command access', () => {
  const source = fs.readFileSync('app/api/flights/route.ts', 'utf8')
  assert.match(source, /canAccessCommandCentre\(profile\.role, null, profile\.has_admin_access\)/)
  assert.doesNotMatch(source, /profile\.oscar|\.select\('[^']*oscar/)
})

test('OpenSky polling defaults to its anonymous free quota and supports OAuth refresh', () => {
  const source = fs.readFileSync('app/api/flights/watch/route.ts', 'utf8')
  assert.match(source, /ANONYMOUS_REFRESH_SECONDS = 15 \* 60/)
  assert.match(source, /AUTHENTICATED_REFRESH_SECONDS = 2 \* 60/)
  assert.match(source, /OPENSKY_CLIENT_ID/)
  assert.match(source, /OPENSKY_CLIENT_SECRET/)
})

test('dashboard global-sensitive view is limited to Command/Admin and rejected missions are excluded', () => {
  const source = fs.readFileSync('app/(dashboard)/dashboard/page.tsx', 'utf8')
  assert.match(source, /canViewGlobalDashboard = useMemo[\s\S]*?canAccessCommandCentre\(currentUser\.role, null, currentUser\.has_admin_access\)/)
  assert.doesNotMatch(source, /import \{[^}]*\bisAdmin\b/)
  assert.match(source, /if \(canViewGlobalDashboard\) \{[\s\S]*?setStats\(/)
  assert.match(source, /canViewGlobalDashboard && \(\s*<ErrorBoundary>/)
  assert.match(source, /row\.status === "rejected"/)
  assert.match(source, /myJourneysQuery\.not\("id", "in"/)
  assert.match(source, /select\(canViewGlobalDashboard \? "id, name, start_date, end_date" : "id"\)/)
})

test('dialogs escape clipped page containers and respect the dynamic viewport', () => {
  const dialog = fs.readFileSync('components/ui/dialog.tsx', 'utf8')
  const profile = fs.readFileSync('components/officers/OfficerProfileDialog.tsx', 'utf8')
  const directory = fs.readFileSync('components/welfare/WelfareOfficerDirectory.tsx', 'utf8')
  assert.match(dialog, /createPortal\([\s\S]*?document\.body/)
  assert.match(dialog, /max-h-\[calc\(100dvh-/)
  assert.match(dialog, /overflow-y-auto overscroll-contain/)
  // --app-h is 100dvh with 100vh before it, for phones that do not know dvh.
  assert.match(profile, /max-h-\[calc\(var\(--app-h\)-/)
  assert.match(profile, /min-h-0 flex-1[\s\S]*?overflow-y-auto/)
  // Four sections in one row that scrolls sideways; the row itself never shrinks or wraps (components/ui/tabs).
  assert.match(profile, /<TabsList aria-label="About this officer">/)
  // Every officer row opens the profile from a real button, which answers Enter and Space by itself.
  assert.equal(directory.match(/onOpen=\{\(\) => handleOpenOfficer\(o\)\}/g).length, 2)
  assert.match(fs.readFileSync('components/route/PageParts.tsx', 'utf8'), /<button type="button" onClick=\{onOpen\}/)
})

test('Victor access directory reserves card space for actions and supports keyboard activation', () => {
  const source = fs.readFileSync('components/theatre/VIPManagementPanel.tsx', 'utf8')
  // The buttons sit under the name now. Beside it, they left room for only a few letters on a phone.
  assert.doesNotMatch(source, /pr-20/)
  assert.doesNotMatch(source, /group-hover:opacity-100/, 'the buttons show on touch screens too')
  assert.match(source, /line-clamp-2 break-words font-semibold">\{vip\.full_name\}/)
  assert.match(source, /aria-label=\{`Edit access for \$\{vip\.full_name\}`\}/)
  assert.match(source, /aria-label=\{`Remove access for \$\{vip\.full_name\}`\}/)
  assert.match(source, /<button[\s\S]*?aria-label=\{`View access details for \$\{vip\.full_name\}`\}/)
  assert.match(source, /select\('id, name, status, created_at'\)/)
  assert.match(source, /staleTime: 5 \* 60_000/)
  assert.match(source, /queryKey: \['victor', 'vip-access', effectiveProgramId, theatreId\]/)
})

test('Victor page briefings only request role-visible Papa fields and do not refetch auth serially', () => {
  const source = fs.readFileSync('components/papas/PapaBriefingsSection.tsx', 'utf8')
  assert.match(source, /\.map\(\(field\) => field\.key\)/)
  assert.match(source, /\.select\(papaFields\.join\(', '\)\)/)
  assert.match(source, /queryKey: \['papa-briefings', providedUserId \|\| 'session-user', role\]/)
  assert.doesNotMatch(source, /passport_number/)
  assert.match(source, /if \(!userId\) \{/)
})

test('Alpha briefings never select a passport column; passports come from papa_private_details for allowed viewers only', () => {
  const fields = fs.readFileSync('lib/constants/papaBriefingFields.ts', 'utf8')
  assert.doesNotMatch(fields, /key: 'passport_number'/)
  const section = fs.readFileSync('components/papas/PapaBriefingsSection.tsx', 'utf8')
  assert.match(section, /fetchPapaPrivateDetailsBatch/)
  assert.match(section, /Boolean\(config\?\.showsPassport\) && canViewPapaPassport\(alpha\)/)
  const card = fs.readFileSync('components/papas/PapaBriefingCard.tsx', 'utf8')
  assert.doesNotMatch(card, /papa\[k\] = v/, 'saved edits overlay local state instead of mutating props')
})
