// Check-in and check-out on the access list, as the database enforces it
// (migration 20270102170000): who may record, what the officer cannot make up,
// and that the record cannot be changed afterwards.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const id = n => `71000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const VICTOR = id(1), OFFICER = id(2), COMMAND = id(3), INACTIVE = id(4)
const PROGRAMME = id(50), ON_LIST = id(60), SAVED_ONLY = id(61)
const MIGRATION = fs.readFileSync('supabase/migrations/20270102170000_vip_check_in.sql', 'utf8')

test('only those who manage the access list check people in, the row is stamped by the database, and it stays as written', { skip: !PGlite }, async () => {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user', true),'')::uuid $$;
    CREATE TYPE public.user_role AS ENUM ('super_admin','dev_admin','admin','captain','head_of_command','viewer');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text, role public.user_role DEFAULT 'viewer', is_active boolean DEFAULT true, activation_status text DEFAULT 'active', victor boolean DEFAULT false);
    CREATE TABLE programs(id uuid PRIMARY KEY);
    CREATE TABLE theatre_vips(id uuid PRIMARY KEY, full_name text NOT NULL, program_id uuid REFERENCES programs(id));
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND is_active AND activation_status = 'active') $$;
    CREATE FUNCTION can_coordinate_unit(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT unit_slug = 'victor' AND EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND victor) $$;
    CREATE FUNCTION can_work_unit_programme(unit_slug text, target_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated; GRANT SELECT ON users TO authenticated;
    INSERT INTO users(id, full_name, victor) VALUES ('${VICTOR}', 'Vera Victor', true), ('${OFFICER}', 'Olu Officer', false);
    INSERT INTO users(id, full_name, role) VALUES ('${COMMAND}', 'Cora Command', 'head_of_command');
    INSERT INTO users(id, full_name, victor, is_active) VALUES ('${INACTIVE}', 'Gone', true, false);
    INSERT INTO programs VALUES ('${PROGRAMME}');
    INSERT INTO theatre_vips VALUES ('${ON_LIST}', 'Tunde Akinyemi', '${PROGRAMME}'), ('${SAVED_ONLY}', 'Kept For Later', null);`)
  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // safe to run twice

  const as = async (user, sql, params = []) => {
    await db.query(`SELECT set_config('test.user', $1, false)`, [user])
    await db.exec('SET ROLE authenticated')
    try { return (await db.query(sql, params)).rows } finally { await db.exec('RESET ROLE') }
  }
  const record = (user, vip, action, extra = '') => as(user, `INSERT INTO theatre_vip_attendance (vip_id, action${extra ? ', ' + extra.split('=')[0] : ''}) VALUES ($1, $2${extra ? ', ' + extra.split('=')[1] : ''}) RETURNING *`, [vip, action])

  // The Victor head records; the database says who, when and for which programme.
  const [row] = await record(VICTOR, ON_LIST, 'in')
  assert.equal(row.vip_name, 'Tunde Akinyemi')
  assert.equal(row.program_id, PROGRAMME)
  assert.equal(row.done_by, VICTOR)
  assert.equal(row.done_by_name, 'Vera Victor')
  const today = (await db.query(`SELECT (now() AT TIME ZONE 'Africa/Lagos')::date::text AS day`)).rows[0].day
  assert.equal((await db.query('SELECT day::text FROM theatre_vip_attendance WHERE id = $1', [row.id])).rows[0].day, today)

  // A made-up day, time or officer is overwritten.
  const [forged] = await record(VICTOR, ON_LIST, 'out', `day='2020-01-01'`)
  assert.equal((await db.query('SELECT day::text FROM theatre_vip_attendance WHERE id = $1', [forged.id])).rows[0].day, today)
  const [other] = await as(VICTOR, `INSERT INTO theatre_vip_attendance (vip_id, action, done_by, done_by_name, done_at) VALUES ($1, 'in', $2, 'Someone Else', '2020-01-01') RETURNING *`, [ON_LIST, OFFICER])
  assert.equal(other.done_by, VICTOR)
  assert.equal(other.done_by_name, 'Vera Victor')
  assert.ok(new Date(other.done_at).getFullYear() > 2020)

  // Command may; an ordinary officer, an inactive one and nobody at all may not.
  assert.equal((await record(COMMAND, ON_LIST, 'out')).length, 1)
  for (const user of [OFFICER, INACTIVE, '']) await assert.rejects(record(user, ON_LIST, 'in'), /row-level security/)
  // Someone kept for later is on no programme, so there is nothing to check them in to.
  await assert.rejects(record(VICTOR, SAVED_ONLY, 'in'), /Add this person to a programme/)
  await assert.rejects(record(VICTOR, id(99), 'in'), /no longer on the access list/)
  await assert.rejects(record(VICTOR, ON_LIST, 'maybe'), /check constraint/)

  // Every active officer reads the record; nobody changes or removes it.
  assert.equal((await as(OFFICER, 'SELECT id FROM theatre_vip_attendance')).length, 4)
  assert.equal((await as(INACTIVE, 'SELECT id FROM theatre_vip_attendance')).length, 0)
  await assert.rejects(as(VICTOR, `UPDATE theatre_vip_attendance SET action = 'out' WHERE id = $1`, [row.id]), /permission denied/)
  await assert.rejects(as(VICTOR, 'DELETE FROM theatre_vip_attendance WHERE id = $1', [row.id]), /permission denied/)

  // Taking the person off the list keeps their record, name and all.
  await db.query('DELETE FROM theatre_vips WHERE id = $1', [ON_LIST])
  const kept = (await db.query('SELECT vip_id, vip_name FROM theatre_vip_attendance')).rows
  assert.equal(kept.length, 4)
  assert.ok(kept.every(one => one.vip_id === null && one.vip_name === 'Tunde Akinyemi'))
  await db.close()
})
