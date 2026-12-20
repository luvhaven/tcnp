const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `52000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MIGRATION = 'supabase/migrations/20261220120000_vanguard_and_arrived.sql'

test('PostgreSQL: Vanguard and Arrived are recorded, stand until the next call sign, and never move the status', { skip: !PGlite }, async t => {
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
    INSERT INTO journeys(id,status) VALUES('${id(10)}','planned'),('${id(11)}','planned'),('${id(12)}','planned');
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}','acknowledged'),('${id(11)}','${id(1)}','acknowledged'),('${id(12)}','${id(1)}','acknowledged');
  `)
  for (const file of ['20261206120000_journey_report_receipts.sql', '20261206140000_recorded_sitreps.sql', '20261214150000_traffic_report_until_next_call_sign.sql']) {
    await db.exec(fs.readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }

  let next = 100
  const tick = () => new Promise(resolve => setTimeout(resolve, 15))
  const send = async (journey, sign, note = null, replayed = false) => {
    await tick()
    return (await db.query(`SELECT report_journey_call_sign('${id(next++)}','${id(journey)}','${sign}',${note ? `'${note}'` : 'NULL'},${replayed}) AS r`)).rows[0].r
  }
  const checkIn = async journey => { await tick(); await db.exec(`SELECT record_journey_sitrep('${id(next++)}','${id(journey)}')`) }
  const health = async journey => (await db.query(`SELECT * FROM journey_report_health(ARRAY['${id(journey)}']::uuid[])`)).rows[0]
  const status = async journey => (await db.query(`SELECT status::text AS s FROM journeys WHERE id='${id(journey)}'`)).rows[0].s

  await t.test('before the change the database does not know either call sign', async () => {
    await assert.rejects(send(10, 'vanguard'), /Unknown call sign/)
    await assert.rejects(send(10, 'arrived'), /Unknown call sign/)
  })

  // Journey 11 has history from before the change.
  await send(11, 'cocktail'); await send(11, 'blue_cocktail', 'Ikorodu Road')

  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  // Applying it twice must be harmless.
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))

  await t.test('what was there before is untouched', async () => {
    const row = await health(11)
    assert.equal(row.broadcast_code, 'Blue Cocktail')
    assert.equal(row.broadcast_note, 'Ikorodu Road')
    assert.equal(await status(11), 'cocktail')
  })

  await t.test('Vanguard: recorded before the start, and the journey stays planned', async () => {
    const receipt = await send(10, 'vanguard', 'At Eagle Square')
    assert.equal(receipt.call_sign, 'vanguard')
    assert.equal(receipt.status, 'planned')
    assert.equal(receipt.status_changed, false)
    assert.equal(await status(10), 'planned')
    const row = await health(10)
    assert.equal(row.broadcast_code, 'Vanguard')
    assert.equal(row.broadcast_note, 'At Eagle Square')
    assert.equal(row.last_report_label, 'Vanguard')
    assert.equal(row.last_report_by, 'Ada Officer')
  })

  await t.test('Arrived is refused before the journey starts', async () => {
    await assert.rejects(send(10, 'arrived', 'the Nest'), /Start the journey before reporting that you have arrived/)
    assert.equal((await health(10)).broadcast_code, 'Vanguard')
  })

  await t.test('starting the journey ends Vanguard, and Vanguard is refused once under way', async () => {
    await send(10, 'cocktail')
    assert.equal((await health(10)).broadcast_code, null)
    await assert.rejects(send(10, 'vanguard'), /already under way/)
    assert.equal(await status(10), 'cocktail')
  })

  await t.test('Arrived: recorded with the place, the status stays, an "All normal" does not end it', async () => {
    const receipt = await send(10, 'arrived', 'the Nest')
    assert.equal(receipt.status, 'cocktail')
    assert.equal(receipt.status_changed, false)
    assert.equal(await status(10), 'cocktail')
    let row = await health(10)
    assert.equal(row.broadcast_code, 'Arrived')
    assert.equal(row.broadcast_note, 'the Nest')
    await checkIn(10)
    row = await health(10)
    assert.equal(row.last_report_label, 'All normal')
    assert.equal(row.broadcast_code, 'Arrived')
  })

  await t.test('the next call sign ends it, and the full day still runs in order', async () => {
    await send(10, 'first_course')
    assert.equal((await health(10)).broadcast_code, null)
    await send(10, 'chapman')
    await send(10, 'arrived', 'the Theatre')
    assert.equal(await status(10), 'chapman', 'the Theatre steps that read the status are unaffected')
    assert.equal((await health(10)).broadcast_note, 'the Theatre')
    await send(10, 'dessert')
    assert.equal(await status(10), 'dessert')
    assert.equal((await health(10)).broadcast_code, null)
  })

  await t.test('a repeat of the same report id returns the first receipt', async () => {
    await send(12, 'cocktail')
    const first = (await db.query(`SELECT report_journey_call_sign('${id(900)}','${id(12)}','arrived','the Nest') AS r`)).rows[0].r
    const again = (await db.query(`SELECT report_journey_call_sign('${id(900)}','${id(12)}','arrived','the Nest') AS r`)).rows[0].r
    assert.equal(again.report_id, first.report_id)
    assert.equal(first.duplicate, false)
    assert.equal(again.duplicate, true)
    const rows = (await db.query(`SELECT count(*)::int AS n FROM journey_events WHERE journey_id='${id(12)}' AND event_type='Arrived'`)).rows[0].n
    assert.equal(rows, 1)
  })

  await t.test('a report that waited in a phone outbox is recorded, not refused', async () => {
    // Sent while planned, delivered after the journey started.
    const receipt = await send(12, 'vanguard', null, true)
    assert.equal(receipt.status_changed, false)
    assert.equal(await status(12), 'cocktail')
  })

  await t.test('only the assigned officer or Command may send them, and closed journeys refuse', async () => {
    await db.exec(`SELECT set_config('test.user','${id(2)}',false), set_config('test.role','protocol_officer',false)`)
    await assert.rejects(send(10, 'arrived', 'the Nest'), /./)
    await db.exec(`SELECT set_config('test.user','${id(1)}',false), set_config('test.role','delta_oscar',false)`)
    await db.exec(`UPDATE journeys SET status='completed' WHERE id='${id(12)}'`)
    await assert.rejects(send(12, 'arrived', 'the Nest'), /./)
  })

  await t.test('both functions keep their grants and columns', async () => {
    const acl = (await db.query(`SELECT
      has_function_privilege('authenticated','public.report_journey_call_sign(uuid,uuid,text,text,boolean,timestamptz,timestamptz,text)','execute') AS member,
      has_function_privilege('anon','public.report_journey_call_sign(uuid,uuid,text,text,boolean,timestamptz,timestamptz,text)','execute') AS anon,
      has_function_privilege('authenticated','public.journey_report_health(uuid[])','execute') AS health_member,
      has_function_privilege('anon','public.journey_report_health(uuid[])','execute') AS health_anon`)).rows[0]
    assert.deepEqual(acl, { member: true, anon: false, health_member: true, health_anon: false })
    assert.deepEqual(Object.keys(await health(10)), ['journey_id', 'last_report_at', 'last_report_label', 'last_report_by', 'broadcast_code', 'broadcast_note', 'broadcast_at'])
  })
})

