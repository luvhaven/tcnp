const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

let PGlite
try {
  ;({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite')))
} catch {}

const MIGRATION = 'supabase/migrations/20261129120000_recognition_and_feedback.sql'
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = U(1), ALPHA_HEAD = U(2), ALPHA = U(3), TANGO = U(4), VIEWER = U(5), INACTIVE = U(6), DEN = U(7)
const UNIT_ALPHA = U(20), UNIT_TANGO = U(21), VENDOR = U(30), PROGRAM = U(40)

test('recognition migration: vendor feedback, department ratings and award voting rules', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  // The slice of the live schema these tables rely on, with the helpers as they behave on live.
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL, is_active boolean NOT NULL DEFAULT true, activation_status text NOT NULL DEFAULT 'active');
    CREATE TABLE public.units (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, name text, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.unit_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid REFERENCES public.units(id), user_id uuid REFERENCES public.users(id), access_level text NOT NULL, status text NOT NULL DEFAULT 'active');
    CREATE TABLE public.vendors (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE public.programs (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE FUNCTION public.me_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT role FROM public.users WHERE id = auth.uid() AND is_active AND activation_status = 'active' $$;
    CREATE FUNCTION public.is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT public.me_role() IS NOT NULL $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT coalesce(public.me_role() IN ('super_admin','admin','captain'), false) $$;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT coalesce(public.me_role() IN ('super_admin','admin','captain','command'), false) $$;
    CREATE FUNCTION public.has_any_role(roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT coalesce(public.me_role() = ANY(roles), false) $$;
    CREATE FUNCTION public.can_manage_unit(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.unit_memberships m JOIN public.units u ON u.id = m.unit_id
         WHERE u.slug = unit_slug AND m.user_id = auth.uid() AND m.status = 'active' AND m.access_level = 'head') $$;
    INSERT INTO public.users (id, role) VALUES
      ('${ADMIN}','admin'), ('${ALPHA_HEAD}','head_alpha_oscar'), ('${ALPHA}','alpha_oscar'), ('${TANGO}','tango_oscar'), ('${VIEWER}','viewer'), ('${DEN}','noscar_den');
    INSERT INTO public.users (id, role, is_active) VALUES ('${INACTIVE}','viewer', false);
    INSERT INTO public.units (id, slug, name) VALUES ('${UNIT_ALPHA}','alpha','Alpha Oscar'), ('${UNIT_TANGO}','tango','Tango Oscar');
    INSERT INTO public.unit_memberships (unit_id, user_id, access_level) VALUES
      ('${UNIT_ALPHA}','${ALPHA_HEAD}','head'), ('${UNIT_ALPHA}','${ALPHA}','member'), ('${UNIT_TANGO}','${TANGO}','member');
    INSERT INTO public.vendors VALUES ('${VENDOR}','Demo Kitchen');
    INSERT INTO public.programs VALUES ('${PROGRAM}','Demo Programme');
  `)
  await db.exec(fs.readFileSync(MIGRATION, 'utf8').replace(/NOTIFY pgrst[^;]*;/g, ''))
  await db.exec(`
    GRANT USAGE ON SCHEMA public, auth TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
  `)
  const as = async (id, sql, params = []) => {
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.user_id', '${id}', false);`)
    try { return await db.query(sql, params) } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user_id', '', false);`) }
  }
  const refused = async (id, sql, params = []) => {
    try { await as(id, sql, params) } catch { return true }
    return false
  }

  // Vendor feedback: anyone active may rate; comments are private to the reviewer, leadership and vendor managers.
  await as(VIEWER, `INSERT INTO public.vendor_feedback (vendor_id, program_id, reviewer_id, rating, comment) VALUES ($1, $2, $3, 4, 'Hot and on time')`, [VENDOR, PROGRAM, VIEWER])
  assert.ok(await refused(VIEWER, `INSERT INTO public.vendor_feedback (vendor_id, program_id, reviewer_id, rating) VALUES ($1, $2, $3, 2)`, [VENDOR, PROGRAM, VIEWER]), 'one review per vendor per programme')
  assert.ok(await refused(VIEWER, `INSERT INTO public.vendor_feedback (vendor_id, reviewer_id, rating) VALUES ($1, $2, 3)`, [VENDOR, ALPHA]), 'cannot review as someone else')
  assert.ok(await refused(INACTIVE, `INSERT INTO public.vendor_feedback (vendor_id, reviewer_id, rating) VALUES ($1, $2, 3)`, [VENDOR, INACTIVE]), 'inactive account refused')
  assert.equal((await as(ALPHA, `SELECT * FROM public.vendor_feedback`)).rows.length, 0, 'other officers do not read comments')
  assert.equal((await as(DEN, `SELECT * FROM public.vendor_feedback`)).rows.length, 1, 'the Den reads vendor comments')
  const vendorSummary = (await as(ALPHA, `SELECT * FROM public.vendor_rating_summary()`)).rows
  assert.equal(Number(vendorSummary[0].ratings), 1)
  assert.equal(Number(vendorSummary[0].average), 4)

  // Department ratings: never your own department; once a year, editable.
  assert.ok(await refused(ALPHA, `INSERT INTO public.unit_ratings (unit_id, rater_id, year, rating) VALUES ($1, $2, 2026, 5)`, [UNIT_ALPHA, ALPHA]), 'cannot rate own department')
  await as(ALPHA, `INSERT INTO public.unit_ratings (unit_id, rater_id, year, rating, comment) VALUES ($1, $2, 2026, 4, 'Cheetahs were early')`, [UNIT_TANGO, ALPHA])
  await as(ALPHA, `INSERT INTO public.unit_ratings (unit_id, rater_id, year, rating) VALUES ($1, $2, 2026, 5) ON CONFLICT (unit_id, rater_id, year) DO UPDATE SET rating = excluded.rating`, [UNIT_TANGO, ALPHA])
  await as(VIEWER, `INSERT INTO public.unit_ratings (unit_id, rater_id, year, rating) VALUES ($1, $2, 2026, 3)`, [UNIT_TANGO, VIEWER])
  const unitSummary = (await as(TANGO, `SELECT * FROM public.unit_rating_summary(2026)`)).rows
  assert.equal(Number(unitSummary[0].ratings), 2)
  assert.equal(Number(unitSummary[0].average), 4)
  assert.equal((await as(TANGO, `SELECT * FROM public.unit_ratings`)).rows.length, 0, 'a plain member does not read who rated them')
  assert.equal((await as(ALPHA_HEAD, `SELECT * FROM public.unit_ratings WHERE unit_id = $1`, [UNIT_TANGO])).rows.length, 0, 'another unit head does not read them')

  // Awards: leadership runs the categories and nominations; one secret vote each; never for yourself.
  const category = (await as(ADMIN, `INSERT INTO public.award_categories (year, name) VALUES (2026, 'Officer of the Year') RETURNING id`)).rows[0].id
  assert.ok(await refused(ALPHA, `INSERT INTO public.award_categories (year, name) VALUES (2026, 'Self-made award')`), 'only leadership creates categories')
  assert.ok(await refused(ALPHA, `INSERT INTO public.award_nominees (category_id, user_id) VALUES ($1, $2)`, [category, ALPHA]), 'officers cannot nominate')
  await as(ADMIN, `INSERT INTO public.award_nominees (category_id, user_id, evidence) VALUES ($1, $2, '{"score": 120}'), ($1, $3, '{"score": 95}')`, [category, ALPHA, TANGO])
  assert.ok(await refused(VIEWER, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $3)`, [category, VIEWER, ALPHA]), 'no voting before voting opens')
  await as(ADMIN, `UPDATE public.award_categories SET status = 'voting' WHERE id = $1`, [category])
  assert.ok(await refused(ADMIN, `INSERT INTO public.award_nominees (category_id, user_id) VALUES ($1, $2)`, [category, VIEWER]), 'nominations close when voting opens')
  assert.ok(await refused(ALPHA, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $2)`, [category, ALPHA]), 'a nominee cannot vote for themselves')
  assert.ok(await refused(VIEWER, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $3)`, [category, VIEWER, VIEWER]), 'only nominees can receive votes')
  await as(ALPHA, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $3)`, [category, ALPHA, TANGO])
  await as(VIEWER, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $3)`, [category, VIEWER, ALPHA])
  await as(DEN, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $3)`, [category, DEN, ALPHA])
  assert.ok(await refused(VIEWER, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $3)`, [category, VIEWER, TANGO]), 'one vote per category')
  await as(VIEWER, `UPDATE public.award_votes SET nominee_user_id = $2 WHERE category_id = $1 AND voter_id = auth.uid()`, [category, TANGO])
  await as(VIEWER, `UPDATE public.award_votes SET nominee_user_id = $2 WHERE category_id = $1 AND voter_id = auth.uid()`, [category, ALPHA])
  assert.ok(await refused(INACTIVE, `INSERT INTO public.award_votes (category_id, voter_id, nominee_user_id) VALUES ($1, $2, $3)`, [category, INACTIVE, ALPHA]), 'inactive account cannot vote')
  assert.equal((await as(ADMIN, `SELECT * FROM public.award_votes`)).rows.length, 0, 'ballots are secret, even from leadership')
  assert.equal((await as(VIEWER, `SELECT * FROM public.award_votes`)).rows.length, 1, 'an officer sees their own vote')
  assert.equal((await as(VIEWER, `SELECT * FROM public.award_results($1)`, [category])).rows.length, 0, 'no tallies for officers while voting')
  assert.equal(Number((await as(VIEWER, `SELECT public.award_turnout($1) AS n`, [category])).rows[0].n), 3)
  const tally = (await as(ADMIN, `SELECT * FROM public.award_results($1)`, [category])).rows
  assert.equal(tally[0].nominee_user_id, ALPHA)
  assert.equal(Number(tally[0].votes), 2)
  assert.ok(await refused(ADMIN, `UPDATE public.award_categories SET winner_user_id = $2 WHERE id = $1`, [category, ALPHA]), 'no winner before voting closes')
  await as(ADMIN, `UPDATE public.award_categories SET status = 'closed', winner_user_id = $2 WHERE id = $1`, [category, ALPHA])
  assert.ok(await refused(ADMIN, `UPDATE public.award_categories SET winner_user_id = $2 WHERE id = $1`, [category, VIEWER]), 'the winner must be a nominee')
  assert.ok(await refused(VIEWER, `UPDATE public.award_votes SET nominee_user_id = $2 WHERE category_id = $1`, [category, TANGO]) || (await as(VIEWER, `SELECT nominee_user_id FROM public.award_votes`)).rows[0].nominee_user_id === ALPHA, 'votes are frozen once closed')
  assert.equal((await as(VIEWER, `SELECT * FROM public.award_results($1)`, [category])).rows.length, 2, 'results open to all once closed')
})
