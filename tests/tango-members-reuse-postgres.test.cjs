// 20270101150000: a Tango member puts existing Cheetahs and drivers on a
// programme they are active on, and gains nothing else.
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
const [MEMBER, ENDED, CLOSED_ONLY, OTHER_UNIT, OPEN, OTHER_OPEN, CLOSED, CAR1, CAR2, RETIRED, ADE, BISI, SUSPENDED] = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31, 32, 33].map(uuid)

test('the migration adds functions only: no policy, no table change, nothing for signed-out visitors', () => {
  const sql = migration.replace(/--.*$/gm, '')
  assert.doesNotMatch(sql, /\b(POLICY|ALTER TABLE|CREATE TABLE|TRIGGER|DELETE|GRANT (ALL|INSERT|UPDATE))\b/)
  assert.equal(sql.match(/SECURITY DEFINER\s+SET search_path = public, pg_temp/g).length, 3)
  assert.equal(sql.match(/REVOKE ALL ON FUNCTION[^;]+FROM PUBLIC, anon/g).length, 3)
})

test('actual PostgreSQL: a Tango member reuses Cheetahs and drivers on their own programme only', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  // The deployed guard and its trigger, as they stand in the repo.
  const guard = drivers.slice(drivers.indexOf('CREATE OR REPLACE FUNCTION public.guard_tango_driver_assignment()'), drivers.indexOf('-- 5b. Journey allocations'))
  const blocker = read('20261220130000_tango_driver_allow_missing_licence.sql')
  const indexes = drivers.slice(drivers.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS idx_tango_driver_assignments_one_per_programme'), drivers.indexOf('CREATE INDEX IF NOT EXISTS idx_tango_driver_assignments_driver'))
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, tango boolean);
    CREATE TABLE public.programs(id uuid PRIMARY KEY, status text, start_date date, end_date date);
    CREATE TABLE public.title_assignments(user_id uuid, program_id uuid, is_active boolean);
    CREATE TABLE public.cheetahs(id uuid PRIMARY KEY, call_sign text, status text, mileage int, program_id uuid);
    CREATE TABLE public.tango_drivers(id uuid PRIMARY KEY, full_name text, status text);
    CREATE TABLE public.tango_driver_licences(driver_id uuid PRIMARY KEY, expires_on date);
    CREATE TABLE public.tango_driver_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid NOT NULL, driver_id uuid NOT NULL, cheetah_id uuid, role text NOT NULL, starts_at timestamptz, ends_at timestamptz, status text NOT NULL, notes text, assigned_by uuid);
    ALTER TABLE public.cheetahs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.tango_driver_assignments ENABLE ROW LEVEL SECURITY;
    CREATE POLICY read_all ON public.cheetahs FOR SELECT TO authenticated USING (true);
    CREATE POLICY read_all ON public.tango_driver_assignments FOR SELECT TO authenticated USING (true);
    CREATE FUNCTION public.is_unit_member(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.tango AND unit_slug = 'tango') $$;
    CREATE FUNCTION public.is_program_active_officer(target_user uuid, target_program uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.title_assignments a WHERE a.program_id = target_program AND a.user_id = target_user AND a.is_active) $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    GRANT ALL ON public.cheetahs, public.tango_driver_assignments TO authenticated;
    INSERT INTO public.users VALUES ('${MEMBER}',true),('${ENDED}',true),('${CLOSED_ONLY}',true),('${OTHER_UNIT}',false);
    INSERT INTO public.programs VALUES ('${OPEN}','Active',current_date,current_date+5),('${OTHER_OPEN}','planning',current_date,current_date+5),('${CLOSED}','completed',current_date,current_date);
    INSERT INTO public.title_assignments VALUES ('${MEMBER}','${OPEN}',true),('${MEMBER}','${CLOSED}',true),('${ENDED}','${OPEN}',false),('${CLOSED_ONLY}','${CLOSED}',true),('${OTHER_UNIT}','${OPEN}',true);
    INSERT INTO public.cheetahs VALUES ('${CAR1}','CHEETAH-001','available',12000,'${CLOSED}'),('${CAR2}','CHEETAH-002','in_use',5,null),('${RETIRED}','CHEETAH-003','retired',9,null);
    INSERT INTO public.tango_drivers VALUES ('${ADE}','Ade','available'),('${BISI}','Bisi','available'),('${SUSPENDED}','Sani','suspended');
  `)
  await db.exec(`${blocker}\n${guard}\n${indexes}`)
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
    for (const officer of [ENDED, CLOSED_ONLY, OTHER_UNIT]) assert.deepEqual(await as(officer, mine), [])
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
    for (const [officer, programme] of [[MEMBER, OTHER_OPEN], [MEMBER, CLOSED], [MEMBER, null], [ENDED, OPEN], [CLOSED_ONLY, CLOSED], [OTHER_UNIT, OPEN]]) {
      await assert.rejects(as(officer, () => putCars(programme, [CAR1])), refused)
      await assert.rejects(as(officer, () => roster(programme, [ADE])), refused)
    }
    for (const call of [mine, () => putCars(OPEN, [CAR1]), () => roster(OPEN, [ADE])]) await assert.rejects(as('', call, 'anon'), refused)
    for (const call of [() => putCars(OPEN, []), () => roster(OPEN, [ADE], [])]) await assert.rejects(as(MEMBER, call), error => error.code === '22023')
  })

  await t.test('direct changes stay closed to them', async () => {
    await as(MEMBER, async () => {
      assert.equal((await db.query(`UPDATE public.cheetahs SET mileage = 0 WHERE true RETURNING id`)).rows.length, 0)
      assert.equal((await db.query(`DELETE FROM public.cheetahs WHERE true RETURNING id`)).rows.length, 0)
      await assert.rejects(db.query(`INSERT INTO public.tango_driver_assignments(program_id, driver_id, role, status) VALUES ('${OPEN}','${ADE}','primary','confirmed')`), refused)
    })
  })
})
