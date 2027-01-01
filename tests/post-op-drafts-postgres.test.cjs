const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')

// Optional runtime: see tests/chat-access-postgres.test.cjs.
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const migration = fs.readFileSync('supabase/migrations/20261231120000_post_op_drafts.sql', 'utf8')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADA, BEN, PAPA, TRIP, ERRAND] = [1, 2, 20, 30, 31].map(uuid)

test('actual PostgreSQL: drafts are private, one a Papa, and a sent report cannot be changed by its author', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed.' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    CREATE TABLE public.users(id uuid PRIMARY KEY);
    CREATE TABLE public.papas(id uuid PRIMARY KEY);
    CREATE TABLE public.journeys(id uuid PRIMARY KEY, papa_id uuid REFERENCES public.papas(id) ON DELETE CASCADE);
    CREATE TABLE public.do_feedback_forms(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), journey_id uuid REFERENCES public.journeys(id) ON DELETE CASCADE,
      submitted_by uuid REFERENCES public.users(id) ON DELETE SET NULL, principal_wellbeing text NOT NULL);
    INSERT INTO public.users VALUES ('${ADA}'), ('${BEN}');
    INSERT INTO public.papas VALUES ('${PAPA}');
    INSERT INTO public.journeys VALUES ('${TRIP}', '${PAPA}'), ('${ERRAND}', null);
    INSERT INTO public.do_feedback_forms(journey_id, submitted_by, principal_wellbeing) VALUES ('${TRIP}', '${ADA}', 'Well');
  `)
  await db.exec(migration)
  await db.exec(migration) // repeatable
  const as = async (role, sql) => { await db.exec(`SET ROLE ${role}`); try { return await db.query(sql) } finally { await db.exec('RESET ROLE') } }
  const save = (user, words, papa = PAPA, journey = null) => as('service_role', `
    INSERT INTO public.do_feedback_drafts(user_id, report_key, papa_id, journey_id, content) VALUES ('${user}', '${papa ? `papa:${papa}` : `journey:${journey}`}', ${papa ? `'${papa}'` : 'null'}, ${journey ? `'${journey}'` : 'null'}, '{"w":"${words}"}')
    ON CONFLICT (user_id, report_key) DO UPDATE SET content = EXCLUDED.content`)
  const drafts = async () => (await db.query("SELECT user_id, content->>'w' AS w FROM public.do_feedback_drafts ORDER BY user_id, report_key")).rows.map(row => `${row.user_id === ADA ? 'Ada' : 'Ben'}:${row.w}`)

  await save(ADA, 'first'); await save(ADA, 'second'); await save(BEN, 'his'); await save(BEN, 'errand', null, ERRAND)
  assert.deepEqual((await drafts()).sort(), ['Ada:second', 'Ben:errand', 'Ben:his'])
  await assert.rejects(save(ADA, 'both', PAPA, ERRAND), error => error.code === '23514')

  for (const role of ['anon', 'authenticated']) {
    for (const sql of ['SELECT * FROM public.do_feedback_drafts', 'DELETE FROM public.do_feedback_drafts WHERE true',
      "UPDATE public.do_feedback_forms SET principal_wellbeing = 'x' WHERE true", 'DELETE FROM public.do_feedback_forms WHERE true']) {
      await assert.rejects(as(role, sql), error => error.code === '42501', `${role}: ${sql}`)
    }
  }
  assert.equal((await as('authenticated', 'SELECT * FROM public.do_feedback_forms')).rows.length, 1, 'reading is as it was')

  // Nothing is left behind, and a draft never stands in the way.
  await db.query('DELETE FROM public.users WHERE id = $1', [BEN])
  assert.deepEqual(await drafts(), ['Ada:second'])
  await db.query('DELETE FROM public.papas WHERE id = $1', [PAPA])
  assert.deepEqual(await drafts(), [])
})
