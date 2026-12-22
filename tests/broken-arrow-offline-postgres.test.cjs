const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `61000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const migration = name => fs.readFileSync(`supabase/migrations/${name}`, 'utf8')
const FIX = '20261222120000_offline_reports_and_emergency_alerts.sql'
const DO = id(1), SECOND_DO = id(2), COMMAND = id(3), ADMIN = id(4), ALPHA_HEAD = id(5), NEST_ON_TEAM = id(6)
const NEST_OFF_TEAM = id(7), VICTOR_HEAD = id(8), DECLINED_DO = id(9), INACTIVE_ADMIN = id(20), QA_DO = id(21), QA_COMMAND = id(22)
const PROGRAMME = id(50), PAPA = id(51)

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

async function open(t, { fixed = true } = {}) {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(SCHEMA)
  for (const file of ['20261206120000_journey_report_receipts.sql', '20261206130000_journey_report_undo.sql', '20261206140000_recorded_sitreps.sql', '20261206150000_emergency_acknowledgement.sql', '20261220120000_vanguard_and_arrived.sql']) {
    await db.exec(migration(file))
  }
  if (fixed) { await db.exec(migration(FIX)); await db.exec(migration(FIX)) } // applying twice is harmless
  let next = 1000, journeys = 100
  const h = {
    db,
    as: user => db.exec(`SELECT set_config('test.user','${user}',false)`),
    journey: async (columns = {}) => {
      const row = { id: id(journeys++), status: 'planned', papa_id: PAPA, program_id: PROGRAMME, origin: 'Nest', destination: 'Theatre', status_updated_at: new Date(Date.now() - 3_600_000).toISOString(), ...columns }
      const keys = Object.keys(row)
      await db.query(`INSERT INTO journeys(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
      await db.query(`INSERT INTO journey_duty_officers VALUES($1,$2,'acknowledged'),($1,$3,'pending'),($1,$4,'rejected'),($1,$5,'acknowledged')`, [row.id, DO, SECOND_DO, DECLINED_DO, QA_DO])
      return row.id
    },
    seen: async journey => (await db.query('SELECT status_updated_at AS s FROM journeys WHERE id=$1', [journey])).rows[0].s.toISOString(),
    status: async journey => (await db.query('SELECT status::text AS s FROM journeys WHERE id=$1', [journey])).rows[0].s,
    live: async (journey, sign, reportId = id(next++)) => {
      await new Promise(resolve => setTimeout(resolve, 5))
      return (await db.query('SELECT report_journey_call_sign($1,$2,$3) AS r', [reportId, journey, sign])).rows[0].r
    },
    // What the outbox sends: the phone's tap time and the journey as it last saw it.
    replay: async (journey, sign, tappedAt, seen, reportId = id(next++)) => {
      await new Promise(resolve => setTimeout(resolve, 5))
      return (await db.query('SELECT report_journey_call_sign($1,$2,$3,NULL,true,$4,$5) AS r', [reportId, journey, sign, tappedAt, seen])).rows[0].r
    },
    emergency: async journey => (await db.query('SELECT journey_emergency_status($1) AS r', [journey])).rows[0].r,
    acknowledge: async journey => (await db.query('SELECT acknowledge_journey_emergency($1) AS r', [journey])).rows[0].r,
    alerts: async journey => (await db.query('SELECT * FROM notifications WHERE journey_id=$1 ORDER BY user_id', [journey])).rows,
  }
  return h
}
const minutesAgo = n => new Date(Date.now() - n * 60_000).toISOString()

test('PostgreSQL: the two faults this migration fixes, reproduced on the function before it', { skip: !PGlite }, async t => {
  const h = await open(t, { fixed: false })
  const trip = await h.journey(), seen = await h.seen(trip)
  assert.equal((await h.replay(trip, 'first_course', minutesAgo(30), seen)).status_changed, true)
  assert.equal((await h.replay(trip, 'cocktail', minutesAgo(20), seen)).status_changed, false, 'the second saved call sign was ignored')
  assert.equal(await h.status(trip), 'first_course')

  const other = await h.journey()
  await h.live(other, 'broken_arrow'); await h.as(COMMAND); await h.acknowledge(other); await h.as(DO)
  await h.live(other, 'cocktail'); await h.live(other, 'broken_arrow')
  assert.ok((await h.emergency(other)).acknowledged_at, 'a new emergency already looked acknowledged')
  assert.equal((await h.alerts(other)).length, 0)
})

