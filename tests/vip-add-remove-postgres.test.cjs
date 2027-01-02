// Who may add to and remove from the access list, as the database enforces it
// (migration 20270102190000): an admin and the head of Victor, nobody else.
// Checking in and out is for every member of Victor.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const id = n => `72000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(1), VICTOR_HEAD = id(2), VICTOR_SUB = id(3), ALPHA_HEAD = id(4), COMMAND = id(5), MEMBER = id(6), OUTSIDER = id(7)
const PROGRAMME = id(50)
const MIGRATION = fs.readFileSync('supabase/migrations/20270102190000_vip_add_remove_admin_and_victor_head.sql', 'utf8')

test('an admin and the Victor head add and remove; those who could before can still edit, and no more', { skip: !PGlite }, async () => {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user', true),'')::uuid $$;
    CREATE TYPE public.user_role AS ENUM ('super_admin','dev_admin','admin','captain','head_of_command','viewer');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text, role public.user_role DEFAULT 'viewer', unit text, level text);
    CREATE TABLE programs(id uuid PRIMARY KEY);
    CREATE TABLE theatre_vips(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text NOT NULL, program_id uuid);
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid()) $$;
    CREATE FUNCTION is_unit_member(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND unit = unit_slug) $$;
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND role = 'admin') $$;
    CREATE FUNCTION is_unit_head(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT is_platform_admin() OR EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND unit = unit_slug AND level = 'head') $$;
    CREATE FUNCTION can_coordinate_unit(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT is_platform_admin() OR EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND unit = unit_slug AND level IN ('head','sub_lead')) $$;
    CREATE FUNCTION can_work_unit_programme(unit_slug text, target_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated; GRANT SELECT ON users TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON theatre_vips TO authenticated;
    ALTER TABLE theatre_vips ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "All authenticated users can view VIPs" ON theatre_vips FOR SELECT TO authenticated USING (true);
    CREATE POLICY "Leadership can manage VIPs" ON theatre_vips FOR ALL USING (true);
    INSERT INTO users(id, role) VALUES ('${ADMIN}', 'admin'), ('${COMMAND}', 'head_of_command');
    INSERT INTO users(id, unit, level) VALUES ('${VICTOR_HEAD}', 'victor', 'head'), ('${VICTOR_SUB}', 'victor', 'sub_lead'), ('${ALPHA_HEAD}', 'alpha', 'head'), ('${MEMBER}', 'victor', 'member'), ('${OUTSIDER}', 'tango', 'member');`)
  await db.exec(`INSERT INTO programs VALUES ('${PROGRAMME}');`)
  await db.exec(fs.readFileSync('supabase/migrations/20270102170000_vip_check_in.sql', 'utf8'))
  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // safe to run twice
  const policies = (await db.query(`SELECT policyname, cmd FROM pg_policies WHERE tablename = 'theatre_vips' ORDER BY cmd`)).rows.map(row => row.cmd)
  assert.deepEqual(policies, ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], 'the old catch-all policy is gone')

  const as = async (user, sql, params = []) => {
    await db.query(`SELECT set_config('test.user', $1, false)`, [user])
    await db.exec('SET ROLE authenticated')
    try { return (await db.query(sql, params)).rows } finally { await db.exec('RESET ROLE') }
  }
  const add = user => as(user, `INSERT INTO theatre_vips (full_name, program_id) VALUES ('Guest', $1) RETURNING id`, [PROGRAMME])
  const edit = (user, row) => as(user, `UPDATE theatre_vips SET full_name = 'Edited' WHERE id = $1 RETURNING id`, [row])
  const remove = (user, row) => as(user, 'DELETE FROM theatre_vips WHERE id = $1 RETURNING id', [row])

  for (const user of [ADMIN, VICTOR_HEAD]) {
    const [row] = await add(user)
    assert.equal((await edit(user, row.id)).length, 1)
    assert.equal((await remove(user, row.id)).length, 1)
  }
  const [kept] = await add(VICTOR_HEAD)
  for (const user of [VICTOR_SUB, ALPHA_HEAD, COMMAND, MEMBER, '']) {
    await assert.rejects(add(user), /row-level security/, 'cannot add')
    assert.equal((await remove(user, kept.id)).length, 0, 'cannot remove')
  }
  // Editing stays with those who had it.
  for (const user of [VICTOR_SUB, ALPHA_HEAD, COMMAND]) assert.equal((await edit(user, kept.id)).length, 1)
  for (const user of [MEMBER, '']) assert.equal((await edit(user, kept.id)).length, 0)
  assert.equal((await as(MEMBER, 'SELECT id FROM theatre_vips')).length, 1, 'everyone still reads the list')

  // Checking in and out: every member of Victor, and those who could before. Not an officer of another unit.
  const checkIn = user => as(user, `INSERT INTO theatre_vip_attendance (vip_id, action) VALUES ($1, 'in') RETURNING done_by`, [kept.id])
  for (const user of [MEMBER, VICTOR_SUB, VICTOR_HEAD, ADMIN, COMMAND, ALPHA_HEAD]) assert.equal((await checkIn(user))[0].done_by, user)
  await assert.rejects(checkIn(OUTSIDER), /row-level security/)
  await assert.rejects(checkIn(''), /row-level security/)
  assert.deepEqual((await db.query(`SELECT policyname FROM pg_policies WHERE tablename = 'theatre_vip_attendance' AND cmd = 'INSERT'`)).rows.map(row => row.policyname), ['Victor members record VIP attendance'])
  await db.close()
})
