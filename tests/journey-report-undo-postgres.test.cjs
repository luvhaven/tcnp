const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('PostgreSQL undoes one report only while it is still the latest word', { skip: !PGlite }, async t => {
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
    INSERT INTO users VALUES('${id(1)}','Ada Officer'),('${id(2)}','Bayo Officer');
    INSERT INTO journeys(id,status) VALUES('${id(10)}','planned'),('${id(11)}','planned');
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}','acknowledged'),('${id(10)}','${id(2)}','acknowledged'),('${id(11)}','${id(1)}','acknowledged');
  `)
  await db.exec(fs.readFileSync('supabase/migrations/20261206120000_journey_report_receipts.sql', 'utf8'))
  await db.exec(fs.readFileSync('supabase/migrations/20261206130000_journey_report_undo.sql', 'utf8'))

  const as = user => db.exec(`SELECT set_config('test.user','${user}',false)`)
  const report = (rid, journey, sign) => db.query(`SELECT report_journey_call_sign('${rid}','${journey}','${sign}') AS r`)
  const undo = async rid => (await db.query(`SELECT undo_journey_report('${rid}') AS r`)).rows[0].r
  const reject = (sql, code, message) => assert.rejects(db.exec(sql), error => error.code === code && (!message || message.test(error.message)))
  const status = async n => (await db.query('SELECT status FROM journeys WHERE id=$1', [id(n)])).rows[0].status
  const event = async rid => (await db.query('SELECT * FROM journey_events WHERE report_id=$1', [rid])).rows[0]
  const tick = () => new Promise(resolve => setTimeout(resolve, 15))

  await t.test('the sender undoes their own latest report; it stays on the timeline, marked undone', async () => {
    await report(id(100), id(10), 'first_course'); await tick()
    await report(id(101), id(10), 'cocktail')
    const result = await undo(id(101))
    assert.equal(result.restored_status, 'first_course')
    assert.equal(await status(10), 'first_course')
    const undone = await event(id(101))
    assert.ok(undone, 'the report is kept')
    assert.ok(undone.metadata.undone_at)
    assert.equal(undone.metadata.undone_by, id(1))
    assert.equal(undone.metadata.restored_status, 'first_course')
  })

  await t.test('undoing twice returns the same answer and changes nothing', async () => {
    const again = await undo(id(101))
    assert.equal(again.duplicate, true)
    assert.equal(await status(10), 'first_course')
  })

  await t.test('a newer report from another officer wins, and the refusal says who and what', async () => {
    await tick(); await report(id(102), id(10), 'cocktail')
    await tick(); await as(id(2)); await report(id(103), id(10), 'chapman'); await as(id(1))
    await reject(`SELECT undo_journey_report('${id(102)}')`, '40001', /Chapman was reported after this by Bayo Officer at \d\d:\d\d/)
    assert.equal(await status(10), 'chapman')
  })

  await t.test('after the newer report is undone, the earlier one stays: the journey has changed since it', async () => {
    await as(id(2)); await undo(id(103)); await as(id(1))
    // In real use the undo of the newer report comes seconds or minutes later.
    await db.exec(`UPDATE journeys SET status_updated_at = status_updated_at + interval '2 seconds' WHERE id='${id(10)}'`)
    assert.equal(await status(10), 'cocktail')
    await reject(`SELECT undo_journey_report('${id(102)}')`, '40001', /changed since/)
    // Put the journey back on a known footing for the next checks.
    await tick(); await report(id(104), id(10), 'first_course')
  })

  await t.test('any other change to the journey since the report also blocks it', async () => {
    await tick(); await report(id(110), id(11), 'first_course'); await tick()
    await db.exec(`UPDATE journeys SET status_updated_at = clock_timestamp() + interval '2 seconds' WHERE id='${id(11)}'`)
    await reject(`SELECT undo_journey_report('${id(110)}')`, '40001', /changed since/)
  })

  await t.test('only the sender or Command can undo; others are refused', async () => {
    await tick(); await report(id(120), id(10), 'cocktail')
    await as(id(2))
    await reject(`SELECT undo_journey_report('${id(120)}')`, '42501')
    await db.exec(`SELECT set_config('test.role','command',false)`)
    assert.equal((await undo(id(120))).restored_status, 'first_course')
    await db.exec(`SELECT set_config('test.role','delta_oscar',false)`)
    await as(id(1))
  })

  await t.test('Broken Arrow, traffic reports, old reports and closed journeys cannot be undone', async () => {
    await tick(); await report(id(130), id(10), 'red_cocktail')
    await reject(`SELECT undo_journey_report('${id(130)}')`, '23514', /cannot be undone/)
    await tick(); await report(id(131), id(10), 'broken_arrow')
    await reject(`SELECT undo_journey_report('${id(131)}')`, '23514', /cannot be undone/)
    await tick(); await report(id(132), id(10), 'cocktail')
    await db.exec(`UPDATE journey_events SET created_at = now() - interval '6 minutes' WHERE report_id='${id(132)}'`)
    await reject(`SELECT undo_journey_report('${id(132)}')`, '23514', /five minutes/)
    await reject(`SELECT undo_journey_report('${id(199)}')`, 'P0002')
    await as('')
    await reject(`SELECT undo_journey_report('${id(132)}')`, '42501')
  })
})
