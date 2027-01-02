// The default programme (lib/default-programme.ts, migration 20270102200000):
// with two programmes running, every screen that picks one for the officer
// lands on the default, and behaves as before when there is none.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

function compile(file, imports = {}) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: name => (name in imports ? imports[name] : require(name)), console })
  return mod.exports
}
const plain = value => JSON.parse(JSON.stringify(value))
const lib = compile('lib/default-programme.ts')
const TEENS = { id: 'teens', name: 'WOFBEC Teens', status: 'active', start_date: '2026-12-22', end_date: '2027-01-12' }
const MAIN = { id: 'main', name: 'WOFBEC', status: 'active', start_date: '2026-12-31', end_date: '2027-01-11' }
const NEXT = { id: 'next', name: 'Easter', status: 'planning', start_date: '2027-04-01', end_date: null }
const LIST = [TEENS, NEXT, MAIN] // newest created first, as the shared list comes

test('the default programme is looked at first; with none set, or one that is not in the list, the order is untouched', () => {
  assert.deepEqual(plain(lib.defaultFirst(LIST, 'main').map(p => p.id)), ['main', 'teens', 'next'])
  for (const none of [null, undefined, '', 'gone']) assert.deepEqual(plain(lib.defaultFirst(LIST, none).map(p => p.id)), ['teens', 'next', 'main'])
  assert.deepEqual(plain(lib.defaultFirst(null, 'main')), [])
  assert.equal(LIST[0].id, 'teens', 'the list given is not changed')
  // A screen's own rule then lands on it: "the first running one".
  assert.equal(lib.defaultFirst(LIST, 'main').find(p => p.status === 'active').id, 'main')
  assert.equal(lib.defaultFirst(LIST, 'next').find(p => p.status === 'active').id, 'teens', 'a default that is not running yet does not displace a running one')
})

test('screens that preselect only when one programme qualifies now take the default among several', () => {
  assert.equal(lib.onlyOrDefault([TEENS, MAIN], 'main').id, 'main')
  assert.equal(lib.onlyOrDefault([TEENS], 'main').id, 'teens', 'the only one still wins')
  assert.equal(lib.onlyOrDefault([TEENS, MAIN], null), undefined, 'no default: the officer chooses, as before')
  assert.equal(lib.onlyOrDefault([TEENS, NEXT], 'main'), undefined)
  const venues = [{ id: 'v1', program_id: 'teens' }, { id: 'v2', program_id: 'main' }, { id: 'v3', program_id: 'teens' }, { id: 'v4', program_id: 'main' }]
  assert.deepEqual(plain(lib.defaultProgrammeFirst(venues, 'main', v => v.program_id).map(v => v.id)), ['v2', 'v4', 'v1', 'v3'])
  assert.deepEqual(plain(lib.defaultProgrammeFirst(venues, null, v => v.program_id).map(v => v.id)), ['v1', 'v2', 'v3', 'v4'])
})

test('a failed or empty read means "no default", never an error', async () => {
  const client = answer => ({ from: () => ({ select: () => ({ maybeSingle: async () => answer }) }) })
  assert.equal(await lib.fetchDefaultProgrammeId(client({ data: { program_id: 'main' }, error: null })), 'main')
  assert.equal(await lib.fetchDefaultProgrammeId(client({ data: null, error: null })), null)
  assert.equal(await lib.fetchDefaultProgrammeId(client({ data: null, error: new Error('no such table') })), null)
  assert.equal(await lib.fetchDefaultProgrammeId({ from() { throw new Error('offline') } }), null)
})

test('the helpers behind the Food-is-Ready alarm, a new inspection, the Den and vendor feedback follow the default', () => {
  const welfare = compile('components/welfare/welfare-logic.ts')
  assert.equal(welfare.defaultAlarmTarget(LIST, 'main'), 'main')
  assert.equal(welfare.defaultAlarmTarget(LIST), 'teens')
  assert.equal(welfare.defaultAlarmTarget(LIST, 'next'), 'teens', 'never aimed at a programme that is not running')
  assert.equal(welfare.defaultAlarmTarget(undefined, 'main'), '')

  const source = name => fs.readFileSync(name, 'utf8')
  assert.match(source('components/compliance/post-logic.ts'), /running\.length === 1 \? running\[0\]\.id : running\.find\(\(programme\) => programme\.id === defaultId\)\?\.id \?\? ''/)
  assert.match(source('lib/den.ts'), /open\.length === 1 \? open\[0\]\.id : open\.find\(program => program\.id === defaultId\)\?\.id \?\? 'all'/)
  assert.match(source('components/recognition/recognition-logic.ts'), /byStart\.filter\(\(programme\) => programme\.id === defaultId\)/)
})

