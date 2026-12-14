const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `51000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MIGRATION = 'supabase/migrations/20261214150000_traffic_report_until_next_call_sign.sql'

test('PostgreSQL: a traffic report stands on the monitor until the next call sign', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.active')='true' $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role') = ANY(roles) $$;
    CREATE TYPE journey_status AS ENUM('planned','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text);
    CREATE TABLE journeys(id uuid PRIMARY KEY,status journey_status,is_deleted boolean DEFAULT false,assigned_duty_officer_id uuid,updated_at timestamptz);
    CREATE TABLE journey_duty_officers(journey_id uuid,user_id uuid,status text);
    CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,event_type call_sign NOT NULL,triggered_by uuid,created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,type text,severity text,description text,status text,reported_by uuid,created_by uuid,created_at timestamptz DEFAULT now());
    CREATE FUNCTION can_confirm_do_duty(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT is_active_member() AND EXISTS (SELECT 1 FROM journey_duty_officers o WHERE o.journey_id=target AND o.user_id=auth.uid() AND coalesce(o.status,'acknowledged')='acknowledged') $$;
    SELECT set_config('test.user','${id(1)}',false),set_config('test.active','true',false),set_config('test.role','delta_oscar',false);
    INSERT INTO users VALUES('${id(1)}','Ada Officer');
    INSERT INTO journeys(id,status) VALUES('${id(10)}','planned'),('${id(11)}','planned');
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}','acknowledged'),('${id(11)}','${id(1)}','acknowledged');
  `)
  await db.exec(fs.readFileSync('supabase/migrations/20261206120000_journey_report_receipts.sql', 'utf8'))
  await db.exec(fs.readFileSync('supabase/migrations/20261206140000_recorded_sitreps.sql', 'utf8'))

  let next = 100
  const tick = () => new Promise(resolve => setTimeout(resolve, 15))
  const send = async (journey, sign, note = null) => {
    await tick()
    return (await db.query(`SELECT report_journey_call_sign('${id(next++)}','${id(journey)}','${sign}',${note ? `'${note}'` : 'NULL'}) AS r`)).rows[0].r
  }
  const checkIn = async journey => { await tick(); await db.exec(`SELECT record_journey_sitrep('${id(next++)}','${id(journey)}')`) }
  const health = async journey => (await db.query(`SELECT * FROM journey_report_health(ARRAY['${id(journey)}']::uuid[])`)).rows[0]
  const status = async journey => (await db.query(`SELECT status::text AS s FROM journeys WHERE id='${id(journey)}'`)).rows[0].s

  await t.test('before the change, an old traffic report stayed after the journey moved on', async () => {
    await send(11, 'first_course'); await send(11, 'blue_cocktail'); await send(11, 'chapman')
    assert.equal((await health(11)).broadcast_code, 'Blue Cocktail')
  })

  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  // Applying it twice must be harmless.
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))

  await t.test('after it, the journey that moved on no longer carries the report', async () => {
    const row = await health(11)
    assert.equal(row.broadcast_code, null)
    assert.equal(row.broadcast_at, null)
    assert.equal(row.last_report_label, 'Chapman')
  })

  await t.test('a traffic report is shown, with its note, and never moves the status', async () => {
    await send(10, 'first_course')
    assert.equal((await health(10)).broadcast_code, null)
    await send(10, 'blue_cocktail', 'Third Mainland')
    let row = await health(10)
    assert.equal(row.broadcast_code, 'Blue Cocktail')
    assert.equal(row.broadcast_note, 'Third Mainland')
    assert.equal(await status(10), 'first_course')
    await send(10, 'red_cocktail')
    row = await health(10)
    assert.equal(row.broadcast_code, 'Red Cocktail', 'a newer traffic report replaces the older one')
    assert.equal(await status(10), 'first_course')
  })

  await t.test('an "All normal" check-in does not end it', async () => {
    await checkIn(10)
    const row = await health(10)
    assert.equal(row.last_report_label, 'All normal')
    assert.equal(row.broadcast_code, 'Red Cocktail')
  })

  await t.test('sending the same status again ends it: traffic cleared', async () => {
    const receipt = await send(10, 'first_course')
    assert.equal(receipt.status, 'first_course')
    const row = await health(10)
    assert.equal(row.broadcast_code, null)
    assert.equal(row.last_report_label, 'First Course')
    assert.equal(await status(10), 'first_course')
  })

  await t.test('moving to the next status ends it too, and Re-order and Broken Arrow are still shown', async () => {
    await send(10, 're_order')
    assert.equal((await health(10)).broadcast_code, 'Re-order')
    await send(10, 'cocktail')
    assert.equal((await health(10)).broadcast_code, null)
    await send(10, 'broken_arrow')
    assert.equal((await health(10)).broadcast_code, 'Broken Arrow')
  })

  await t.test('the function is still for signed-in members only, with the same columns', async () => {
    const acl = (await db.query(`SELECT has_function_privilege('authenticated','public.journey_report_health(uuid[])','execute') AS member,
      has_function_privilege('anon','public.journey_report_health(uuid[])','execute') AS anon`)).rows[0]
    assert.deepEqual(acl, { member: true, anon: false })
    assert.deepEqual(Object.keys(await health(10)), ['journey_id', 'last_report_at', 'last_report_label', 'last_report_by', 'broadcast_code', 'broadcast_note', 'broadcast_at'])
  })
})

test('the migration only restates one function and waits for locks briefly', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8')
  const code = sql.replace(/--.*$/gm, '')
  assert.match(code, /SET LOCAL lock_timeout = '5s'/)
  assert.equal((code.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1)
  assert.doesNotMatch(code, /DROP |ALTER TABLE|CREATE INDEX|UPDATE |DELETE /)
})

test('the monitor drops a traffic report when a status call sign arrives live', () => {
  const monitor = fs.readFileSync('components/operations/JourneyStatusTable.tsx', 'utf8')
  // Every call sign replaces the stored report, and only traffic and emergency ones are drawn.
  assert.match(monitor, /const meta = SITREP_BY_DB_CODE\[row\?\.event_type\]/)
  assert.match(monitor, /\{broadcast && broadcast\.kind !== 'status' && \(/)
})
