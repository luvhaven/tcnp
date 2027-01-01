// 20270101150000: a Tango member puts existing Cheetahs and drivers on a
// programme they are active on, a HOP on the one they head, and nothing else.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
let PGlite = null
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || '@electric-sql/pglite')) } catch { /* skipped below */ }

const read = name => fs.readFileSync(`supabase/migrations/${name}`, 'utf8')
const migration = read('20270101150000_tango_members_reuse_fleet.sql')
const drivers = read('20261116193000_tango_drivers.sql')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [MEMBER, ENDED, CLOSED_ONLY, OTHER_UNIT, HOP, PAST_HOP, LEFT_HOP, OPEN, OTHER_OPEN, CLOSED, HOP_OPEN, CAR1, CAR2, RETIRED, ADE, BISI, SUSPENDED] = [1, 2, 3, 4, 5, 6, 7, 11, 12, 13, 14, 21, 22, 23, 31, 32, 33].map(uuid)

test('the migration only adds reads for a HOP: no table change, nothing for signed-out visitors', () => {
  const sql = migration.replace(/--.*$/gm, '')
  assert.doesNotMatch(sql, /\b(ALTER TABLE|CREATE TABLE|TRIGGER|DELETE|GRANT (ALL|INSERT|UPDATE))\b/)
  const policies = sql.match(/CREATE POLICY[^;]+;/g)
  assert.equal(policies.length, 2)
  for (const policy of policies) assert.match(policy, /ON public\.tango_driver(s|_assignments)\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.heads_an_open_programme\(\)\)\);/)
  assert.doesNotMatch(sql, /licence_number/)
  assert.equal(sql.match(/SECURITY DEFINER\s+SET search_path = public, pg_temp/g).length, 6)
  assert.equal(sql.match(/REVOKE ALL ON FUNCTION[^;]+FROM PUBLIC, anon/g).length, 4)
})

test('the driver list keeps the deployed body, with the HOP let in', () => {
  const body = (text, tag) => text.slice(text.indexOf('CREATE OR REPLACE FUNCTION public.tango_driver_roster()')).split(tag)[1].replace(/\s+/g, ' ')
  const before = body(read('20261213120000_platform_controls_and_test_mode.sql'), '$body$')
  const after = body(migration, '$body$')
  assert.equal(after
    .replace(' OR public.heads_an_open_programme()) THEN', ') THEN')
    .replace("Only Tango members, Command and a programme''s HOP can", 'Only Tango members and Command can'), before)
})

