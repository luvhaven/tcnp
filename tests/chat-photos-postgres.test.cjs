const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
let PGlite = null
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || '@electric-sql/pglite')) } catch { /* skipped below */ }

const migration = fs.readFileSync('supabase/migrations/20261214130000_team_chat_photos.sql', 'utf8')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADMIN, EXECUTIVE, HOC_SWIFT, SWIFT_HEAD, SWIFT_MEMBER, WISDOM_HEAD, INACTIVE_HEAD, COMMAND] = [1, 2, 3, 4, 5, 6, 7, 8].map(uuid)

test('actual PostgreSQL: who can post and see team chat photos', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt', true), '')::jsonb, '{}'::jsonb) $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, has_admin_access boolean DEFAULT false, team text, is_team_head boolean DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE public.chat_messages(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid REFERENCES public.users(id), program_id uuid, papa_id uuid,
      team text, content text, attachments jsonb DEFAULT '[]', created_at timestamptz DEFAULT now());
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    -- The deployed rules these build on, reduced to what matters here.
    CREATE FUNCTION public.current_user_platform_rank() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT CASE WHEN u.role = 'super_admin' THEN 100
        WHEN u.has_admin_access OR u.role IN ('admin','dev_admin','captain','vice_captain') THEN 80
        WHEN u.role IN ('head_of_command','head_of_operations','command','hod','hop') THEN 60 ELSE 0 END
      FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active' $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT coalesce(public.current_user_platform_rank(), 0) >= 80 $$;
    CREATE FUNCTION public.can_access_chat_room(target_program_id uuid, target_papa_id uuid, target_team text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT target_team IN ('strength','wisdom','swift') AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active'
        AND (public.is_platform_admin() OR u.team = target_team))
        OR (left(coalesce(target_team, ''), 6) = 'oscar:' AND public.is_platform_admin()) $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(auth.jwt()->>'role','') = 'service_role' $$;
    GRANT USAGE ON SCHEMA public, auth, storage TO authenticated, anon, service_role;
    GRANT ALL ON public.chat_messages, storage.objects TO authenticated;
    GRANT SELECT ON public.users TO authenticated;
    INSERT INTO public.users(id, role, has_admin_access, team, is_team_head, is_active) VALUES
      ('${ADMIN}','admin',false,null,false,true), ('${EXECUTIVE}','vice_captain',false,'executive',false,true),
      ('${HOC_SWIFT}','head_of_command',false,'swift',false,true), ('${SWIFT_HEAD}','tango_oscar',false,'swift',true,true),
      ('${SWIFT_MEMBER}','tango_oscar',false,'swift',false,true), ('${WISDOM_HEAD}','alpha_oscar',false,'wisdom',true,true),
      ('${INACTIVE_HEAD}','alpha_oscar',false,'swift',true,false), ('${COMMAND}','command',false,'swift',false,true);
  `)
  await db.exec(migration)
  await db.exec(migration) // repeatable

  async function as(userId, fn) {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SELECT set_config('test.jwt','{"role":"authenticated"}',false); SET ROLE authenticated;`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  const can = team => db.query('SELECT public.can_post_chat_photo($1) AS ok', [team]).then(result => result.rows[0].ok)
  const path = (team, user, n = 900) => `${team}/${user}/${uuid(n)}.jpg`
  const post = (sender, team, attachments, content = 'Photo') => db.query(
    'INSERT INTO public.chat_messages(sender_id, team, content, attachments) VALUES ($1, $2, $3, $4::jsonb)', [sender, team, content, JSON.stringify(attachments)])
  const image = (file, extra = {}) => [{ type: 'image', path: file, width: 1200, height: 900, ...extra }]
  const refused = code => error => error.code === code

  await t.test('admins and executives in any team chat; Head of Command and team heads in their own', async () => {
    await as(ADMIN, async () => { assert.equal(await can('swift'), true); assert.equal(await can('wisdom'), true) })
    await as(EXECUTIVE, async () => assert.equal(await can('strength'), true))
    await as(HOC_SWIFT, async () => { assert.equal(await can('swift'), true); assert.equal(await can('wisdom'), false) })
    await as(SWIFT_HEAD, async () => { assert.equal(await can('swift'), true); assert.equal(await can('wisdom'), false) })
    await as(WISDOM_HEAD, async () => { assert.equal(await can('wisdom'), true); assert.equal(await can('swift'), false) })
  })

  await t.test('ordinary members, Command officers, inactive heads and non-team rooms cannot', async () => {
    await as(SWIFT_MEMBER, async () => assert.equal(await can('swift'), false))
    await as(COMMAND, async () => assert.equal(await can('swift'), false))
    await as(INACTIVE_HEAD, async () => assert.equal(await can('swift'), false))
    await as(ADMIN, async () => { assert.equal(await can('oscar:tango'), false); assert.equal(await can(null), null) })
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','',false); SELECT set_config('test.jwt','{"role":"anon"}',false); SET ROLE anon;`)
    try { await assert.rejects(db.query(`SELECT public.can_post_chat_photo('swift')`), refused('42501')) } finally { await db.exec('RESET ROLE') }
  })

  await t.test('a photo message is accepted only from someone allowed, with their own file for that room', async () => {
    await as(SWIFT_HEAD, async () => {
      await post(SWIFT_HEAD, 'swift', image(path('swift', SWIFT_HEAD, 901)))
      await post(SWIFT_HEAD, 'swift', image(`swift/${SWIFT_HEAD}/${uuid(902)}.webp`), 'Team outing')
      await assert.rejects(post(SWIFT_HEAD, 'wisdom', image(path('wisdom', SWIFT_HEAD))), refused('42501'), 'another team')
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(path('swift', ADMIN))), refused('23514'), 'someone else\'s file')
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(path('wisdom', SWIFT_HEAD))), refused('23514'), 'a file from another room')
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(`swift/${SWIFT_HEAD}/../x.jpg`)), refused('23514'))
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(`swift/${SWIFT_HEAD}/${uuid(903)}.gif`)), refused('23514'))
    })
    await as(SWIFT_MEMBER, () => assert.rejects(post(SWIFT_MEMBER, 'swift', image(path('swift', SWIFT_MEMBER))), refused('42501'), 'an ordinary member'))
    await as(ADMIN, () => post(ADMIN, 'wisdom', image(path('wisdom', ADMIN, 904))))
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM public.chat_messages WHERE attachments <> '[]'`)).rows[0].n, 3)
  })

  await t.test('anything else in attachments is refused; ordinary messages are untouched', async () => {
    await as(SWIFT_HEAD, async () => {
      const mine = path('swift', SWIFT_HEAD, 905)
      await assert.rejects(post(SWIFT_HEAD, 'swift', [...image(mine), ...image(mine)]), refused('23514'), 'two photos')
      await assert.rejects(post(SWIFT_HEAD, 'swift', { type: 'image' }), refused('23514'), 'not a list')
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(mine, { type: 'file' })), refused('23514'))
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(mine, { width: '1200' })), refused('23514'))
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(mine, { height: 0 })), refused('23514'))
      await assert.rejects(post(SWIFT_HEAD, 'swift', image(mine, { url: 'https://example.com/x.jpg' })), refused('23514'), 'extra fields')
    })
    await as(SWIFT_MEMBER, async () => {
      await db.query(`INSERT INTO public.chat_messages(sender_id, team, content) VALUES ('${SWIFT_MEMBER}', 'swift', 'hello')`)
      await post(SWIFT_MEMBER, 'swift', [], 'hello again')
    })
    // The trusted backend is not restricted, as with the other chat guards.
    await db.exec(`SELECT set_config('test.user_id','',false); SELECT set_config('test.jwt','{"role":"service_role"}',false);`)
    await post(SWIFT_MEMBER, 'swift', [{ anything: true }], 'backend')
    await db.exec(`SELECT set_config('test.jwt','',false);`)
  })

  await t.test('the bucket is private and files follow the room: upload, view and delete', async () => {
    const bucket = (await db.query(`SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'chat-photos'`)).rows[0]
    assert.deepEqual(bucket, { public: false, file_size_limit: 3145728, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'] })
    const upload = name => db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('chat-photos', $1)`, [name])
    const visible = () => db.query(`SELECT name FROM storage.objects ORDER BY name`).then(result => result.rows.map(row => row.name))
    const swiftFile = path('swift', SWIFT_HEAD, 901), wisdomFile = path('wisdom', ADMIN, 904)
    await as(SWIFT_HEAD, async () => {
      await upload(swiftFile)
      await assert.rejects(upload(path('swift', ADMIN, 906)), refused('42501'), 'not into another officer\'s folder')
      await assert.rejects(upload(path('wisdom', SWIFT_HEAD, 907)), refused('42501'), 'not into another team')
    })
    await as(SWIFT_MEMBER, () => assert.rejects(upload(path('swift', SWIFT_MEMBER, 908)), refused('42501')))
    await as(ADMIN, () => upload(wisdomFile))
    await as(SWIFT_MEMBER, async () => assert.deepEqual(await visible(), [swiftFile], 'the team sees its own photos only'))
    await as(WISDOM_HEAD, async () => assert.deepEqual(await visible(), [wisdomFile]))
    await as(ADMIN, async () => assert.deepEqual(await visible(), [swiftFile, wisdomFile].sort()))
    await as(INACTIVE_HEAD, async () => assert.deepEqual(await visible(), []))
    await as(SWIFT_MEMBER, async () => { await db.query(`DELETE FROM storage.objects WHERE name = $1`, [swiftFile]); assert.deepEqual(await visible(), [swiftFile], 'a member cannot delete it') })
    await as(SWIFT_HEAD, async () => { await db.query(`DELETE FROM storage.objects WHERE name = $1`, [swiftFile]); assert.deepEqual(await visible(), []) })
  })
})
