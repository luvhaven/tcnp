const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('PostgreSQL records SITREP check-ins and reports each journey\'s last report', { skip: !PGlite }, async t => {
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
    INSERT INTO users VALUES('${id(1)}','Ada Officer'),('${id(2)}','Bayo Officer'),('${id(3)}','Command Desk');
    INSERT INTO journeys(id,status) VALUES('${id(10)}','planned'),('${id(11)}','planned'),('${id(12)}','planned');
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}','acknowledged'),('${id(10)}','${id(2)}','pending'),('${id(11)}','${id(1)}','acknowledged');
  `)
  await db.exec(fs.readFileSync('supabase/migrations/20261206120000_journey_report_receipts.sql', 'utf8'))
  await db.exec(fs.readFileSync('supabase/migrations/20261206140000_recorded_sitreps.sql', 'utf8'))
  // Applying it twice must be harmless.
  await db.exec(fs.readFileSync('supabase/migrations/20261206140000_recorded_sitreps.sql', 'utf8'))

  const as = user => db.exec(`SELECT set_config('test.user','${user}',false)`)
  const sitrep = async (rid, journey, extra = '') => (await db.query(`SELECT record_journey_sitrep('${rid}','${journey}'${extra}) AS r`)).rows[0].r
  const reject = (sql, code, message) => assert.rejects(db.exec(sql), error => error.code === code && (!message || message.test(error.message)))
  const health = async (...ns) => (await db.query(`SELECT * FROM journey_report_health(ARRAY[${ns.map(n => `'${id(n)}'`).join(',')}]::uuid[])`)).rows
  const count = async () => Number((await db.query('SELECT count(*) AS n FROM journey_sitreps')).rows[0].n)
  const tick = () => new Promise(resolve => setTimeout(resolve, 15))

  await t.test('no check-in before the journey starts', async () => {
    await reject(`SELECT record_journey_sitrep('${id(100)}','${id(10)}')`, '23514', /Start the journey/)
  })

  await t.test('a check-in is stored with its sender and returns a receipt; no call sign is added to the timeline', async () => {
    await db.query(`SELECT report_journey_call_sign('${id(101)}','${id(10)}','first_course')`)
    await tick()
    const receipt = await sitrep(id(102), id(10), `,'  Light rain  '`)
    assert.equal(receipt.duplicate, false)
    assert.ok(receipt.received_at)
    const row = (await db.query('SELECT * FROM journey_sitreps WHERE report_id=$1', [id(102)])).rows[0]
    assert.equal(row.user_id, id(1))
    assert.equal(row.note, 'Light rain')
    assert.equal(row.journey_status, 'first_course')
    assert.equal(Number((await db.query('SELECT count(*) AS n FROM journey_events')).rows[0].n), 1)
  })

  await t.test('a double tap or a replay with the same id records it once', async () => {
    const again = await sitrep(id(102), id(10))
    assert.equal(again.duplicate, true)
    assert.equal(await count(), 1)
    await reject(`SELECT record_journey_sitrep('${id(102)}','${id(11)}')`, '22023')
  })

  await t.test('only a duty officer who has accepted the journey can check in', async () => {
    await as(id(2))
    await reject(`SELECT record_journey_sitrep('${id(103)}','${id(10)}')`, '42501')
    await as(id(3)); await db.exec(`SELECT set_config('test.role','command',false)`)
    await reject(`SELECT record_journey_sitrep('${id(104)}','${id(10)}')`, '42501')
    await db.exec(`SELECT set_config('test.role','delta_oscar',false)`)
    await as('')
    await reject(`SELECT record_journey_sitrep('${id(105)}','${id(10)}')`, '42501')
    await as(id(1))
    assert.equal(await count(), 1)
  })

  await t.test('health: the newest of call sign and check-in, who sent it, and the last traffic report', async () => {
    let rows = await health(10, 11, 12)
    assert.equal(rows.length, 3)
    let ten = rows.find(r => r.journey_id === id(10))
    assert.equal(ten.last_report_label, 'All normal')
    assert.equal(ten.last_report_by, 'Ada Officer')
    assert.equal(ten.broadcast_code, null)
    assert.equal(rows.find(r => r.journey_id === id(12)).last_report_at, null)

    await tick(); await db.query(`SELECT report_journey_call_sign('${id(110)}','${id(10)}','red_cocktail','Bridge closed')`)
    ten = (await health(10))[0]
    assert.equal(ten.last_report_label, 'Red Cocktail')
    assert.equal(ten.broadcast_code, 'Red Cocktail')
    assert.equal(ten.broadcast_note, 'Bridge closed')

    await tick(); await sitrep(id(111), id(10))
    ten = (await health(10))[0]
    assert.equal(ten.last_report_label, 'All normal')
    assert.equal(ten.broadcast_code, 'Red Cocktail', 'the traffic report is still the last broadcast')
    assert.deepEqual(await health(), [])
  })

  await t.test('an offline check-in keeps its tap time and is still recorded after the journey closes', async () => {
    await db.query(`SELECT report_journey_call_sign('${id(120)}','${id(11)}','cocktail')`)
    await db.exec(`UPDATE journeys SET status='completed' WHERE id='${id(11)}'`)
    await reject(`SELECT record_journey_sitrep('${id(121)}','${id(11)}')`, '23514', /closed/)
    const replay = await sitrep(id(122), id(11), `,NULL,true,now() - interval '10 minutes'`)
    assert.equal(replay.duplicate, false)
    const row = (await db.query(`SELECT reported_at < created_at - interval '9 minutes' AS kept, replayed FROM journey_sitreps WHERE report_id=$1`, [id(122)])).rows[0]
    assert.equal(row.kept, true)
    assert.equal(row.replayed, true)
    // Never in the future, never more than a day back.
    await sitrep(id(123), id(11), `,NULL,true,now() + interval '3 hours'`)
    await sitrep(id(124), id(11), `,NULL,true,now() - interval '3 days'`)
    const bounds = (await db.query(`SELECT bool_and(reported_at <= created_at AND reported_at >= created_at - interval '24 hours 1 second') AS ok FROM journey_sitreps`)).rows[0]
    assert.equal(bounds.ok, true)
  })

  await t.test('check-ins cannot be written or changed directly', async () => {
    const grants = (await db.query(`SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name='journey_sitreps' AND grantee='authenticated'`)).rows.map(r => r.privilege_type)
    assert.deepEqual(grants, ['SELECT'])
    const rls = (await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname='journey_sitreps'`)).rows[0]
    assert.equal(rls.relrowsecurity, true)
  })
})