test('every screen that picks a programme for the officer reads the default', () => {
  const screens = [
    'components/theatre/VIPManagementPanel.tsx', 'components/eagles/AOArrivalTimeline.tsx', 'components/theatre/SeatArrangements.tsx',
    'components/theatre/DenChecklist.tsx', 'components/victor/VictorOperations.tsx', 'components/tango/DriversPanel.tsx',
    'app/(dashboard)/welfare/page.tsx', 'components/recognition/VendorFeedback.tsx', 'app/(dashboard)/echo/page.tsx',
    'app/(dashboard)/papas/PapasClient.tsx', 'components/papas/KnownPapaPicker.tsx', 'components/tango/FleetPicker.tsx',
    'components/units/UnitProgrammeTeam.tsx', 'components/compliance/ComplianceInspections.tsx', 'app/(dashboard)/den/DenClient.tsx',
    'app/(dashboard)/nests/NestsClient.tsx', 'components/echo/EOChecklist.tsx', 'app/(dashboard)/my-operations/page.tsx',
  ]
  for (const file of screens) {
    const source = fs.readFileSync(file, 'utf8')
    assert.match(source, /const appDefaultProgramme = useDefaultProgrammeId\(\)/, file)
    assert.ok(source.split('appDefaultProgramme').length > 2, `${file} uses it`)
  }
  assert.match(fs.readFileSync('app/(dashboard)/dashboard/page.tsx', 'utf8'), /defaultFirst\(\(programData \?\? \[\]\) as any\[\], defaultId\)\[0\]/)
  // The Den shows the same list read-only, for one programme, to its lead, sub-leads and members on the programme.
  assert.match(fs.readFileSync('components/den/DenVips.tsx', 'utf8'), /<VIPManagementPanel programId=\{programmeId\} \/>/)
  assert.match(fs.readFileSync('app/(dashboard)/den/DenClient.tsx', 'utf8'), /canSee=\{denUnit\.canCoordinate \|\| denUnit\.isCommand \|\| \(denUnit\.isMember && activeOnProgramme === true\)\}/)
  assert.match(fs.readFileSync('app/api/chat/rooms/route.ts', 'utf8'), /program\.id === defaultProgramId \? 0 : 1/)
  // The hook lives apart from the plain functions, so helpers and server code can use those without React.
  assert.doesNotMatch(fs.readFileSync('lib/default-programme.ts', 'utf8'), /^import /m)
})

test('only an admin sets the default programme; every active officer reads it', { skip: !PGlite }, async () => {
  const id = n => `73000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const ADMIN = id(1), OFFICER = id(2), INACTIVE = id(3), WOFBEC = id(50), TEENS_ID = id(51)
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user', true),'')::uuid $$;
    CREATE TABLE users(id uuid PRIMARY KEY, admin boolean DEFAULT false, is_active boolean DEFAULT true);
    CREATE TABLE programs(id uuid PRIMARY KEY);
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND is_active) $$;
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND admin) $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated;
    INSERT INTO users VALUES ('${ADMIN}', true, true), ('${OFFICER}', false, true), ('${INACTIVE}', false, false);
    INSERT INTO programs VALUES ('${WOFBEC}'), ('${TEENS_ID}');`)
  const migration = fs.readFileSync('supabase/migrations/20270102200000_default_programme.sql', 'utf8')
  await db.exec(migration)
  await db.exec(migration) // safe to run twice
  const as = async (user, sql, params = []) => {
    await db.query(`SELECT set_config('test.user', $1, false)`, [user])
    await db.exec('SET ROLE authenticated')
    try { return (await db.query(sql, params)).rows } finally { await db.exec('RESET ROLE') }
  }
  const read = async user => (await as(user, 'SELECT program_id FROM default_programme'))[0]?.program_id
  assert.equal(await read(OFFICER), null, 'nothing is the default until an admin says so')
  await as(ADMIN, 'SELECT set_default_programme($1)', [WOFBEC])
  assert.equal(await read(OFFICER), WOFBEC)
  assert.equal(await read(INACTIVE), undefined)
  await assert.rejects(as(OFFICER, 'SELECT set_default_programme($1)', [TEENS_ID]), /Only an admin/)
  await assert.rejects(as(OFFICER, 'UPDATE default_programme SET program_id = $1 WHERE singleton', [TEENS_ID]), /permission denied/)
  await assert.rejects(as(ADMIN, 'SELECT set_default_programme($1)', [id(99)]), /no longer exists/)
  assert.equal(await read(OFFICER), WOFBEC)
  // Deleting the programme clears the default instead of failing.
  await db.query('DELETE FROM programs WHERE id = $1', [WOFBEC])
  assert.equal(await read(OFFICER), null)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM default_programme')).rows[0].n, 1)
  await db.close()
})