test('actual PostgreSQL: a Tango member reuses Cheetahs and drivers on their own programme only', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  // The deployed guard and its trigger, as they stand in the repo.
  const guard = drivers.slice(drivers.indexOf('CREATE OR REPLACE FUNCTION public.guard_tango_driver_assignment()'), drivers.indexOf('-- 5b. Journey allocations'))
  const blocker = read('20261220130000_tango_driver_allow_missing_licence.sql')
  const members = read('20261214140000_tango_programme_members_add.sql')
  const hop = read('20261222180000_programme_hop.sql')
  const heads = hop.slice(hop.indexOf('CREATE OR REPLACE FUNCTION public.is_programme_head('), hop.indexOf('CREATE OR REPLACE FUNCTION public.is_journey_programme_head('))
  const indexes = drivers.slice(drivers.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS idx_tango_driver_assignments_one_per_programme'), drivers.indexOf('CREATE INDEX IF NOT EXISTS idx_tango_driver_assignments_driver'))
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, tango boolean, active boolean DEFAULT true);
    CREATE TABLE public.programs(id uuid PRIMARY KEY, status text, start_date date, end_date date, hop_user_id uuid);
    CREATE TABLE public.title_assignments(user_id uuid, program_id uuid, is_active boolean);
    CREATE TABLE public.cheetahs(id uuid PRIMARY KEY, call_sign text, status text, mileage int, program_id uuid);
    CREATE TABLE public.tango_drivers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text, phone text, alt_phone text, partner_id uuid, engagement_type text, status text, notes text, updated_at timestamptz, is_test boolean NOT NULL DEFAULT false, created_by uuid);
    CREATE TABLE public.tango_driver_licences(driver_id uuid PRIMARY KEY, expires_on date, licence_number text, licence_class text, verified_at timestamptz);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
    CREATE TABLE public.tango_driver_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid NOT NULL, driver_id uuid NOT NULL, cheetah_id uuid, role text NOT NULL, starts_at timestamptz, ends_at timestamptz, status text NOT NULL, notes text, assigned_by uuid);
    ALTER TABLE public.cheetahs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.tango_driver_assignments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.tango_drivers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.tango_driver_licences ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE POLICY read_all ON public.cheetahs FOR SELECT TO authenticated USING (true);
    CREATE FUNCTION public.is_unit_member(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.tango AND unit_slug = 'tango') $$;
    CREATE FUNCTION public.is_program_active_officer(target_user uuid, target_program uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.title_assignments a WHERE a.program_id = target_program AND a.user_id = target_user AND a.is_active) $$;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.test_scope() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'live' $$;
    CREATE FUNCTION public.tango_licence_state(expires date, needed date) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'valid' $$;
    CREATE FUNCTION public.is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.active) $$;
    -- The deployed reads: Tango and Command only.
    CREATE POLICY tango_read ON public.tango_drivers FOR SELECT TO authenticated USING (public.is_admin() OR public.is_unit_member('tango'));
    CREATE POLICY tango_read ON public.tango_driver_assignments FOR SELECT TO authenticated USING (public.is_admin() OR public.is_unit_member('tango'));
    GRANT USAGE ON SCHEMA public, auth, storage TO authenticated, anon;
    GRANT ALL ON public.cheetahs, public.tango_driver_assignments, public.tango_drivers, public.tango_driver_licences, storage.objects TO authenticated;
    INSERT INTO public.users VALUES ('${MEMBER}',true),('${ENDED}',true),('${CLOSED_ONLY}',true),('${OTHER_UNIT}',false),('${HOP}',false),('${PAST_HOP}',false);
    INSERT INTO public.users VALUES ('${LEFT_HOP}',false,false);
    INSERT INTO public.programs VALUES ('${OPEN}','Active',current_date,current_date+5),('${OTHER_OPEN}','planning',current_date,current_date+5),('${CLOSED}','completed',current_date,current_date);
    INSERT INTO public.programs VALUES ('${HOP_OPEN}','Active',current_date,current_date+5,'${HOP}'),('${uuid(15)}','completed',current_date,current_date,'${PAST_HOP}'),('${uuid(16)}','Active',current_date,current_date,'${LEFT_HOP}');
    INSERT INTO public.title_assignments VALUES ('${MEMBER}','${OPEN}',true),('${MEMBER}','${CLOSED}',true),('${ENDED}','${OPEN}',false),('${CLOSED_ONLY}','${CLOSED}',true),('${OTHER_UNIT}','${OPEN}',true);
    INSERT INTO public.cheetahs VALUES ('${CAR1}','CHEETAH-001','available',12000,'${CLOSED}'),('${CAR2}','CHEETAH-002','in_use',5,null),('${RETIRED}','CHEETAH-003','retired',9,null);
    INSERT INTO public.tango_drivers(id, full_name, status) VALUES ('${ADE}','Ade','available'),('${BISI}','Bisi','available'),('${SUSPENDED}','Sani','suspended');
    INSERT INTO public.tango_driver_licences(driver_id, licence_number) VALUES ('${ADE}','LAG-1');
  `)
  await db.exec(`${blocker}\n${guard}\n${indexes}\n${heads}`)
  await db.exec(members)
  await db.exec(migration)
  await db.exec(migration) // repeatable

  async function as(userId, fn, role = 'authenticated') {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SET ROLE ${role};`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  const putCars = (programme, cars) => db.query('SELECT public.tango_put_cheetahs_on_programme($1, $2) AS n', [programme, cars]).then(result => result.rows[0].n)
  const roster = (programme, people, cars = people.map(() => null)) => db.query('SELECT public.tango_roster_drivers($1, $2, $3) AS n', [programme, people, cars]).then(result => result.rows[0].n)
  const mine = () => db.query('SELECT public.tango_programmes_to_add_to() AS id').then(result => result.rows.map(row => row.id))
  const refused = error => error.code === '42501'

  await t.test('only the open programmes they are active on are offered', async () => {
    assert.deepEqual(await as(MEMBER, mine), [OPEN])
    assert.deepEqual(await as(HOP, mine), [HOP_OPEN], 'a HOP: the programme they head')
    for (const officer of [ENDED, CLOSED_ONLY, OTHER_UNIT, PAST_HOP, LEFT_HOP]) assert.deepEqual(await as(officer, mine), [])
  })

  await t.test('a Cheetah changes programme and nothing else; a retired one stays out', async () => {
    assert.equal(await as(MEMBER, () => putCars(OPEN, [CAR1, CAR2, RETIRED])), 2)
    const { rows } = await db.query('SELECT call_sign, status, mileage, program_id FROM public.cheetahs ORDER BY call_sign')
    assert.deepEqual(rows, [
      { call_sign: 'CHEETAH-001', status: 'available', mileage: 12000, program_id: OPEN },
      { call_sign: 'CHEETAH-002', status: 'in_use', mileage: 5, program_id: OPEN },
      { call_sign: 'CHEETAH-003', status: 'retired', mileage: 9, program_id: null },
    ])
  })

  await t.test('drivers join in the member\'s own name, and nobody joins twice', async () => {
    assert.equal(await as(MEMBER, () => roster(OPEN, [ADE, BISI], [CAR1, null])), 2)
    assert.equal(await as(MEMBER, () => roster(OPEN, [ADE])), 0)
    const { rows } = await db.query('SELECT driver_id, cheetah_id, role, status, assigned_by FROM public.tango_driver_assignments ORDER BY driver_id')
    assert.deepEqual(rows, [
      { driver_id: ADE, cheetah_id: CAR1, role: 'primary', status: 'assigned', assigned_by: MEMBER },
      { driver_id: BISI, cheetah_id: null, role: 'primary', status: 'assigned', assigned_by: MEMBER },
    ])
  })

  await t.test('the driver guard still applies, and one refusal saves nobody', async () => {
    await db.exec('DELETE FROM public.tango_driver_assignments WHERE true')
    await assert.rejects(as(MEMBER, () => roster(OPEN, [ADE, SUSPENDED])), error => error.code === '23514' && error.hint === 'tango_driver_guard' && /suspended/.test(error.message))
    assert.equal((await db.query('SELECT count(*)::int AS n FROM public.tango_driver_assignments')).rows[0].n, 0)
  })

  await t.test('everyone else, and every other programme, is refused', async () => {
    for (const [officer, programme] of [[MEMBER, OTHER_OPEN], [MEMBER, CLOSED], [MEMBER, null], [ENDED, OPEN], [CLOSED_ONLY, CLOSED], [OTHER_UNIT, OPEN], [HOP, OPEN], [MEMBER, HOP_OPEN], [PAST_HOP, uuid(15)], [LEFT_HOP, uuid(16)]]) {
      await assert.rejects(as(officer, () => putCars(programme, [CAR1])), refused)
      await assert.rejects(as(officer, () => roster(programme, [ADE])), refused)
    }
    for (const call of [mine, () => putCars(OPEN, [CAR1]), () => roster(OPEN, [ADE])]) await assert.rejects(as('', call, 'anon'), refused)
    for (const call of [() => putCars(OPEN, []), () => roster(OPEN, [ADE], [])]) await assert.rejects(as(MEMBER, call), error => error.code === '22023')
  })

  await t.test('a HOP puts cars and drivers on their own programme, and can add new ones', async () => {
    assert.equal(await as(HOP, () => putCars(HOP_OPEN, [CAR2])), 1)
    assert.equal(await as(HOP, () => roster(HOP_OPEN, [BISI], [CAR2])), 1)
    await as(HOP, async () => {
      assert.deepEqual((await db.query(`SELECT assigned_by FROM public.tango_driver_assignments WHERE program_id = '${HOP_OPEN}'`)).rows, [{ assigned_by: HOP }])
      await db.query(`INSERT INTO public.cheetahs(id, call_sign, program_id) VALUES ('${uuid(24)}','CHEETAH-004','${HOP_OPEN}')`)
      const added = await db.query(`INSERT INTO public.tango_drivers(full_name, created_by) VALUES ('Brand New','${HOP}') RETURNING id`)
      assert.equal(added.rows.length, 1)
      await db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('tango-driver-photos','x.jpg')`)
      assert.equal((await db.query(`UPDATE public.tango_drivers SET phone = '1' WHERE id = $1 RETURNING id`, [added.rows[0].id])).rows.length, 1)
    })
  })

  await t.test('a HOP sees drivers to choose from, never a licence number, and only while the programme is open', async () => {
    const seen = () => db.query('SELECT * FROM public.tango_driver_roster()').then(result => result.rows)
    const list = await as(HOP, seen)
    assert.deepEqual(list.map(row => row.full_name), ['Ade', 'Bisi', 'Brand New', 'Sani'])
    assert.ok(!('licence_number' in list[0]))
    await as(HOP, async () => {
      assert.equal((await db.query('SELECT driver_id FROM public.tango_driver_licences')).rows.length, 0)
      assert.equal((await db.query(`UPDATE public.tango_drivers SET full_name = 'x' WHERE id = '${ADE}' RETURNING id`)).rows.length, 0)
      assert.equal((await db.query('DELETE FROM public.tango_drivers WHERE true RETURNING id')).rows.length, 0)
      assert.equal((await db.query('UPDATE public.tango_driver_assignments SET status = status WHERE true RETURNING id')).rows.length, 0)
      assert.equal((await db.query('DELETE FROM public.tango_driver_assignments WHERE true RETURNING id')).rows.length, 0)
      assert.equal((await db.query('UPDATE public.cheetahs SET mileage = 0 WHERE true RETURNING id')).rows.length, 0)
    })
    for (const officer of [PAST_HOP, LEFT_HOP, OTHER_UNIT]) {
      await assert.rejects(as(officer, seen), refused)
      await as(officer, async () => {
        assert.equal((await db.query('SELECT id FROM public.tango_drivers')).rows.length, 0)
        assert.equal((await db.query('SELECT id FROM public.tango_driver_assignments')).rows.length, 0)
        await assert.rejects(db.query(`INSERT INTO public.cheetahs(id, call_sign) VALUES (gen_random_uuid(), 'NOPE')`), refused)
      })
    }
    assert.equal((await as(MEMBER, seen)).length, 4, 'Tango still sees them')
  })

  await t.test('direct changes stay closed to them', async () => {
    await as(MEMBER, async () => {
      assert.equal((await db.query(`UPDATE public.cheetahs SET mileage = 0 WHERE true RETURNING id`)).rows.length, 0)
      assert.equal((await db.query(`DELETE FROM public.cheetahs WHERE true RETURNING id`)).rows.length, 0)
      await assert.rejects(db.query(`INSERT INTO public.tango_driver_assignments(program_id, driver_id, role, status) VALUES ('${OPEN}','${ADE}','primary','confirmed')`), refused)
    })
  })
})
