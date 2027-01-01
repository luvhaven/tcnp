// Meal orders for every Papa on the programme: what the Den's team may read and write, with row security on.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const id = n => `63000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const read = file => fs.readFileSync(`supabase/migrations/${file}`, 'utf8')
const cut = (file, pattern) => { const found = read(file).match(pattern); assert.ok(found, `${pattern} is in ${file}`); return found[0] }
const fn = (file, name) => cut(file, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`))
const policy = (file, name) => cut(file, new RegExp(`CREATE POLICY ${name}[\\s\\S]*?\\n(?:  )?\\);`))
const MIGRATION = '20270101180000_den_meal_orders_every_papa.sql'
const LEAD = id(1), SUB_LEAD = id(2), FLOOR = id(3), ON = id(4), OFF = id(5), VICTOR_HEAD = id(6)
const P1 = id(50), P2 = id(51), ADA = id(70), BOLA = id(71), GONE = id(72)

async function setup() {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user', true),'')::uuid $$;
    CREATE TABLE users(id uuid PRIMARY KEY, role text DEFAULT 'viewer', has_admin_access boolean DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE units(id uuid PRIMARY KEY, slug text, is_active boolean DEFAULT true);
    CREATE TABLE unit_memberships(unit_id uuid, user_id uuid, access_level text, status text DEFAULT 'active');
    CREATE TABLE title_assignments(user_id uuid, program_id uuid, is_active boolean DEFAULT true);
    CREATE TABLE den_floor_grants(user_id uuid, program_id uuid);
    CREATE TABLE papas(id uuid PRIMARY KEY, program_id uuid, full_name text, phone text, is_deleted boolean);
    CREATE TABLE papa_meal_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid, papa_id uuid NOT NULL, order_date date DEFAULT CURRENT_DATE,
      meal_type text DEFAULT 'lunch', note text, status text DEFAULT 'draft', UNIQUE (papa_id, order_date, meal_type));
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION is_tango_programme_lead() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION has_unit_programme_grant(a text, b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    ${fn('20261109120000_separate_officer_admin_access.sql', 'is_admin')}
    ${fn('20260901090000_unit_operations_foundation.sql', 'is_unit_member')}
    ${fn('20261121140000_tango_programme_lead.sql', 'can_coordinate_unit')}
    ${fn('20261115150000_programme_addition_requests.sql', 'is_program_active_officer')}
    ${fn('20261115140000_november_den_programme_floor_grants.sql', 'has_den_floor_access')}
    ${fn('20261116171500_unit_programme_grants.sql', 'can_work_unit_programme')}
    ${fn('20261115160000_den_programme_plans_and_guest_notes.sql', 'can_view_den_program')}
    ${fn('20261115160000_den_programme_plans_and_guest_notes.sql', 'can_view_den_guest')}
    ALTER TABLE papas ENABLE ROW LEVEL SECURITY; -- no Nest yet, so no row is readable
    ALTER TABLE papa_meal_orders ENABLE ROW LEVEL SECURITY;
    ${policy('20261001140000_papa_meal_orders.sql', 'papa_meal_orders_select')}
    ${policy('20261116170000_unit_access_single_rule.sql', 'papa_meal_orders_insert')}
    ${policy('20261116170000_unit_access_single_rule.sql', 'papa_meal_orders_update')}
    GRANT USAGE ON SCHEMA public, auth TO authenticated; GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
    INSERT INTO users(id) SELECT unnest(ARRAY['${LEAD}','${SUB_LEAD}','${FLOOR}','${ON}','${OFF}','${VICTOR_HEAD}']::uuid[]);
    INSERT INTO units VALUES ('${id(60)}','november_den'),('${id(61)}','victor');
    INSERT INTO unit_memberships(unit_id, user_id, access_level) VALUES ('${id(60)}','${LEAD}','head'),('${id(60)}','${SUB_LEAD}','sub_lead'),
      ('${id(60)}','${FLOOR}','member'),('${id(60)}','${ON}','member'),('${id(60)}','${OFF}','member'),('${id(61)}','${VICTOR_HEAD}','head');
    INSERT INTO title_assignments(user_id, program_id) VALUES ('${FLOOR}','${P1}'),('${FLOOR}','${P2}'),('${ON}','${P1}'),('${OFF}','${P2}'),('${VICTOR_HEAD}','${P1}');
    INSERT INTO den_floor_grants VALUES ('${FLOOR}','${P1}');
    INSERT INTO papas VALUES ('${ADA}','${P1}','Ada','0800',false),('${BOLA}','${P2}','Bola','0801',null),('${GONE}','${P1}','Gone','0802',true);`)
  const as = async (user, sql, values) => {
    await db.query(`SELECT set_config('test.user', $1, false)`, [user])
    await db.exec('SET ROLE authenticated')
    try { return { rows: (await db.query(sql, values)).rows } } catch (error) { return { refused: /row-level security/.test(error.message), error } } finally { await db.exec('RESET ROLE') }
  }
  // What the page sends: an upsert on Papa, day and meal, reading the row back.
  const order = (user, papa, programme, note = 'Jollof') => as(user, `INSERT INTO papa_meal_orders(papa_id, program_id, note) VALUES ($1,$2,$3)
    ON CONFLICT (papa_id, order_date, meal_type) DO UPDATE SET note = EXCLUDED.note, program_id = EXCLUDED.program_id RETURNING note`, [papa, programme, note])
  return { db, as, order }
}

test('the Den orders for a Papa with no Nest, and only those who may work his programme do', { skip: !PGlite }, async () => {
  const { db, as, order } = await setup()
  assert.equal((await order(LEAD, ADA, P1)).refused, true, 'the fault being fixed')
  await db.exec(read(MIGRATION))
  await db.exec(read(MIGRATION)) // safe to run twice

  for (const user of [LEAD, SUB_LEAD, FLOOR]) assert.deepEqual((await order(user, ADA, P1, user)).rows, [{ note: user }], 'takes, then changes, the same order')
  for (const user of [ON, OFF, VICTOR_HEAD, '']) assert.equal((await order(user, ADA, P1)).refused, true)
  assert.equal((await order(FLOOR, BOLA, P2)).refused, true, 'floor access is for one programme')
  assert.equal((await order(FLOOR, BOLA, P1)).refused, true, 'nor by filing him under the programme they have')
  assert.equal((await order(LEAD, ADA, P2)).refused, true)
  assert.equal((await order(LEAD, GONE, P1)).refused, true)

  const notes = async user => (await as(user, 'SELECT note FROM papa_meal_orders')).rows.length
  for (const user of [LEAD, SUB_LEAD, FLOOR, ON]) assert.equal(await notes(user), 1)
  for (const user of [OFF, VICTOR_HEAD, '']) assert.equal(await notes(user), 0)
  assert.equal((await as(FLOOR, `UPDATE papa_meal_orders SET status='fulfilled' RETURNING id`)).rows.length, 1)
  assert.equal((await as(ON, `UPDATE papa_meal_orders SET status='cancelled' RETURNING id`)).rows.length, 0)
  for (const user of [LEAD, FLOOR]) assert.equal((await as(user, 'SELECT phone FROM papas')).rows.length, 0, 'the Papa record itself is not opened')
  await db.close()
})
