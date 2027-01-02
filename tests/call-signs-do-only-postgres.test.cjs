const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `62000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const migration = name => fs.readFileSync(`supabase/migrations/${name}`, 'utf8')
const read = file => fs.readFileSync(file, 'utf8')
const FIX = '20270102130000_call_signs_duty_officer_only.sql'
const DO = id(1), SECOND_DO = id(2), COMMAND = id(3), ADMIN = id(4), ALPHA_HEAD = id(5), NEST_ON_TEAM = id(6)
const NEST_OFF_TEAM = id(7), VICTOR_HEAD = id(8), DECLINED_DO = id(9), INACTIVE_ADMIN = id(20), QA_DO = id(21), QA_COMMAND = id(22)
const PROGRAMME = id(50), PAPA = id(51), LEGACY_LEAD = id(23), OUTSIDER = id(24), DO_WHO_IS_ADMIN = id(25)

const SCHEMA = `CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
  CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
  CREATE TYPE user_role AS ENUM('viewer','delta_oscar','command','admin');
  CREATE TYPE notification_channel AS ENUM('email','sms','push','whatsapp');
  CREATE TYPE incident_severity AS ENUM('low','medium','high','critical');
  CREATE TYPE journey_status AS ENUM('planned','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
  CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
  CREATE TABLE users(id uuid PRIMARY KEY, full_name text, email text, role user_role, has_admin_access boolean DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
  CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id=auth.uid() AND role::text = ANY(roles)) $$;
  CREATE TABLE papas(id uuid PRIMARY KEY, title text, full_name text);
  CREATE TABLE journeys(id uuid PRIMARY KEY,status journey_status,is_deleted boolean DEFAULT false,papa_id uuid,program_id uuid,origin text,destination text,journey_type text,
    assigned_theatre_id uuid,assigned_nest_id uuid,assigned_eagle_square_id uuid,do_return_destination text,do_travel_started_at timestamptz,
    assigned_duty_officer_id uuid,updated_at timestamptz,status_updated_at timestamptz);
  CREATE TABLE journey_duty_officers(journey_id uuid,user_id uuid,status text);
  CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,event_type call_sign NOT NULL,triggered_by uuid,created_at timestamptz DEFAULT now());
  CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,type text,severity incident_severity,description text,status text,reported_by uuid,created_by uuid,created_at timestamptz DEFAULT now());
  CREATE TABLE units(id uuid PRIMARY KEY,slug text,is_active boolean DEFAULT true);
  CREATE TABLE unit_memberships(unit_id uuid,user_id uuid,access_level text,status text DEFAULT 'active');
  CREATE TABLE current_title_assignments(user_id uuid,program_id uuid,is_active boolean);
  CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,title text NOT NULL,message text NOT NULL,type text NOT NULL,channel notification_channel NOT NULL,journey_id uuid,metadata jsonb,created_at timestamptz DEFAULT now());
  CREATE FUNCTION can_confirm_do_duty(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM journey_duty_officers o WHERE o.journey_id=target AND o.user_id=auth.uid() AND coalesce(o.status,'acknowledged')='acknowledged') $$;
  INSERT INTO users(id,full_name,email,role,has_admin_access,is_active) VALUES
    ('${DO}','Ada Officer','ada@example.org','delta_oscar',false,true),('${SECOND_DO}','Bayo Officer','bayo@example.org','delta_oscar',false,true),
    ('${COMMAND}','Chidi Command','chidi@example.org','command',false,true),('${ADMIN}','Dupe Admin','dupe@example.org','viewer',true,true),
    ('${ALPHA_HEAD}','Efe Alpha','efe@example.org','viewer',false,true),('${NEST_ON_TEAM}','Femi Nest','femi@example.org','viewer',false,true),
    ('${NEST_OFF_TEAM}','Gozi Nest','gozi@example.org','viewer',false,true),('${VICTOR_HEAD}','Hauwa Victor',null,'viewer',false,true),
    ('${DECLINED_DO}','Ife Officer','ife@example.org','delta_oscar',false,true),('${INACTIVE_ADMIN}','Jide Gone','jide@example.org','admin',true,false),
    ('${QA_DO}','QA Officer','do@TCNP-QA.test','delta_oscar',false,true),('${QA_COMMAND}','QA Command','command@tcnp-qa.test','command',false,true);
  INSERT INTO papas VALUES('${PAPA}','Pastor','Test Papa');
  INSERT INTO units VALUES('${id(60)}','alpha',true),('${id(61)}','november_nest',true),('${id(62)}','victor',true);
  INSERT INTO unit_memberships VALUES('${id(60)}','${ALPHA_HEAD}','head'),('${id(61)}','${NEST_ON_TEAM}','member'),('${id(61)}','${NEST_OFF_TEAM}','member'),('${id(62)}','${VICTOR_HEAD}','head');
  INSERT INTO current_title_assignments VALUES('${NEST_ON_TEAM}','${PROGRAMME}',true),('${NEST_OFF_TEAM}','${PROGRAMME}',false);
  SELECT set_config('test.user','${DO}',false);`

test('PostgreSQL takes a call sign only from the journey\'s duty officer; Command keeps Broken Arrow', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(SCHEMA)
  await db.exec(`INSERT INTO users(id,full_name,email,role) VALUES('${LEGACY_LEAD}','Kola Lead','kola@example.org','delta_oscar'),('${OUTSIDER}','Lara Other','lara@example.org','delta_oscar'),('${DO_WHO_IS_ADMIN}','Musa Both','musa@example.org','admin')`)
  for (const file of ['20261206120000_journey_report_receipts.sql', '20261206130000_journey_report_undo.sql', '20261206140000_recorded_sitreps.sql', '20261206150000_emergency_acknowledgement.sql', '20261220120000_vanguard_and_arrived.sql', '20261222120000_offline_reports_and_emergency_alerts.sql']) {
    await db.exec(migration(file))
  }
  await db.exec(migration(FIX)); await db.exec(migration(FIX)) // applying twice is harmless
  let next = 1000, journeys = 100
  const as = user => db.exec(`SELECT set_config('test.user','${user}',false)`)
  const journey = async (columns = {}) => {
    const row = { id: id(journeys++), status: 'planned', papa_id: PAPA, program_id: PROGRAMME, origin: 'Eagle Square', destination: 'Nest', status_updated_at: new Date(Date.now() - 3_600_000).toISOString(), ...columns }
    const keys = Object.keys(row)
    await db.query(`INSERT INTO journeys(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
    await db.query(`INSERT INTO journey_duty_officers VALUES($1,$2,'acknowledged'),($1,$3,'pending'),($1,$4,'rejected'),($1,$5,'acknowledged')`, [row.id, DO, SECOND_DO, DECLINED_DO, DO_WHO_IS_ADMIN])
    return row.id
  }
  const send = async (trip, sign, extra = '') => (await db.query(`SELECT report_journey_call_sign('${id(next++)}','${trip}','${sign}'${extra}) AS r`)).rows[0].r
  const refused = (trip, sign, extra = '') => assert.rejects(send(trip, sign, extra), error => error.code === '42501' && /duty officer/.test(error.message))
  const status = async trip => (await db.query('SELECT status::text AS s FROM journeys WHERE id=$1', [trip])).rows[0].s
  const events = async trip => (await db.query('SELECT count(*)::int AS n FROM journey_events WHERE journey_id=$1', [trip])).rows[0].n

  await t.test('Command and an administrator cannot move a journey, by any call sign, live or replayed', async () => {
    const trip = await journey()
    for (const who of [COMMAND, ADMIN]) {
      await as(who)
      for (const sign of ['first_course', 'cocktail', 'chapman', 'dessert', 'blue_cocktail', 'red_cocktail', 're_order', 'vanguard', 'arrived']) await refused(trip, sign)
      await refused(trip, 'cocktail', `,null,true,now() - interval '5 minutes',now()`)
    }
    assert.equal(await status(trip), 'planned')
    assert.equal(await events(trip), 0, 'nothing reached the timeline')
  })

  await t.test('the duty officer who accepted it still sends every call sign', async () => {
    const trip = await journey()
    await as(DO)
    assert.equal((await send(trip, 'vanguard')).status_changed, false)
    for (const sign of ['cocktail', 'first_course', 'chapman', 'dessert']) assert.equal((await send(trip, sign)).status, sign)
    assert.equal((await send(trip, 'red_cocktail')).status_changed, false)
    assert.equal(await events(trip), 6)
  })

  await t.test('an administrator who is on the duty team sends call signs as its duty officer', async () => {
    const trip = await journey()
    await as(DO_WHO_IS_ADMIN)
    assert.equal((await send(trip, 'cocktail')).status, 'cocktail')
  })

  await t.test('a lead from before teams were recorded still can; once he has a team row, it decides', async () => {
    const trip = await journey({ assigned_duty_officer_id: LEGACY_LEAD })
    await as(LEGACY_LEAD)
    assert.equal((await send(trip, 'cocktail')).status, 'cocktail')
    await db.query(`INSERT INTO journey_duty_officers VALUES($1,$2,'pending')`, [trip, LEGACY_LEAD])
    await refused(trip, 'first_course')
  })

  await t.test('pending, declined and unrelated officers are refused, Broken Arrow included', async () => {
    const trip = await journey()
    for (const who of [SECOND_DO, DECLINED_DO, OUTSIDER]) {
      await as(who)
      await refused(trip, 'cocktail')
      await refused(trip, 'broken_arrow')
    }
    assert.equal(await status(trip), 'planned')
  })

  await t.test('Command can still declare Broken Arrow, and still undo a report', async () => {
    const trip = await journey()
    await as(DO)
    const sent = await send(trip, 'cocktail')
    await as(COMMAND)
    const undone = (await db.query(`SELECT undo_journey_report('${sent.report_id}') AS r`)).rows[0].r
    assert.equal(undone.restored_status, 'planned')
    assert.equal(await status(trip), 'planned')
    const alarm = await send(trip, 'broken_arrow', `,'Officer phoned it in'`)
    assert.equal(alarm.status, 'broken_arrow')
    assert.ok(alarm.incident_id)
    // The Cheetah moving again is a movement: the duty officer reports it.
    await refused(trip, 'cocktail')
    await as(DO)
    assert.equal((await send(trip, 'cocktail')).status, 'cocktail')
  })
})