test('PostgreSQL: call signs saved without signal all apply, in the order they were tapped', { skip: !PGlite }, async t => {
  const h = await open(t)

  await t.test('three saved call signs leave the journey where the officer is', async () => {
    const trip = await h.journey(), seen = await h.seen(trip)
    for (const [sign, ago] of [['first_course', 30], ['cocktail', 20], ['chapman', 10]]) {
      const receipt = await h.replay(trip, sign, minutesAgo(ago), seen)
      assert.equal(receipt.status_changed, true, sign)
      assert.equal(receipt.status, sign)
    }
    assert.equal(await h.status(trip), 'chapman')
  })

  await t.test('saved Broken Arrow goes first: an earlier call sign does not clear it, a later one does', async () => {
    const trip = await h.journey(), seen = await h.seen(trip)
    await h.replay(trip, 'broken_arrow', minutesAgo(20), seen)
    assert.equal((await h.replay(trip, 'first_course', minutesAgo(30), seen)).status_changed, false)
    assert.equal(await h.status(trip), 'broken_arrow')
    assert.equal((await h.replay(trip, 'cocktail', minutesAgo(10), seen)).status_changed, true)
    assert.equal(await h.status(trip), 'cocktail')
  })

  await t.test('another officer or Command, reporting meanwhile, still wins', async () => {
    const trip = await h.journey(), seen = await h.seen(trip)
    await h.as(COMMAND); await h.live(trip, 'dessert'); await h.as(DO)
    assert.equal((await h.replay(trip, 'first_course', minutesAgo(30), seen)).status_changed, false)
    assert.equal((await h.replay(trip, 'cocktail', minutesAgo(20), seen)).status_changed, false)
    assert.equal(await h.status(trip), 'dessert')
  })

  await t.test('a change made any other way in between still wins', async () => {
    const trip = await h.journey(), seen = await h.seen(trip)
    await h.replay(trip, 'first_course', minutesAgo(30), seen)
    await h.db.query(`UPDATE journeys SET status='dessert', status_updated_at=now()+interval '2 seconds' WHERE id=$1`, [trip])
    assert.equal((await h.replay(trip, 'cocktail', minutesAgo(20), seen)).status_changed, false)
    assert.equal(await h.status(trip), 'dessert')
  })

  await t.test('a phone clock that is wrong does not matter: taps are compared with each other', async () => {
    for (const offset of [-600, 600]) {
      const trip = await h.journey(), seen = await h.seen(trip)
      assert.equal((await h.replay(trip, 'first_course', minutesAgo(offset + 20), seen)).status_changed, true)
      assert.equal((await h.replay(trip, 'cocktail', minutesAgo(offset + 10), seen)).status_changed, true, `clock ${offset} minutes out`)
      assert.equal((await h.replay(trip, 'first_course', minutesAgo(offset + 20), seen)).status_changed, false)
    }
  })

  await t.test('a report whose answer was lost is not repeated, and the next one still applies', async () => {
    const trip = await h.journey(), seen = await h.seen(trip), report = id(900)
    const tapped = minutesAgo(30)
    await h.db.query('SELECT report_journey_call_sign($1,$2,$3,NULL,false,$4,$5)', [report, trip, 'first_course', tapped, seen])
    assert.equal((await h.replay(trip, 'first_course', tapped, seen, report)).duplicate, true)
    assert.equal((await h.replay(trip, 'cocktail', minutesAgo(20), seen)).status_changed, true)
  })
})

test('PostgreSQL: a Broken Arrow after the journey resumed is a new emergency', { skip: !PGlite }, async t => {
  const h = await open(t)
  const trip = await h.journey()
  const first = await h.live(trip, 'broken_arrow')
  assert.equal((await h.live(trip, 'broken_arrow')).incident_id, first.incident_id, 'a repeat tap is the same emergency')
  const heard = (await h.alerts(trip)).length
  assert.ok(heard > 0)
  await h.as(COMMAND); await h.acknowledge(trip); await h.as(DO)

  await h.live(trip, 'cocktail')
  const second = await h.live(trip, 'broken_arrow')
  assert.notEqual(second.incident_id, first.incident_id)
  const open_ = await h.emergency(trip)
  assert.equal(open_.incident_id, second.incident_id)
  assert.equal(open_.acknowledged_at, null, 'nobody has acknowledged the new one')
  assert.equal((await h.alerts(trip)).length, heard * 2, 'everyone is told again, within the same ten minutes')
  const rows = (await h.db.query('SELECT status, acknowledged_by FROM incidents WHERE journey_id=$1 ORDER BY acknowledged_by NULLS LAST', [trip])).rows
  assert.deepEqual(rows.map(row => [row.status, row.acknowledged_by]), [['open', COMMAND], ['open', null]], 'the first incident keeps its record')
})

