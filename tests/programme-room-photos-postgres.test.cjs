const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
let PGlite = null
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || '@electric-sql/pglite')) } catch { /* skipped below */ }

const sql = name => fs.readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADMIN, CAPTAIN, HOC, HOO, HOP, DUTY, OUTSIDER, SUSPENDED, SWIFT_HEAD] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(uuid)
const [AFRO, OTHER, PAPA, FAR_PAPA] = [50, 51, 60, 61].map(uuid)

test('actual PostgreSQL: photos in Papa and Music Ministers rooms', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt', true), '')::jsonb, '{}'::jsonb) $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, has_admin_access boolean DEFAULT false, team text, is_team_head boolean DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE public.programs(id uuid PRIMARY KEY, hop_user_id uuid);
    CREATE TABLE public.papas(id uuid PRIMARY KEY, program_id uuid);
    CREATE TABLE public.room(program_id uuid, papa_id uuid, team text, user_id uuid);
    CREATE TABLE public.chat_messages(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid REFERENCES public.users(id), program_id uuid, papa_id uuid,
      team text, content text, attachments jsonb DEFAULT '[]', created_at timestamptz DEFAULT now());
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    -- The deployed rules these build on, reduced to what matters here.
    CREATE FUNCTION public.current_user_platform_rank() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT CASE WHEN u.has_admin_access OR u.role IN ('super_admin','admin','captain','vice_captain') THEN 80 ELSE 0 END
      FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active' $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT coalesce(public.current_user_platform_rank(), 0) >= 80 $$;
    CREATE FUNCTION public.is_programme_head(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.programs p WHERE p.id = target AND p.hop_user_id = auth.uid()) $$;
    CREATE FUNCTION public.can_access_chat_room(target_program_id uuid, target_papa_id uuid, target_team text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active' AND (public.is_platform_admin()
        OR EXISTS (SELECT 1 FROM public.room r WHERE r.user_id = u.id AND r.program_id IS NOT DISTINCT FROM target_program_id AND r.papa_id IS NOT DISTINCT FROM target_papa_id AND r.team IS NOT DISTINCT FROM target_team))) $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(auth.jwt()->>'role','') = 'service_role' $$;
    GRANT USAGE ON SCHEMA public, auth, storage TO authenticated, anon, service_role;
    GRANT ALL ON public.chat_messages, storage.objects TO authenticated;
    INSERT INTO public.users(id, role, team, is_team_head, is_active) VALUES
      ('${ADMIN}','admin',null,false,true), ('${CAPTAIN}','captain',null,false,true), ('${HOC}','head_of_command',null,false,true), ('${HOO}','head_of_operations',null,false,true),
      ('${HOP}','delta_oscar',null,false,true), ('${DUTY}','delta_oscar',null,false,true), ('${OUTSIDER}','head_of_command',null,false,true), ('${SUSPENDED}','head_of_command',null,false,false), ('${SWIFT_HEAD}','tango_oscar','swift',true,true);
    INSERT INTO public.programs VALUES ('${AFRO}','${HOP}'), ('${OTHER}',null);
    INSERT INTO public.papas VALUES ('${PAPA}','${AFRO}'), ('${FAR_PAPA}','${OTHER}');
    INSERT INTO public.room SELECT place.program_id, place.papa_id, place.team, person.id
      FROM (VALUES ('${AFRO}'::uuid,'${PAPA}'::uuid,null), ('${AFRO}',null,'music_ministers'), ('${AFRO}',null,null)) place(program_id, papa_id, team),
           (VALUES ('${HOC}'::uuid), ('${HOO}'), ('${HOP}'), ('${DUTY}'), ('${SUSPENDED}')) person(id);
    INSERT INTO public.room VALUES ('${OTHER}','${FAR_PAPA}',null,'${HOP}'), (null,null,'swift','${SWIFT_HEAD}');
  `)
  await db.exec(sql('20261214130000_team_chat_photos'))
  await db.exec(sql('20261220170000_program_chat_photos'))

  async function as(userId, fn) {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SELECT set_config('test.jwt','{"role":"authenticated"}',false); SET ROLE authenticated;`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  const papaFile = (user, n = 900, papa = PAPA) => `papa/${papa}/${user}/${uuid(n)}.jpg`
  const musicFile = (user, n = 900, program = AFRO) => `music/${program}/${user}/${uuid(n)}.jpg`
  const image = path => [{ type: 'image', path, width: 1600, height: 1200 }]
  const post = (sender, room, attachments) => db.query(
    'INSERT INTO public.chat_messages(sender_id, program_id, papa_id, team, content, attachments) VALUES ($1, $2, $3, $4, $5, $6::jsonb)',
    [sender, room.program ?? null, room.papa ?? null, room.team ?? null, 'Photo', JSON.stringify(attachments)])
  const upload = name => db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('chat-photos', $1)`, [name])
  const visible = () => db.query('SELECT name FROM storage.objects ORDER BY name').then(result => result.rows.map(row => row.name))
  const refused = code => error => error.code === code
  const papaRoom = { program: AFRO, papa: PAPA }, musicRoom = { program: AFRO, team: 'music_ministers' }

  await t.test('before the change nobody can post one there', () => as(ADMIN, async () => {
    await assert.rejects(post(ADMIN, papaRoom, image(papaFile(ADMIN))), refused('42501'))
    await assert.rejects(post(ADMIN, musicRoom, image(musicFile(ADMIN))), refused('42501'))
    await assert.rejects(upload(papaFile(ADMIN)), refused('42501'))
  }))

  await db.exec(sql('20261231160000_programme_room_photos'))
  await db.exec(sql('20261231160000_programme_room_photos')) // repeatable

  await t.test('admins, executives, the Head of Command and HOPs upload and post in both rooms', async () => {
    let n = 900
    for (const person of [ADMIN, CAPTAIN, HOC, HOO, HOP]) await as(person, async () => {
      n += 1
      await upload(papaFile(person, n)); await post(person, papaRoom, image(papaFile(person, n)))
      await upload(musicFile(person, n)); await post(person, musicRoom, image(musicFile(person, n)))
    })
  })

  await t.test('others cannot: an ordinary member, someone outside the room, a suspended account, a HOP elsewhere', async () => {
    for (const person of [DUTY, OUTSIDER, SUSPENDED]) await as(person, async () => {
      await assert.rejects(upload(papaFile(person)), refused('42501'))
      await assert.rejects(upload(musicFile(person)), refused('42501'))
      await assert.rejects(post(person, papaRoom, image(papaFile(person))), refused('42501'))
      await assert.rejects(post(person, musicRoom, image(musicFile(person))), refused('42501'))
    })
    await as(HOP, async () => {
      await assert.rejects(upload(papaFile(HOP, 950, FAR_PAPA)), refused('42501'), 'in that room, but not its HOP')
      await assert.rejects(post(HOP, { program: OTHER, papa: FAR_PAPA }, image(papaFile(HOP, 950, FAR_PAPA))), refused('42501'))
    })
  })

  await t.test('a message carries only the sender\'s own file for that room', () => as(HOC, async () => {
    for (const path of [papaFile(ADMIN), papaFile(HOC, 1, FAR_PAPA), musicFile(HOC), `program/${AFRO}/${HOC}/${uuid(1)}.jpg`, `papa/${PAPA}/${HOC}/../x.jpg`]) {
      await assert.rejects(post(HOC, papaRoom, image(path)), refused('23514'), path)
    }
    await assert.rejects(post(HOC, musicRoom, image(papaFile(HOC))), refused('23514'))
    await assert.rejects(upload(papaFile(ADMIN, 951)), refused('42501'), 'not into another officer\'s folder')
    await assert.rejects(upload(`papa/${uuid(99)}/${HOC}/${uuid(1)}.jpg`), refused('42501'), 'not under a made-up Papa')
    await assert.rejects(upload(`papa/x/${HOC}/${uuid(1)}.jpg`), refused('42501'))
  }))

  await t.test('everyone in the room sees them; nobody else does; the sender or an admin can delete', async () => {
    await as(DUTY, async () => assert.equal((await visible()).length, 10))
    await as(OUTSIDER, async () => assert.deepEqual(await visible(), []))
    await as(SUSPENDED, async () => assert.deepEqual(await visible(), []))
    const mine = papaFile(HOC, 903)
    await as(DUTY, async () => { await db.query('DELETE FROM storage.objects WHERE name = $1', [mine]); assert.ok((await visible()).includes(mine)) })
    await as(HOC, async () => { await db.query('DELETE FROM storage.objects WHERE name = $1', [mine]); assert.ok(!(await visible()).includes(mine)) })
    await as(ADMIN, async () => { await db.query('DELETE FROM storage.objects WHERE name = $1', [papaFile(HOO, 904)]); assert.equal((await visible()).length, 8) })
  })

  await t.test('the other rooms are as before', async () => {
    const programme = `program/${AFRO}/${DUTY}/${uuid(960)}.jpg`, team = `swift/${SWIFT_HEAD}/${uuid(961)}.jpg`
    await as(DUTY, async () => { await upload(programme); await post(DUTY, { program: AFRO }, image(programme)) })
    await as(SWIFT_HEAD, async () => { await upload(team); await post(SWIFT_HEAD, { team: 'swift' }, image(team)); assert.deepEqual(await visible(), [team]) })
    await as(ADMIN, async () => {
      await assert.rejects(post(ADMIN, { team: 'oscar:tango' }, image(papaFile(ADMIN))), refused('42501'))
      await assert.rejects(post(ADMIN, { team: 'music_ministers' }, image(musicFile(ADMIN))), refused('42501'), 'a Music Ministers room belongs to a programme')
      await post(ADMIN, papaRoom, [])
    })
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','',false); SET ROLE anon;`)
    try { await assert.rejects(db.query(`SELECT public.can_use_programme_room_photo('x', false)`), refused('42501')) } finally { await db.exec('RESET ROLE') }
  })
})