test('the Journeys page offers movements only to the journey\'s duty officer', () => {
  const ts = require('typescript'), vm = require('node:vm')
  const load = file => {
    const loaded = { exports: {} }
    const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
    vm.runInNewContext(code, { module: loaded, exports: loaded.exports, require: name => name.startsWith('@/') ? load(name.slice(2) + '.ts') : require(name) })
    return loaded.exports
  }
  const { callSignsFor, availableCallSigns } = load('components/journeys/next-call-sign.ts')
  const plain = value => JSON.parse(JSON.stringify(value))
  const trip = { status: 'planned', papa_id: 'p', origin: 'Eagle Square', destination: 'Nest', journey_type: 'airport_to_nest_to_theatre' }
  assert.deepEqual(plain(callSignsFor(trip, true)), plain(availableCallSigns(trip)))
  assert.ok(callSignsFor(trip, true).includes('cocktail'))
  for (const state of ['planned', 'first_course', 'cocktail', 'chapman', 'dessert']) {
    assert.deepEqual(plain(callSignsFor({ ...trip, status: state }, false)), ['broken_arrow', 'cancelled'], state)
  }
  // After a Broken Arrow, "moving again" is Cocktail: not Command's to send.
  assert.deepEqual(plain(callSignsFor({ ...trip, status: 'broken_arrow' }, false)), ['cancelled'])
  // A journey with no Papa is closed by whoever manages it.
  assert.ok(callSignsFor({ ...trip, papa_id: null, status: 'dessert' }, false).includes('completed'))

  const page = read('app/(dashboard)/journeys/JourneysClient.tsx')
  assert.match(page, /callSignsFor\(callSignJourney, isSelectedJourneyDutyOfficer\)/)
  assert.doesNotMatch(page, /availableCallSigns\(/, 'the page never lists call signs without asking who is looking')
  // The send itself refuses too, whatever the dialog showed.
  assert.match(page, /if \(MOVEMENT_CALL_SIGNS\.includes\(newStatus\) && !isDutyOfficerOf\(journey, resolvedUserId\)\) \{\s+toast\.error/)
  // A pending or declined officer is not yet its duty officer.
  assert.match(page, /if \(own\) return \(own\.status \?\? 'acknowledged'\) === 'acknowledged'/)
})