test('PostgreSQL: the alert goes out with the report, to the people and in the words the app uses', { skip: !PGlite }, async t => {
  const h = await open(t)
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/journey-updates.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: mod.exports, module: mod, require })
  const { journeyUpdateAudience, journeyUpdateMessage } = mod.exports
  const expected = journey => ({
    audience: Array.from(journeyUpdateAudience({
      event: 'broken_arrow', callSign: '', journey, actorId: DO, leaderIds: [COMMAND, ADMIN, QA_COMMAND], dutyOfficerIds: [DO, SECOND_DO, QA_DO], programmeTeamIds: [NEST_ON_TEAM],
      unitMembers: [{ userId: ALPHA_HEAD, unit: 'alpha', isHead: true }, { userId: NEST_ON_TEAM, unit: 'november_nest', isHead: false }, { userId: NEST_OFF_TEAM, unit: 'november_nest', isHead: false }, { userId: VICTOR_HEAD, unit: 'victor', isHead: true }],
    }), entry => `${entry.userId} ${entry.url}`).sort(),
    message: journeyUpdateMessage({ event: 'broken_arrow', callSign: '', journey, papaName: 'Pastor Test Papa', actorName: 'Ada Officer' }),
  })

  const trips = [
    { origin: 'Nest', destination: 'Theatre' }, { origin: 'Eagle Square', destination: 'Theatre' }, { origin: 'Airport', destination: 'Hotel Lobby' },
    { origin: 'Home', destination: 'Office' }, { origin: null, destination: null, assigned_nest_id: id(70) }, { origin: 'Theatre', destination: 'Nest', do_return_destination: 'eagle_square' },
    { origin: 'Eagle Square', destination: 'Theatre', do_travel_started_at: new Date().toISOString() },
  ]
  for (const trip of trips) {
    await t.test(`${trip.origin} to ${trip.destination}${trip.do_travel_started_at ? ', in another city' : ''}`, async () => {
      const journey = await h.journey(trip)
      const { incident_id } = await h.live(journey, 'broken_arrow')
      const rows = await h.alerts(journey), want = expected(trip)
      assert.deepEqual(rows.map(row => `${row.user_id} ${row.metadata.url}`).sort(), want.audience)
      for (const row of rows) {
        assert.equal(row.title, want.message.title); assert.equal(row.message, want.message.message)
        assert.equal(row.type, want.message.type); assert.equal(row.metadata.kind, want.message.kind)
        assert.equal(row.channel, 'push')
        assert.equal(row.metadata.event_key, `${journey}:broken_arrow:${incident_id}`)
      }
    })
  }

  await t.test('a rehearsal by a test account reaches test accounts only', async () => {
    const journey = await h.journey()
    await h.as(QA_DO); await h.live(journey, 'broken_arrow'); await h.as(DO)
    assert.deepEqual((await h.alerts(journey)).map(row => row.user_id), [QA_COMMAND])
  })

  await t.test('an ordinary call sign sends nothing from the database', async () => {
    const journey = await h.journey()
    await h.live(journey, 'first_course')
    assert.equal((await h.alerts(journey)).length, 0)
  })

  await t.test('if the alert cannot be written, the emergency is still recorded', async () => {
    const journey = await h.journey()
    await h.db.exec('ALTER TABLE notifications RENAME TO notifications_gone')
    const receipt = await h.live(journey, 'broken_arrow')
    await h.db.exec('ALTER TABLE notifications_gone RENAME TO notifications')
    assert.ok(receipt.incident_id)
    assert.equal(await h.status(journey), 'broken_arrow')
    assert.equal((await h.alerts(journey)).length, 0)
  })

  await t.test('nobody can send an emergency alert by hand', async () => {
    const { rows } = await h.db.query(`SELECT has_function_privilege('authenticated','alert_journey_emergency(uuid,uuid,uuid)','EXECUTE') AS a, has_function_privilege('anon','alert_journey_emergency(uuid,uuid,uuid)','EXECUTE') AS b, has_function_privilege('authenticated','report_journey_call_sign(uuid,uuid,text,text,boolean,timestamptz,timestamptz,text)','EXECUTE') AS c`)
    assert.deepEqual(rows[0], { a: false, b: false, c: true })
  })
})

test('the migration has no UPDATE or DELETE without a WHERE clause', () => {
  const bare = migration(FIX).replace(/--.*$/gm, '').split(';').filter(s => /(?:^|\n)\s*(?:UPDATE|DELETE FROM)\s+public\./.test(s) && !/\bWHERE\b/i.test(s))
  assert.deepEqual(bare, [])
})
