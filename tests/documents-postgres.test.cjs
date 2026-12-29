const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
let PGlite = null
for (const runtime of [process.env.CHAT_POSTGRES_RUNTIME, `${process.cwd()}/.next/chat-sql-qa/node_modules/@electric-sql/pglite`, '@electric-sql/pglite']) {
  if (PGlite || !runtime) continue
  try { ({ PGlite } = require(runtime)) } catch { /* skipped below */ }
}

const migration = fs.readFileSync('supabase/migrations/20261229130000_chat_documents.sql', 'utf8')
  + fs.readFileSync('supabase/migrations/20261229140000_chat_document_daily_limit.sql', 'utf8')
// The deployed rules for who can read a message, and which messages are accepted.
const rooms = fs.readFileSync('supabase/migrations/20261025210000_explicit_chat_room_access.sql', 'utf8')
const part = (from, to) => rooms.slice(rooms.indexOf(from), rooms.indexOf(to, rooms.indexOf(from)) + to.length)
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADA, BEN, ADMIN, COMMAND, DORMANT] = [1, 2, 3, 4, 5].map(uuid)
const [PROGRAM, PAPA] = [50, 60].map(uuid)
const denied = error => error.code === '42501'

test('actual PostgreSQL: who can upload, send and read chat documents', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, has_admin_access boolean DEFAULT false, is_active boolean DEFAULT true,
      activation_status text DEFAULT 'active', is_directory_hidden boolean DEFAULT false);
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text, UNIQUE (bucket_id, name));
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    -- The deployed rules these build on.
    CREATE FUNCTION public.is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active') $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active'
        AND (u.has_admin_access OR u.role IN ('super_admin','admin','dev_admin','captain','vice_captain'))) $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('role', coalesce(nullif(current_setting('test.role', true), ''), 'service_role')) $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.jwt() ->> 'role' = 'service_role' $$;
    CREATE TABLE public.chat_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid REFERENCES public.users(id) ON DELETE CASCADE, program_id uuid, papa_id uuid, team text,
      content text, attachments jsonb DEFAULT '[]', mentions jsonb DEFAULT '[]', read_by jsonb DEFAULT '[]', is_private boolean DEFAULT false, is_archived boolean DEFAULT false,
      deleted_at timestamptz, deleted_by_admin boolean, flagged boolean, flagged_by uuid, reply_to_id uuid, edited_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz);
    -- Who is in which room, in place of the full membership rules.
    CREATE TABLE public.room_members(user_id uuid, program_id uuid, papa_id uuid, team text);
    CREATE FUNCTION public.can_access_chat_room(target_program_id uuid DEFAULT NULL, target_papa_id uuid DEFAULT NULL, target_team text DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT public.is_active_member() AND (public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.room_members m WHERE m.user_id = auth.uid()
        AND m.program_id IS NOT DISTINCT FROM target_program_id AND m.papa_id IS NOT DISTINCT FROM target_papa_id AND m.team IS NOT DISTINCT FROM target_team)) $$;
    CREATE FUNCTION public.can_post_chat_photo(target_team text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.can_post_program_chat_photo(target_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
    -- Supabase grants new tables to these roles by default; the migration must take that back.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA public, auth, storage TO authenticated, anon, service_role;
    GRANT ALL ON storage.objects TO authenticated, anon, service_role;
    INSERT INTO public.users(id, role, is_active, is_directory_hidden) VALUES
      ('${ADA}','alpha_oscar',true,false), ('${BEN}','tango_oscar',true,false), ('${ADMIN}','admin',true,false),
      ('${COMMAND}','command',true,false), ('${DORMANT}','alpha_oscar',false,false);
  `)
  await db.exec(part('CREATE OR REPLACE FUNCTION public.can_access_chat_message', '$$;'))
  await db.exec(migration)
  await db.exec(migration) // repeatable
  await db.exec(`
    CREATE TRIGGER chat_messages_guard_photo BEFORE INSERT ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.guard_chat_message_photo();
    ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT ON public.chat_messages TO authenticated;
    CREATE POLICY read ON public.chat_messages FOR SELECT TO authenticated USING (public.can_access_chat_message(id));
    CREATE POLICY send ON public.chat_messages FOR INSERT TO authenticated WITH CHECK (sender_id = auth.uid() AND public.can_access_chat_room(program_id, papa_id, team));
    INSERT INTO public.room_members VALUES ('${ADA}','${PROGRAM}',null,null), ('${BEN}','${PROGRAM}',null,null), ('${COMMAND}','${PROGRAM}',null,null),
      ('${ADA}','${PROGRAM}','${PAPA}',null), ('${ADA}',null,null,'swift'), ('${ADA}',null,null,'oscar:alpha'), ('${ADA}','${PROGRAM}',null,'music_ministers'), ('${DORMANT}','${PROGRAM}',null,null);
  `)

  async function as(userId, fn, role = 'authenticated') {
    await db.exec(`SELECT set_config('test.user_id','${userId}',false), set_config('test.role','${role}',false); SET ROLE ${role};`)
    try { return await fn() } finally { await db.exec("RESET ROLE; SELECT set_config('test.role','service_role',false)") }
  }
  const programme = [PROGRAM, null, null]
  const reserve = (owner, size = 1000, name = 'plan.pdf', room = programme) => as('', () => db.query(
    'SELECT * FROM public.reserve_chat_document($1, $2, $3, $4, $5, $6, $7)', [owner, ...room, name, 'application/pdf', size]).then(result => result.rows[0]), 'service_role')
  const put = key => db.query("INSERT INTO storage.objects(bucket_id, name) VALUES ('chat-documents', $1)", [key])
  const visible = () => db.query('SELECT id FROM public.chat_documents').then(result => result.rows.map(row => row.id))
  const verify = id => db.query("UPDATE public.chat_documents SET status = 'clean', verified_at = now() WHERE id = $1", [id])

  await t.test('the bucket is private and capped at 10 MB', async () => {
    const { rows: [bucket] } = await db.query("SELECT * FROM storage.buckets WHERE id = 'chat-documents'")
    assert.equal(bucket.public, false)
    assert.equal(Number(bucket.file_size_limit), 10 * 1024 * 1024)
    assert.ok(!bucket.allowed_mime_types.some(type => /html|svg|xml$|zip|image/.test(type)))
  })

  await t.test('only the owner can upload to a reserved key, once, within five minutes', async () => {
    const mine = await reserve(ADA)
    assert.match(mine.document_key, new RegExp(`^uploads/${ADA}/[0-9a-f-]{36}$`))
    await as(BEN, () => assert.rejects(put(mine.document_key), denied))
    await as(ADMIN, () => assert.rejects(put(mine.document_key), denied))
    await as(ADA, () => assert.rejects(put(`uploads/${ADA}/${uuid(99)}`), denied))
    await as(ADA, () => assert.rejects(db.query("INSERT INTO storage.objects(bucket_id, name) VALUES ('chat-documents', $1)", [`${mine.document_key}/x`]), denied))
    await as(ADA, () => put(mine.document_key))
    await as(ADA, () => assert.rejects(put(mine.document_key)))

    const late = await reserve(ADA)
    await db.query("UPDATE public.chat_documents SET created_at = now() - interval '6 minutes' WHERE id = $1", [late.document_id])
    await as(ADA, () => assert.rejects(put(late.document_key), denied))

    const checked = await reserve(ADA)
    await verify(checked.document_id)
    await as(ADA, () => assert.rejects(put(checked.document_key), denied))

    const removed = await reserve(ADA)
    await db.query('UPDATE public.chat_documents SET deleted_at = now() WHERE id = $1', [removed.document_id])
    await as(ADA, () => assert.rejects(put(removed.document_key), denied))

    const dormant = await reserve(DORMANT)
    await as(DORMANT, () => assert.rejects(put(dormant.document_key), denied))
    await db.exec('DELETE FROM public.chat_documents')
  })

  await t.test('nobody can read, replace or delete stored files from a browser', async () => {
    const mine = await reserve(ADA)
    await as(ADA, () => put(mine.document_key))
    for (const user of [ADA, BEN, ADMIN]) await as(user, async () => {
      assert.equal((await db.query('SELECT * FROM storage.objects')).rows.length, 0)
      assert.equal((await db.query("UPDATE storage.objects SET name = 'x'")).affectedRows, 0)
      assert.equal((await db.query('DELETE FROM storage.objects')).affectedRows, 0)
    })
    await db.exec('DELETE FROM public.chat_documents')
  })

  const ready = async (owner, room, name) => { const row = await reserve(owner, 1000, name, room); await verify(row.document_id); return row.document_id }
  const say = (sender, ids, { id = uuid(700 + Math.floor(Math.random() * 1e6)), room = programme, isPrivate = false, mentions = [], entries } = {}) => as(sender, async () => {
    await db.query('INSERT INTO public.chat_messages(id, sender_id, program_id, papa_id, team, content, attachments, is_private, mentions) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9::jsonb)',
      [id, sender, ...room, 'Here', JSON.stringify(entries ?? ids.map(document => ({ type: 'document', id: document }))), isPrivate, JSON.stringify(mentions)])
    return id
  })
  const invalid = error => error.code === '23514'

  await t.test('anyone in any kind of chat can send documents, and the room can read them', async () => {
    for (const room of [programme, [PROGRAM, PAPA, null], [null, null, 'swift'], [null, null, 'oscar:alpha'], [PROGRAM, null, 'music_ministers']]) {
      await say(ADA, [await ready(ADA, room)], { room })
    }
    // Ben is only in the programme chat.
    await as(BEN, async () => assert.equal((await visible()).length, 1))
    await as(ADMIN, async () => assert.equal((await visible()).length, 5))
    await as(DORMANT, async () => assert.deepEqual(await visible(), []))
    await as('', () => assert.rejects(visible(), denied), 'anon')
    await db.exec('DELETE FROM public.chat_messages; DELETE FROM public.chat_documents')
  })

  await t.test('an unsent document is private to its officer; a restricted message keeps it to the people named', async () => {
    const id = await ready(ADA)
    for (const user of [BEN, ADMIN]) await as(user, async () => assert.deepEqual(await visible(), []))
    await as(ADA, async () => assert.deepEqual(await visible(), [id]))
    await say(ADA, [id], { isPrivate: true, mentions: [BEN] })
    for (const [user, seen] of [[ADA, 1], [BEN, 1], [ADMIN, 1], [COMMAND, 0]]) await as(user, async () => assert.equal((await visible()).length, seen))
    await db.exec('DELETE FROM public.chat_messages; DELETE FROM public.chat_documents')
  })

  await t.test("a message can only carry the sender's own checked documents, for that room, once", async () => {
    const mine = await ready(ADA)
    await assert.rejects(say(BEN, [mine]), invalid)
    await assert.rejects(say(ADA, [mine], { room: [null, null, 'swift'] }), invalid)
    await assert.rejects(say(ADA, [(await reserve(ADA)).document_id]), invalid) // not checked yet
    await assert.rejects(say(ADA, [uuid(999)]), invalid)
    await assert.rejects(say(ADA, [mine, mine]), invalid)
    await assert.rejects(say(ADA, [], { entries: [{ type: 'document', id: "x' OR 1=1" }] }), invalid)
    await assert.rejects(say(ADA, [], { entries: [{ type: 'document', id: mine }, { type: 'image', path: 'x', width: 1, height: 1 }] }), invalid)
    await assert.rejects(say(ADA, [], { entries: [{ type: 'image', path: 'x', width: 1, height: 1 }, { type: 'document', id: mine }] }), invalid)
    await assert.rejects(say(ADA, Array(6).fill(mine)), invalid)
    // The refused attempts did not use the document up.
    const id = await say(ADA, [mine])
    await assert.rejects(say(ADA, [mine]), invalid)
    // Sending the same message again after a lost answer is recognised as already sent.
    await assert.rejects(say(ADA, [mine], { id }), error => error.code === '23505')
    await db.exec('DELETE FROM public.chat_messages; DELETE FROM public.chat_documents')
  })

  await t.test('the name and size a message shows come from the server, not the sender', async () => {
    const id = await ready(ADA, programme, 'real.pdf')
    const message = await say(ADA, [], { entries: [{ type: 'document', id, name: 'fake.exe', size: 1, extra: true }] })
    const { rows } = await db.query('SELECT attachments FROM public.chat_messages WHERE id = $1', [message])
    assert.deepEqual(rows[0].attachments, [{ type: 'document', id, name: 'real.pdf', mime: 'application/pdf', size: 1000 }])
    await db.exec('DELETE FROM public.chat_messages; DELETE FROM public.chat_documents')
  })

  await t.test('photo rules still apply to photos', async () => {
    const entries = path => ({ entries: [{ type: 'image', path, width: 10, height: 10 }] })
    await say(ADA, [], entries(`program/${PROGRAM}/${ADA}/${uuid(5)}.jpg`))
    await assert.rejects(say(ADA, [], entries('elsewhere.jpg')), invalid)
    await assert.rejects(say(ADA, [], { entries: [{ type: 'video' }] }), invalid)
    await db.exec('DELETE FROM public.chat_messages')
  })

  await t.test('removing a message in any way hides its documents and queues their files', async () => {
    const [soft, hard, gone] = [await ready(ADA), await ready(ADA), await ready(BEN)]
    const softMessage = await say(ADA, [soft]), hardMessage = await say(ADA, [hard])
    await say(BEN, [gone])
    await db.query('UPDATE public.chat_messages SET deleted_at = now() WHERE id = $1', [softMessage])
    await db.query('DELETE FROM public.chat_messages WHERE id = $1', [hardMessage])
    await as(ADMIN, async () => assert.deepEqual(await visible(), [gone]))
    await db.exec(`BEGIN; DELETE FROM public.users WHERE id = '${BEN}'`)
    const { rows } = await db.query('SELECT count(*)::int AS n FROM public.chat_documents WHERE deleted_at IS NOT NULL AND message_id IS NOT NULL')
    await db.exec('ROLLBACK; DELETE FROM public.chat_messages; DELETE FROM public.chat_documents')
    assert.equal(rows[0].n, 3)
  })

  await t.test('officers cannot write records, mark a file clean or reserve for themselves', async () => {
    await reserve(ADA)
    for (const user of [BEN, ADMIN]) await as(user, async () => {
      await assert.rejects(db.query("UPDATE public.chat_documents SET status = 'clean', verified_at = now()"), denied)
      await assert.rejects(db.query('DELETE FROM public.chat_documents'), denied)
      await assert.rejects(db.query("INSERT INTO public.chat_documents(owner_id, original_name, storage_key, mime_type, size_bytes) VALUES ($1,'a','k','m',1)", [user]), denied)
      await assert.rejects(db.query("SELECT * FROM public.reserve_chat_document($1,null,null,'swift','a.pdf','application/pdf',1)", [user]), denied)
    })
    // Not even the server can call an unchecked file clean.
    await assert.rejects(db.query("UPDATE public.chat_documents SET status = 'clean', verified_at = NULL"), error => error.code === '23514')
  })

  await t.test('100 MB a day and 10 MB a file; earlier days do not count', async () => {
    await db.exec('DELETE FROM public.chat_documents')
    const tenMb = 10 * 1024 * 1024
    await assert.rejects(reserve(ADA, tenMb + 1), error => error.code === '23514')
    await assert.rejects(reserve(ADA, 0), error => error.code === '23514')
    for (let index = 0; index < 10; index += 1) await reserve(ADA, tenMb)
    await assert.rejects(reserve(ADA, 1), error => error.hint === 'quota')
    await reserve(BEN, tenMb)
    await db.query("UPDATE public.chat_documents SET created_at = now() - interval '25 hours' WHERE owner_id = $1", [ADA])
    for (let index = 0; index < 10; index += 1) await reserve(ADA, tenMb)
    await assert.rejects(reserve(ADA, 1), error => error.hint === 'quota')
  })
})
