const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
let PGlite
// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
for (const runtime of [process.env.CHAT_POSTGRES_RUNTIME, path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'), '@electric-sql/pglite']) {
  if (PGlite || !runtime) continue
  try { ({ PGlite } = require(runtime)) } catch { /* skipped below */ }
}

test('actual PostgreSQL: an officer edits their own profile but not the fields an administrator manages', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '') $$;
    CREATE TABLE public.users (id text PRIMARY KEY, full_name text, phone text, email text, role text, oscar text, unit text, team text,
      activation_status text, is_active boolean, current_title_id text, is_team_head boolean);
    INSERT INTO public.users VALUES
      ('me', 'A', '1', 'me@example.test', 'viewer', 'Command', 'command', 'swift', 'active', true, NULL, true),
      ('other', 'B', '2', 'other@example.test', 'viewer', 'Command', 'command', 'swift', 'active', true, NULL, false);`)
  const migration = fs.readFileSync('supabase/migrations/20261229090000_profile_guard_covers_email.sql', 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  await db.exec(`CREATE TRIGGER users_guard_self_privileged_columns BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.guard_user_self_privileged_columns();`)
  const as = uid => db.query("SELECT set_config('test.uid', $1, false)", [uid])
  const set = (id, sql) => db.query(`UPDATE public.users SET ${sql} WHERE id = '${id}'`)

  await as('me')
  for (const change of ["email = 'new@example.test'", 'email = NULL', "email = 'ME@example.test'", "full_name = 'C', email = 'new@example.test'",
    "role = 'admin'", "oscar = 'Serial Oscar'", "unit = 'serial'", "team = 'wisdom'", "activation_status = 'pending'", 'is_active = false', "current_title_id = 't'"]) {
    await assert.rejects(set('me', change), /Privileged account fields/, change)
  }
  await set('me', "full_name = 'Ada', phone = '3', email = 'me@example.test'")
  await set('me', 'is_team_head = false')
  await assert.rejects(set('me', 'is_team_head = true'), /Privileged account fields/)

  // Only the officer's own row is covered here: who may edit someone else is the row policies' job.
  await set('other', "email = 'b@example.test', current_title_id = 't'")
  assert.deepEqual((await db.query("SELECT email, current_title_id FROM public.users WHERE id = 'other'")).rows, [{ email: 'b@example.test', current_title_id: 't' }])

  // The admin routes write with the service role, where there is no signed-in user.
  await as('')
  await set('me', "email = 'changed@example.test', role = 'command'")
  assert.deepEqual((await db.query("SELECT full_name, phone, email, role FROM public.users WHERE id = 'me'")).rows,
    [{ full_name: 'Ada', phone: '3', email: 'changed@example.test', role: 'command' }])
})
