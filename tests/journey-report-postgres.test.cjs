const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('PostgreSQL records each call sign once, with a receipt, from any screen', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.active')='true' $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role') = ANY(roles) $$;
    CREATE TYPE journey_status AS ENUM('planned','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TYPE call_sign AS ENUM('First Course','Chapman','Dessert','Cocktail','Blue Cocktail','Red Cocktail','Re-order','Broken Arrow');
    CREATE TABLE journeys(id uuid PRIMARY KEY,status journey_status,is_deleted boolean DEFAULT false,assigned_duty_officer_id uuid,updated_at timestamptz);
    CREATE TABLE journey_duty_officers(journey_id uuid,user_id uuid,status text);
    CREATE TABLE journey_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,event_type call_sign NOT NULL,triggered_by uuid,created_at timestamptz DEFAULT now());
    CREATE TABLE incidents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),journey_id uuid,type text,severity text,description text,status text,reported_by uuid,created_by uuid,created_at timestamptz DEFAULT now());
    CREATE FUNCTION can_confirm_do_duty(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT is_active_member() AND EXISTS (SELECT 1 FROM journey_duty_officers o WHERE o.journey_id=target AND o.user_id=auth.uid() AND coalesce(o.status,'acknowledged')='acknowledged') $$;
    SELECT set_config('test.user','${id(1)}',false),set_config('test.active','true',false),set_config('test.role','delta_oscar',false);
    INSERT INTO journeys(id,status) VALUES('${id(10)}','planned'),('${id(11)}','completed'),('${id(12)}','first_course');
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}','acknowledged'),('${id(10)}','${id(2)}','pending'),('${id(10)}','${id(3)}','rejected'),('${id(11)}','${id(1)}','acknowledged'),('${id(12)}','${id(1)}','acknowledged');
  `)
  await db.exec(fs.readFileSync('supabase/migrations/20261206120000_journey_report_receipts.sql', 'utf8'))

  const report = async (reportId, journey, sign, extra = '') =>
    (await db.query(`SELECT report_journey_call_sign('${reportId}','${journey}','${sign}'${extra}) AS r`)).rows[0].r
  const reject = (sql, code) => assert.rejects(db.exec(sql), error => error.code === code)
  const journey = async n => (await db.query('SELECT * FROM journeys WHERE id=$1', [id(n)])).rows[0]
  const events = async n => (await db.query('SELECT * FROM journey_events WHERE journey_id=$1 ORDER BY created_at', [id(n)])).rows

  await t.test('a status sign changes the journey and the timeline together and returns a receipt', async () => {
    const receipt = await report(id(100), id(10), 'first_course')
    assert.equal(receipt.status_changed, true)
    assert.equal(receipt.status, 'first_course')
    assert.equal(receipt.duplicate, false)
    assert.ok(receipt.received_at)
    assert.equal((await journey(10)).status, 'first_course')
    const [event] = await events(10)
    assert.equal(event.event_type, 'First Course')
    assert.equal(event.report_id, id(100))
    assert.equal(event.triggered_by, id(1))
    assert.equal(event.metadata.previous_status, 'planned')
  })

  await t.test('the same report sent twice is recorded once and returns the first receipt', async () => {
    const again = await report(id(100), id(10), 'first_course')
    assert.equal(again.duplicate, true)
    assert.equal(again.status_changed, true)
    assert.equal((await events(10)).length, 1)
    await reject(`SELECT report_journey_call_sign('${id(100)}','${id(12)}','cocktail')`, '22023')
  })

  await t.test('a traffic broadcast is logged without changing the status', async () => {
    const receipt = await report(id(101), id(10), 'red_cocktail', `,'Heavy traffic at the bridge'`)
    assert.equal(receipt.status_changed, false)
    assert.equal((await journey(10)).status, 'first_course')
    const last = (await events(10)).at(-1)
    assert.equal(last.event_type, 'Red Cocktail')
    assert.equal(last.description, 'Heavy traffic at the bridge')
  })

  await t.test('pending, declined, inactive and unassigned officers cannot report; Command can', async () => {
    for (const user of [id(2), id(3), id(4)]) {
      await db.exec(`SELECT set_config('test.user','${user}',false)`)
      await reject(`SELECT report_journey_call_sign('${id(110)}','${id(10)}','cocktail')`, '42501')
    }
    await db.exec(`SELECT set_config('test.user','${id(1)}',false),set_config('test.active','false',false)`)
    await reject(`SELECT report_journey_call_sign('${id(111)}','${id(10)}','cocktail')`, '42501')
    await db.exec(`SELECT set_config('test.active','true',false),set_config('test.user','${id(5)}',false),set_config('test.role','command',false)`)
    assert.equal((await report(id(112), id(10), 'cocktail')).status, 'cocktail')
    await db.exec(`SELECT set_config('test.user','${id(1)}',false),set_config('test.role','delta_oscar',false)`)
  })

  await t.test('closed journeys and unknown call signs are refused', async () => {
    await reject(`SELECT report_journey_call_sign('${id(120)}','${id(11)}','cocktail')`, '23514')
    await reject(`SELECT report_journey_call_sign('${id(121)}','${id(10)}','completed')`, '22023')
    // Someone not on it learns nothing about whether it exists; Command is told it is gone.
    await reject(`SELECT report_journey_call_sign('${id(122)}','${id(99)}','cocktail')`, '42501')
    await db.exec(`SELECT set_config('test.role','command',false)`)
    await reject(`SELECT report_journey_call_sign('${id(123)}','${id(99)}','cocktail')`, 'P0002')
    await db.exec(`SELECT set_config('test.role','delta_oscar',false)`)
  })

  await t.test('an outbox replay yields to a newer status but is still on the timeline', async () => {
    const seen = (await journey(10)).status_updated_at
    await new Promise(resolve => setTimeout(resolve, 20))
    await report(id(130), id(10), 'chapman') // another officer, after this phone went offline
    const replay = await report(id(131), id(10), 'dessert', `,null,true,now() - interval '2 minutes','${seen.toISOString()}'`)
    assert.equal(replay.status_changed, false)
    assert.equal((await journey(10)).status, 'chapman')
    const last = (await events(10)).at(-1)
    assert.equal(last.event_type, 'Dessert')
    assert.equal(last.metadata.replayed, true)
    assert.ok(new Date(last.triggered_at) < new Date(last.created_at))
    // Replayed with an up-to-date view, it applies.
    const current = (await journey(10)).status_updated_at
    assert.equal((await report(id(132), id(10), 'dessert', `,null,true,now(),'${current.toISOString()}'`)).status_changed, true)
  })

  await t.test('Broken Arrow always applies and opens one incident, reused until it is resolved', async () => {
    const seen = new Date(Date.now() - 3_600_000).toISOString()
    const first = await report(id(140), id(10), 'broken_arrow', `,'Tyre burst',true,now(),'${seen}','ops_monitor'`)
    assert.equal(first.status_changed, true)
    assert.ok(first.incident_id)
    assert.equal((await journey(10)).status, 'broken_arrow')
    const incidents = (await db.query('SELECT * FROM incidents')).rows
    assert.equal(incidents.length, 1)
    assert.equal(incidents[0].severity, 'critical')
    assert.equal(incidents[0].reported_by, id(1))
    assert.match(incidents[0].description, /ops monitor.*Tyre burst/)
    const second = await report(id(141), id(10), 'broken_arrow')
    assert.equal(second.incident_id, first.incident_id)
    assert.equal((await report(id(140), id(10), 'broken_arrow')).incident_id, first.incident_id)
    await db.exec(`UPDATE incidents SET status='resolved'`)
    assert.notEqual((await report(id(142), id(10), 'broken_arrow')).incident_id, first.incident_id)
  })

  await t.test('signed-out callers cannot run it at all', async () => {
    await db.exec(`SELECT set_config('test.user','',false)`)
    await reject(`SELECT report_journey_call_sign('${id(150)}','${id(12)}','cocktail')`, '42501')
  })
})
