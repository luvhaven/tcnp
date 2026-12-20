const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
let PGlite = null
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || '@electric-sql/pglite')) } catch { /* skipped below */ }

const before = fs.readFileSync('supabase/migrations/20261214130000_team_chat_photos.sql', 'utf8')
const migration = fs.readFileSync('supabase/migrations/20261220170000_program_chat_photos.sql', 'utf8')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADMIN, SWIFT_HEAD, SWIFT_MEMBER, OFFICER, OUTSIDER, INACTIVE] = [1, 4, 5, 9, 10, 11].map(uuid)
const [AFRO, OTHER, PAPA] = [50, 51, 60].map(uuid)

test('actual PostgreSQL: who can post and see programme chat photos', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt', true), '')::jsonb, '{}'::jsonb) $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, has_admin_access boolean DEFAULT false, team text, is_team_head boolean DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE public.program_room(program_id uuid, user_id uuid);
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
    CREATE FUNCTION public.can_access_chat_room(target_program_id uuid, target_papa_id uuid, target_team text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active' AND (
        (target_team IN ('strength','wisdom','swift') AND (public.is_platform_admin() OR u.team = target_team))
        OR (target_team IS NULL AND target_program_id IS NOT NULL AND (public.is_platform_admin()
          OR EXISTS (SELECT 1 FROM public.program_room r WHERE r.program_id = target_program_id AND r.user_id = u.id))))) $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(auth.jwt()->>'role','') = 'service_role' $$;
    GRANT USAGE ON SCHEMA public, auth, storage TO authenticated, anon, service_role;
    GRANT ALL ON public.chat_messages, storage.objects TO authenticated;
    GRANT SELECT ON public.users, public.program_room TO authenticated;
    INSERT INTO public.users(id, role, team, is_team_head, is_active) VALUES
      ('${ADMIN}','admin',null,false,true), ('${SWIFT_HEAD}','tango_oscar','swift',true,true), ('${SWIFT_MEMBER}','tango_oscar','swift',false,true),
      ('${OFFICER}','protocol_officer','wisdom',false,true), ('${OUTSIDER}','protocol_officer','strength',false,true), ('${INACTIVE}','protocol_officer','swift',false,false);
    INSERT INTO public.program_room VALUES ('${AFRO}','${OFFICER}'), ('${AFRO}','${SWIFT_MEMBER}'), ('${AFRO}','${INACTIVE}'), ('${OTHER}','${OUTSIDER}');
  `)
  await db.exec(before)

  async function as(userId, fn) {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SELECT set_config('test.jwt','{"role":"authenticated"}',false); SET ROLE authenticated;`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  const file = (program, user, n = 900, ext = 'jpg') => `program/${program}/${user}/${uuid(n)}.${ext}`
  const teamFile = (team, user, n = 900) => `${team}/${user}/${uuid(n)}.jpg`
  const image = (path, extra = {}) => [{ type: 'image', path, width: 1600, height: 1200, ...extra }]
  const post = (sender, room, attachments, content = 'Photo') => db.query(
    'INSERT INTO public.chat_messages(sender_id, program_id, papa_id, team, content, attachments) VALUES ($1, $2, $3, $4, $5, $6::jsonb)',
    [sender, room.program ?? null, room.papa ?? null, room.team ?? null, content, JSON.stringify(attachments)])
  const upload = name => db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('chat-photos', $1)`, [name])
  const visible = () => db.query(`SELECT name FROM storage.objects ORDER BY name`).then(result => result.rows.map(row => row.name))
  const refused = code => error => error.code === code

  await t.test('before the change a programme chat takes no photo from anyone', async () => {
    await as(OFFICER, async () => {
      await assert.rejects(post(OFFICER, { program: AFRO }, image(file(AFRO, OFFICER))), refused('42501'))
      await assert.rejects(upload(file(AFRO, OFFICER)), refused('42501'))
    })
  })

  await db.exec(migration)
  await db.exec(migration) // repeatable
  assert.equal(Number((await db.query(`SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'chat_messages_guard_photo'`)).rows[0].n), 1)
  assert.equal(Number((await db.query(`SELECT count(*) AS n FROM pg_policies WHERE tablename = 'objects' AND policyname LIKE 'chat_photos_%'`)).rows[0].n), 3)

  await t.test('a photo path names its programme only when it is exactly a programme path', async () => {
    const of = name => db.query('SELECT public.chat_photo_program($1) AS id', [name]).then(result => result.rows[0].id)
    assert.equal(await of(file(AFRO, OFFICER)), AFRO)
    for (const name of [teamFile('swift', OFFICER), `program/${OFFICER}.jpg`, 'program/not-a-uuid/x/y.jpg', `Program/${AFRO}/x/y.jpg`, `x/program/${AFRO}/y.jpg`, `program/------------------------------------/x/y.jpg`, null]) {
      assert.equal(await of(name), null, String(name))
    }
  })

  await t.test('everyone in the programme chat can post a photo; people outside it cannot', async () => {
    const can = program => db.query('SELECT public.can_post_program_chat_photo($1) AS ok', [program]).then(result => result.rows[0].ok)
    await as(OFFICER, async () => { assert.equal(await can(AFRO), true); assert.equal(await can(OTHER), false); assert.equal(await can(null), false) })
    await as(SWIFT_MEMBER, async () => assert.equal(await can(AFRO), true))
    await as(ADMIN, async () => assert.equal(await can(OTHER), true))
    await as(OUTSIDER, async () => assert.equal(await can(AFRO), false))
    await as(INACTIVE, async () => assert.equal(await can(AFRO), false))
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','',false); SELECT set_config('test.jwt','{"role":"anon"}',false); SET ROLE anon;`)
    try { await assert.rejects(db.query(`SELECT public.can_post_program_chat_photo('${AFRO}')`), refused('42501')) } finally { await db.exec('RESET ROLE') }
  })

  await t.test('a photo message needs the sender\'s own file for that programme', async () => {
    await as(OFFICER, async () => {
      await post(OFFICER, { program: AFRO }, image(file(AFRO, OFFICER, 901)))
      await post(OFFICER, { program: AFRO }, image(file(AFRO, OFFICER, 902, 'webp')), 'Stage is set')
      await assert.rejects(post(OFFICER, { program: AFRO }, image(file(AFRO, SWIFT_MEMBER))), refused('23514'), 'someone else\'s file')
      await assert.rejects(post(OFFICER, { program: AFRO }, image(file(OTHER, OFFICER))), refused('23514'), 'a file from another programme')
      await assert.rejects(post(OFFICER, { program: AFRO }, image(teamFile('wisdom', OFFICER))), refused('23514'), 'a team file')
      await assert.rejects(post(OFFICER, { program: AFRO }, image(`program/${AFRO}/${OFFICER}/../x.jpg`)), refused('23514'))
      await assert.rejects(post(OFFICER, { program: AFRO }, image(file(AFRO, OFFICER, 903, 'gif'))), refused('23514'))
      await assert.rejects(post(OFFICER, { program: AFRO }, [...image(file(AFRO, OFFICER, 904)), ...image(file(AFRO, OFFICER, 905))]), refused('23514'), 'two photos')
      await assert.rejects(post(OFFICER, { program: AFRO }, image(file(AFRO, OFFICER, 906), { url: 'https://example.com/x.jpg' })), refused('23514'), 'extra fields')
      await assert.rejects(post(OFFICER, { program: OTHER }, image(file(OTHER, OFFICER))), refused('42501'), 'a programme they are not in')
    })
    await as(OUTSIDER, () => assert.rejects(post(OUTSIDER, { program: AFRO }, image(file(AFRO, OUTSIDER))), refused('42501')))
    await as(INACTIVE, () => assert.rejects(post(INACTIVE, { program: AFRO }, image(file(AFRO, INACTIVE))), refused('42501')))
    // Ordinary messages are untouched.
    await as(OFFICER, () => post(OFFICER, { program: AFRO }, [], 'hello'))
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM public.chat_messages WHERE attachments <> '[]'`)).rows[0].n, 2)
  })

  await t.test('a Papa\'s room and a room with no place still take no photos', async () => {
    await as(ADMIN, async () => {
      await assert.rejects(post(ADMIN, { program: AFRO, papa: PAPA }, image(file(AFRO, ADMIN))), refused('42501'))
      await assert.rejects(post(ADMIN, {}, image(file(AFRO, ADMIN))), refused('42501'))
    })
  })

  await t.test('team chats keep their own rule', async () => {
    await as(SWIFT_HEAD, async () => {
      await post(SWIFT_HEAD, { team: 'swift' }, image(teamFile('swift', SWIFT_HEAD, 910)))
      await assert.rejects(post(SWIFT_HEAD, { team: 'swift' }, image(file(AFRO, SWIFT_HEAD))), refused('23514'), 'a programme file in a team chat')
      await assert.rejects(post(SWIFT_HEAD, { team: 'wisdom' }, image(teamFile('wisdom', SWIFT_HEAD))), refused('42501'))
    })
    await as(SWIFT_MEMBER, () => assert.rejects(post(SWIFT_MEMBER, { team: 'swift' }, image(teamFile('swift', SWIFT_MEMBER))), refused('42501'), 'an ordinary team member'))
    // A room named with both a team and a programme is a team room.
    await as(SWIFT_MEMBER, () => assert.rejects(post(SWIFT_MEMBER, { team: 'swift', program: AFRO }, image(file(AFRO, SWIFT_MEMBER))), refused('42501')))
  })

  await t.test('files follow the room: upload, view and delete', async () => {
    const mine = file(AFRO, OFFICER, 901), theirs = file(AFRO, SWIFT_MEMBER, 920), elsewhere = file(OTHER, OUTSIDER, 921), team = teamFile('swift', SWIFT_HEAD, 910)
    await as(OFFICER, async () => {
      await upload(mine)
      await assert.rejects(upload(file(AFRO, SWIFT_MEMBER, 922)), refused('42501'), 'not into another officer\'s folder')
      await assert.rejects(upload(file(OTHER, OFFICER, 923)), refused('42501'), 'not into a programme they are not in')
      await assert.rejects(upload(`program/${OFFICER}/${OFFICER}/${uuid(924)}.jpg`), refused('42501'), 'not under a made-up programme')
      await assert.rejects(upload(teamFile('wisdom', OFFICER, 925)), refused('42501'), 'the team rule still applies to team folders')
    })
    await as(SWIFT_MEMBER, () => upload(theirs))
    await as(OUTSIDER, async () => { await upload(elsewhere); await assert.rejects(upload(file(AFRO, OUTSIDER, 926)), refused('42501')) })
    await as(SWIFT_HEAD, () => upload(team))
    await as(INACTIVE, () => assert.rejects(upload(file(AFRO, INACTIVE, 927)), refused('42501')))

    await as(OFFICER, async () => assert.deepEqual(await visible(), [mine, theirs].sort(), 'the programme chat sees its photos, not another programme\'s or a team\'s'))
    await as(SWIFT_MEMBER, async () => assert.deepEqual(await visible(), [mine, theirs, team].sort(), 'in the programme and in the Swift team'))
    await as(OUTSIDER, async () => assert.deepEqual(await visible(), [elsewhere]))
    await as(INACTIVE, async () => assert.deepEqual(await visible(), []))
    await as(ADMIN, async () => assert.deepEqual(await visible(), [mine, theirs, elsewhere, team].sort()))

    await as(SWIFT_MEMBER, async () => { await db.query(`DELETE FROM storage.objects WHERE name = $1`, [mine]); assert.ok((await visible()).includes(mine), 'another member cannot delete it') })
    await as(OFFICER, async () => { await db.query(`DELETE FROM storage.objects WHERE name = $1`, [mine]); assert.equal((await visible()).includes(mine), false, 'the sender can') })
    await as(SWIFT_HEAD, async () => { await db.query(`DELETE FROM storage.objects WHERE name = $1`, [team]); assert.equal((await visible()).includes(team), false, 'team files as before') })
    await as(ADMIN, async () => { await db.query(`DELETE FROM storage.objects WHERE name = $1`, [theirs]); assert.equal((await visible()).includes(theirs), false, 'an admin can remove any') })
  })
})
