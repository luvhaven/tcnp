const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
let PGlite = null
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || '@electric-sql/pglite')) } catch { /* skipped below */ }

const migration = fs.readFileSync('supabase/migrations/20261214140000_tango_programme_members_add.sql', 'utf8')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ON_PROGRAMME, NOT_ON_PROGRAMME, ON_CLOSED_ONLY, OTHER_UNIT, HEAD, OPEN, CLOSED] = [1, 2, 3, 4, 5, 11, 12].map(uuid)

test('the app shows Add, and only Add, to Tango members on a programme', () => {
  const hook = fs.readFileSync('hooks/useUnitAccess.ts', 'utf8')
  assert.match(hook, /rpc\('is_tango_programme_member'\)/)
  assert.match(hook, /if \(error\) return false/, 'before the migration the answer is no, not an error')
  const drivers = fs.readFileSync('components/tango/DriversPanel.tsx', 'utf8')
  assert.match(drivers, /\{canAdd && \(\s*<Button type="button" onClick=\{openCreate\}/)
  assert.match(drivers, /canAdd = canEdit,/)
  const cheetahs = fs.readFileSync('app/(dashboard)/tango/CheetahsClient.tsx', 'utf8')
  assert.match(cheetahs, /const canAdd = canManage \|\| tangoAccess\.canAddRecords/)
  assert.match(cheetahs, /actions=\{canAdd && \(/)
  assert.match(cheetahs, /\{canManage && \(/, 'edit and delete controls still need canManage')
  const sql = migration.replace(/--.*$/gm, '')
  assert.doesNotMatch(sql, /FOR (ALL|DELETE)/, 'no delete, no blanket access')
})

test('actual PostgreSQL: a Tango member on an open programme can add a driver and a Cheetah', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, tango text);
    CREATE TABLE public.programs(id uuid PRIMARY KEY, status text);
    CREATE TABLE public.title_assignments(user_id uuid, program_id uuid, is_active boolean);
    CREATE TABLE public.cheetahs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), call_sign text);
    CREATE TABLE public.tango_drivers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text, created_by uuid DEFAULT auth.uid());
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
    ALTER TABLE public.cheetahs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.tango_drivers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    -- The deployed rules this builds on, reduced to what matters here.
    CREATE FUNCTION public.is_unit_member(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.tango IN ('member', 'head') AND unit_slug = 'tango') $$;
    CREATE FUNCTION public.is_program_active_officer(target_user uuid, target_program uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.title_assignments a WHERE a.program_id = target_program AND a.user_id = target_user AND a.is_active) $$;
    CREATE POLICY read_all ON public.cheetahs FOR SELECT TO authenticated USING (true);
    CREATE POLICY read_all ON public.tango_drivers FOR SELECT TO authenticated USING (true);
    CREATE POLICY head_manage ON public.tango_drivers FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.tango = 'head'))
      WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.tango = 'head'));
    GRANT USAGE ON SCHEMA public, auth, storage TO authenticated, anon;
    GRANT ALL ON public.cheetahs, public.tango_drivers, storage.objects TO authenticated;
    GRANT SELECT ON public.users TO authenticated;
    INSERT INTO public.users VALUES ('${ON_PROGRAMME}','member'),('${NOT_ON_PROGRAMME}','member'),('${ON_CLOSED_ONLY}','member'),('${OTHER_UNIT}',null),('${HEAD}','head');
    INSERT INTO public.programs VALUES ('${OPEN}','Active'),('${CLOSED}','completed');
    INSERT INTO public.title_assignments VALUES
      ('${ON_PROGRAMME}','${OPEN}',true), ('${NOT_ON_PROGRAMME}','${OPEN}',false),
      ('${ON_CLOSED_ONLY}','${CLOSED}',true), ('${OTHER_UNIT}','${OPEN}',true);
  `)
  await db.exec(migration)
  await db.exec(migration) // repeatable

  async function as(userId, fn) {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SET ROLE authenticated;`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  const member = () => db.query('SELECT public.is_tango_programme_member() AS ok').then(result => result.rows[0].ok)
  const refused = error => error.code === '42501'

  await t.test('only a Tango member who is active on a programme being planned or under way', async () => {
    await as(ON_PROGRAMME, async () => assert.equal(await member(), true))
    await as(NOT_ON_PROGRAMME, async () => assert.equal(await member(), false, 'an ended assignment'))
    await as(ON_CLOSED_ONLY, async () => assert.equal(await member(), false, 'a finished programme'))
    await as(OTHER_UNIT, async () => assert.equal(await member(), false, 'on the programme but not in Tango'))
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','',false); SET ROLE anon;`)
    try { await assert.rejects(db.query('SELECT public.is_tango_programme_member()'), refused) } finally { await db.exec('RESET ROLE') }
  })

  await t.test('they can add a Cheetah and a driver, and correct the driver they added', async () => {
    await as(ON_PROGRAMME, async () => {
      await db.query(`INSERT INTO public.cheetahs(call_sign) VALUES ('CHEETAH-001')`)
      await db.query(`INSERT INTO public.tango_drivers(full_name, created_by) VALUES ('Driver One', '${ON_PROGRAMME}')`)
      const fixed = await db.query(`UPDATE public.tango_drivers SET full_name = 'Driver 1' WHERE created_by = '${ON_PROGRAMME}' RETURNING id`)
      assert.equal(fixed.rows.length, 1)
      await db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('tango-driver-photos', 'driver.jpg')`)
      await assert.rejects(db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('chat-photos', 'x.jpg')`), refused, 'only the driver photo bucket')
      await assert.rejects(db.query(`INSERT INTO public.tango_drivers(full_name, created_by) VALUES ('Forged', '${HEAD}')`), refused, 'not in someone else\'s name')
    })
  })

  await t.test('they cannot change or delete what others added, or delete anything', async () => {
    await as(HEAD, () => db.query(`INSERT INTO public.tango_drivers(full_name, created_by) VALUES ('Head Driver', '${HEAD}')`))
    await as(ON_PROGRAMME, async () => {
      assert.equal((await db.query(`UPDATE public.tango_drivers SET full_name = 'x' WHERE created_by = '${HEAD}' RETURNING id`)).rows.length, 0)
      assert.equal((await db.query(`DELETE FROM public.tango_drivers WHERE true RETURNING id`)).rows.length, 0)
      assert.equal((await db.query(`UPDATE public.cheetahs SET call_sign = 'x' WHERE true RETURNING id`)).rows.length, 0)
      assert.equal((await db.query(`DELETE FROM public.cheetahs WHERE true RETURNING id`)).rows.length, 0)
    })
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM public.tango_drivers`)).rows[0].n, 2)
  })

  await t.test('Tango members who are not on an open programme still cannot add', async () => {
    for (const officer of [NOT_ON_PROGRAMME, ON_CLOSED_ONLY, OTHER_UNIT]) {
      await as(officer, async () => {
        await assert.rejects(db.query(`INSERT INTO public.cheetahs(call_sign) VALUES ('NOPE')`), refused)
        await assert.rejects(db.query(`INSERT INTO public.tango_drivers(full_name, created_by) VALUES ('Nope', '${officer}')`), refused)
        await assert.rejects(db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('tango-driver-photos', 'nope.jpg')`), refused)
      })
    }
  })
})