test('the migration adds two values and restates two functions, nothing else', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/\r\n/g, '\n')
  const code = sql.replace(/--.*$/gm, '')
  // New values of a type are added outside the transaction that first uses them.
  assert.ok(code.indexOf("ADD VALUE IF NOT EXISTS 'Arrived'") < code.indexOf('BEGIN;'))
  assert.equal((code.match(/ALTER TYPE public\.call_sign ADD VALUE IF NOT EXISTS/g) || []).length, 2)
  assert.match(code, /SET LOCAL lock_timeout = '5s'/)
  assert.equal((code.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 2)
  assert.doesNotMatch(code, /DROP |ALTER TABLE|CREATE INDEX|CREATE TRIGGER|DELETE /)
  // Neither new sign is a status.
  assert.match(code, /moves_status := p_call_sign IN \('first_course', 'cocktail', 'chapman', 'dessert', 'broken_arrow'\)/)
})

test('everything but the additions is word for word what the database already runs', () => {
  const norm = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const body = (sql, name) => {
    const from = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
    return sql.slice(from, sql.indexOf('$$;', from))
  }
  const now = norm(MIGRATION)
  const was = body(norm('supabase/migrations/20261206120000_journey_report_receipts.sql'), 'report_journey_call_sign')
  const stripped = body(now, 'report_journey_call_sign')
    .replace("    WHEN 'vanguard' THEN 'Vanguard'\n    WHEN 'arrived' THEN 'Arrived'\n", '')
    .replace(/  -- Where the officer is standing\.[\s\S]*?    END IF;\n  END IF;\n\n/, '')
  assert.equal(stripped, was)
  const healthWas = body(norm('supabase/migrations/20261214150000_traffic_report_until_next_call_sign.sql'), 'journey_report_health')
  assert.equal(body(now, 'journey_report_health').replace(", 'Vanguard', 'Arrived')", ')'), healthWas)
})
