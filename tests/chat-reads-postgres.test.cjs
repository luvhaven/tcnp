const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Optional runtime, same as tests/chat-oscar-rooms-postgres.test.cjs:
// npm install --prefix .next/chat-sql-qa --no-audit --no-fund --package-lock=false @electric-sql/pglite@0.3.14
let PGlite
try {
  ;({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite')))
} catch {}

const roomAccess = fs.readFileSync('supabase/migrations/20261025210000_explicit_chat_room_access.sql', 'utf8')
const oscarRooms = fs.readFileSync('supabase/migrations/20261129150000_oscar_chat_rooms.sql', 'utf8')
const chatReads = fs.readFileSync('supabase/migrations/20261130120000_chat_reads_off_realtime.sql', 'utf8')
const recentBadge = fs.readFileSync('supabase/migrations/20261202120000_unread_badge_recent_window.sql', 'utf8')
const roomCheckOnce = fs.readFileSync('supabase/migrations/20261203140000_chat_room_checks_once.sql', 'utf8')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALPHA_MEMBER = uuid(10), ALPHA_HEAD = uuid(11), TANGO_MEMBER = uuid(12), EXECUTIVE = uuid(13), ADMIN = uuid(14), INACTIVE = uuid(15)
const ALPHA = uuid(30), TANGO = uuid(31), ECHO = uuid(32), RETIRED = uuid(33)
// Messages
const READ = uuid(101), UNREAD = uuid(102), PRIVATE_HIDDEN = uuid(103), PRIVATE_MENTION = uuid(104), DELETED = uuid(105), TANGO_MSG = uuid(106), OWN = uuid(107)

test('read receipts leave chat_messages and the realtime feed', () => {
  assert.doesNotMatch(chatReads, /ADD TABLE public\.chat_message_reads/, 'receipts must never be sent live to the room')
  assert.doesNotMatch(chatReads, /UPDATE public\.chat_messages/, 'marking read no longer rewrites the message row')
  assert.match(chatReads, /ARRAY\['users', 'user_locations'\]/)
  assert.match(chatReads, /IF EXISTS \(\s*SELECT 1 FROM pg_publication_tables/, 'dropping from the publication is guarded so the migration re-runs')
})

test('the badge counts with one function call and adds new messages locally', () => {
  const badge = fs.readFileSync('hooks/useUnreadChatCount.ts', 'utf8')
  assert.ok(badge.includes(".rpc('get_unread_message_count', { user_uuid: uid })"))
  assert.ok(!badge.includes(".from('chat_messages')"), 'no row-level-security count over every message')
  assert.ok(badge.includes('else setCount(count + 1)'), 'a new message is one more unread, without a query')
  const map = fs.readFileSync('components/tracking/LiveTrackingMap.tsx', 'utf8')
  assert.doesNotMatch(map, /table: 'user_locations'/)
  const sync = fs.readFileSync('components/tracking/LocationSharingSync.tsx', 'utf8')
  assert.doesNotMatch(sync, /postgres_changes/)
})

test('actual PostgreSQL read receipts, unread counts and room reads', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see installation command in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA realtime;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt', true), '')::jsonb, '{}'::jsonb) $$;
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('test.topic', true) $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, team text, is_active boolean, activation_status text);
    CREATE TABLE public.programs(id uuid PRIMARY KEY, status text);
    CREATE TABLE public.papas(id uuid PRIMARY KEY, program_id uuid REFERENCES public.programs(id), is_deleted boolean);
    CREATE TABLE public.units(id uuid PRIMARY KEY, slug text UNIQUE, is_active boolean);
    CREATE TABLE public.unit_memberships(user_id uuid REFERENCES public.users(id), unit_id uuid REFERENCES public.units(id), access_level text, status text);
    CREATE TABLE public.chat_room_removals(user_id uuid, program_id uuid, papa_id uuid);
    CREATE TABLE public.current_title_assignments(user_id uuid, program_id uuid, is_active boolean);
    CREATE TABLE public.chat_messages(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid REFERENCES public.users(id),
      program_id uuid REFERENCES public.programs(id), papa_id uuid REFERENCES public.papas(id),
      team text CHECK (team IN ('strength','wisdom','swift')),
      content text, created_at timestamptz DEFAULT now(), updated_at timestamptz, edited_at timestamptz,
      deleted_at timestamptz, deleted_by_admin boolean DEFAULT false, flagged boolean DEFAULT false, flagged_by uuid,
      is_archived boolean DEFAULT false, is_private boolean DEFAULT false, read_by jsonb DEFAULT '[]', mentions jsonb DEFAULT '[]',
      reply_to_id uuid REFERENCES public.chat_messages(id), attachments jsonb DEFAULT '[]'
    );
    CREATE TABLE public.message_reactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), message_id uuid REFERENCES public.chat_messages(id), user_id uuid REFERENCES public.users(id), emoji text);
    CREATE TABLE realtime.messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), extension text);
    CREATE TABLE public.user_locations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public.users(id), is_active boolean DEFAULT true, updated_at timestamptz DEFAULT now());
    ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND role IN ('admin','captain','vice_captain')) $$;
    CREATE POLICY users_view_messages ON public.chat_messages FOR SELECT USING (
      team IS NULL OR team = (SELECT u.team FROM public.users u WHERE u.id = auth.uid()) OR is_admin());
    CREATE POLICY active_users_insert_messages ON public.chat_messages FOR INSERT WITH CHECK (
      sender_id = auth.uid() AND (team IS NULL OR team = (SELECT u.team FROM public.users u WHERE u.id = auth.uid()) OR is_admin()));
    CREATE POLICY legacy_everything ON public.message_reactions FOR ALL TO authenticated USING (true) WITH CHECK (true);
    CREATE POLICY legacy_everything ON realtime.messages FOR ALL TO authenticated USING (true) WITH CHECK (true);
    CREATE FUNCTION public.is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active=true AND activation_status='active') $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active=true AND activation_status='active'
        AND role IN ('admin','super_admin','dev_admin','captain','vice_captain')) $$;
    CREATE FUNCTION public.is_unit_member(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.unit_memberships m JOIN public.units u ON u.id=m.unit_id JOIN public.users x ON x.id=m.user_id
        WHERE m.user_id=auth.uid() AND m.status='active' AND u.slug=unit_slug AND u.is_active AND x.is_active AND x.activation_status='active') $$;
    CREATE FUNCTION public.is_available_program_duty_officer(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.is_papa_duty_officer(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.jwt() IS NULL OR coalesce(auth.jwt()->>'role','')='service_role' $$;
    GRANT USAGE ON SCHEMA public,auth,realtime TO authenticated,anon,service_role;
    GRANT SELECT ON public.users,public.programs,public.papas,public.units,public.unit_memberships TO authenticated;
    GRANT ALL ON public.chat_messages,public.message_reactions,realtime.messages TO authenticated;
    INSERT INTO public.users VALUES
      ('${ALPHA_MEMBER}','alpha_oscar','strength',true,'active'),('${ALPHA_HEAD}','head_alpha_oscar','wisdom',true,'active'),
      ('${TANGO_MEMBER}','tango_oscar','swift',true,'active'),('${EXECUTIVE}','vice_captain',null,true,'active'),
      ('${ADMIN}','admin',null,true,'active'),('${INACTIVE}','alpha_oscar',null,false,'active');
    INSERT INTO public.units VALUES ('${ALPHA}','alpha',true),('${TANGO}','tango',true),('${ECHO}','echo',true),('${RETIRED}','retired',false);
    INSERT INTO public.unit_memberships VALUES
      ('${ALPHA_MEMBER}','${ALPHA}','member','active'),('${ALPHA_HEAD}','${ALPHA}','head','active'),
      ('${TANGO_MEMBER}','${TANGO}','member','active'),('${INACTIVE}','${ALPHA}','member','active');
  `)
  await db.exec(roomAccess)
  await db.exec(oscarRooms)

  // Messages written by the trusted backend before the new migration, some
  // already carrying legacy read_by receipts.
  await db.exec(`
    SELECT set_config('test.jwt','{"role":"service_role"}',false);
    INSERT INTO public.chat_messages(id,sender_id,team,content,read_by,is_private,mentions,deleted_at) VALUES
      ('${READ}','${ALPHA_HEAD}','oscar:alpha','read','["${ALPHA_MEMBER}","not-a-uuid","${uuid(999)}"]',false,'[]',null),
      ('${UNREAD}','${ALPHA_HEAD}','oscar:alpha','unread','[]',false,'[]',null),
      ('${PRIVATE_HIDDEN}','${ALPHA_HEAD}','oscar:alpha','private','[]',true,'[]',null),
      ('${PRIVATE_MENTION}','${ALPHA_HEAD}','oscar:alpha','mention','[]',true,'["${ALPHA_MEMBER}"]',null),
      ('${DELETED}','${ALPHA_HEAD}','oscar:alpha','gone','[]',false,'[]',now()),
      ('${TANGO_MSG}','${TANGO_MEMBER}','oscar:tango','tango','[]',false,'[]',null),
      ('${OWN}','${ALPHA_MEMBER}','oscar:alpha','mine','[]',false,'[]',null);
    SELECT set_config('test.jwt','',false);
  `)
  await db.exec(chatReads)
  await db.exec(chatReads) // repeatable
  await db.exec(recentBadge)
  await db.exec(recentBadge) // repeatable

  async function as(userId, fn) {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SELECT set_config('test.jwt','{"role":"authenticated"}',false); SET ROLE authenticated;`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0]
  const unread = userId => scalar('SELECT public.get_unread_message_count($1)', [userId])
  const receipts = async () => (await db.query('SELECT message_id, user_id FROM public.chat_message_reads ORDER BY message_id, user_id')).rows
    .map(row => `${row.message_id}:${row.user_id}`)
  const readsFor = async ids => (await db.query('SELECT message_id, user_id FROM public.get_chat_message_reads($1::uuid[]) ORDER BY 1, 2', [ids])).rows
    .map(row => `${row.message_id}:${row.user_id}`)

  await t.test('existing read_by receipts are copied; unknown ids are skipped', async () => {
    assert.deepEqual(await receipts(), [`${READ}:${ALPHA_MEMBER}`])
  })

  await t.test('the badge counts unread visible messages in rooms the officer can open, and only for themself', async () => {
    // UNREAD + PRIVATE_MENTION. READ is read, PRIVATE_HIDDEN is someone else's
    // private message, DELETED is gone, OWN is theirs, TANGO_MSG is another Oscar.
    await as(ALPHA_MEMBER, async () => {
      assert.equal(await unread(ALPHA_MEMBER), 2)
      assert.equal(await unread(TANGO_MEMBER), 0, 'nobody can read another officer\'s badge')
    })
    await as(TANGO_MEMBER, async () => assert.equal(await unread(TANGO_MEMBER), 0))
    await as(INACTIVE, async () => assert.equal(await unread(INACTIVE), 0))
  })

  await t.test('marking read writes a receipt row and leaves the message row untouched', async () => {
    const before = (await db.query(`SELECT read_by, updated_at FROM public.chat_messages WHERE id='${UNREAD}'`)).rows[0]
    await as(ALPHA_MEMBER, () => db.query('SELECT public.mark_chat_messages_read($1::uuid[])', [[UNREAD, TANGO_MSG]]))
    const after = (await db.query(`SELECT read_by, updated_at FROM public.chat_messages WHERE id='${UNREAD}'`)).rows[0]
    assert.deepEqual(after, before, 'no UPDATE, so nothing is sent live to the room')
    assert.deepEqual(await receipts(), [`${READ}:${ALPHA_MEMBER}`, `${UNREAD}:${ALPHA_MEMBER}`], 'the other Oscar\'s message is not marked')
    await as(ALPHA_MEMBER, async () => assert.equal(await unread(ALPHA_MEMBER), 1))
    // Repeating is harmless.
    await as(ALPHA_MEMBER, () => db.query('SELECT public.mark_chat_messages_read($1::uuid[])', [[UNREAD]]))
    assert.equal((await receipts()).length, 2)
  })

  await t.test('receipts are read through the function only, scoped to rooms and visible messages', async () => {
    await as(ALPHA_MEMBER, async () => {
      await assert.rejects(db.query('SELECT * FROM public.chat_message_reads'), error => error.code === '42501')
      assert.deepEqual(await readsFor([READ, UNREAD, PRIVATE_HIDDEN, TANGO_MSG]), [`${READ}:${ALPHA_MEMBER}`, `${UNREAD}:${ALPHA_MEMBER}`])
    })
    await as(TANGO_MEMBER, async () => assert.deepEqual(await readsFor([READ, UNREAD]), [], 'another Oscar sees nothing'))
    await as(EXECUTIVE, async () => assert.deepEqual(await readsFor([READ]), [`${READ}:${ALPHA_MEMBER}`], 'executives can open every Oscar'))
    await as(INACTIVE, async () => assert.deepEqual(await readsFor([READ]), []))
  })

  await t.test('opening a room marks the whole room read in one call, never another room', async () => {
    await as(ALPHA_MEMBER, async () => {
      assert.equal(await scalar(`SELECT public.mark_chat_room_read(NULL, NULL, 'oscar:alpha')`), 1)
      assert.equal(await unread(ALPHA_MEMBER), 0)
      assert.equal(await scalar(`SELECT public.mark_chat_room_read(NULL, NULL, 'oscar:alpha')`), 0)
    })
    assert.equal((await receipts()).filter(row => row.endsWith(ALPHA_MEMBER)).length, 3, 'READ, UNREAD, PRIVATE_MENTION')
    assert.ok(!(await receipts()).includes(`${PRIVATE_HIDDEN}:${ALPHA_MEMBER}`), 'a hidden private message is never marked')
    await as(TANGO_MEMBER, () => assert.rejects(db.query(`SELECT public.mark_chat_room_read(NULL, NULL, 'oscar:alpha')`), error => error.code === '42501'))
    await as(INACTIVE, () => assert.rejects(db.query('SELECT public.mark_chat_messages_read($1::uuid[])', [[UNREAD]]), error => error.code === '42501'))
  })

  await t.test('retired location rows older than a day are pruned; current and recent rows stay', async () => {
    await db.exec(`
      INSERT INTO public.user_locations(id,user_id,is_active,updated_at) VALUES
        ('${uuid(201)}','${ALPHA_MEMBER}',false,now() - interval '25 hours'),
        ('${uuid(202)}','${ALPHA_MEMBER}',false,now() - interval '11 hours'),
        ('${uuid(203)}','${ALPHA_MEMBER}',true,now() - interval '30 hours');
    `)
    assert.equal(await scalar('SELECT public.prune_location_history()'), 1)
    const left = (await db.query('SELECT id FROM public.user_locations ORDER BY id')).rows.map(row => row.id)
    assert.deepEqual(left, [uuid(202), uuid(203)], 'the silent-officer alert still sees the last 12 hours; the live pin stays')
    await as(ALPHA_MEMBER, () => assert.rejects(db.query('SELECT public.prune_location_history()'), error => error.code === '42501'))
  })

  await t.test('the badge counts the last 7 days only; opening the room still marks older messages read', async () => {
    const OLD = uuid(108), RECENT = uuid(109)
    await db.exec(`
      SELECT set_config('test.jwt','{"role":"service_role"}',false);
      INSERT INTO public.chat_messages(id,sender_id,team,content,created_at) VALUES
        ('${OLD}','${ALPHA_HEAD}','oscar:alpha','eight days old',now() - interval '8 days'),
        ('${RECENT}','${ALPHA_HEAD}','oscar:alpha','six days old',now() - interval '6 days');
      SELECT set_config('test.jwt','',false);
    `)
    await as(ALPHA_MEMBER, async () => {
      assert.equal(await unread(ALPHA_MEMBER), 1, 'only the message from the last 7 days counts')
      assert.equal(await scalar(`SELECT public.mark_chat_room_read(NULL, NULL, 'oscar:alpha')`), 2, 'both are marked read')
      assert.equal(await unread(ALPHA_MEMBER), 0)
    })
    const indexes = (await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename='chat_messages' AND indexdef LIKE '%(created_at)%'`)).rows
    assert.equal(indexes.length, 1, 'one created_at index, not one per run')
    await db.exec(`DELETE FROM public.chat_messages WHERE id IN ('${OLD}','${RECENT}')`)
  })

  await t.test('the badge and read ticks check room access once per room, not once per message', async () => {
    // The database may move the room check inside the grouping, where it runs
    // for every message. Found in a 50-officer load test: 213 ms per count
    // instead of 3 ms, and four fifths of all database time.
    const BUSY = Array.from({ length: 12 }, (_, n) => uuid(300 + n))
    await db.exec(`
      SELECT set_config('test.jwt','{"role":"service_role"}',false);
      INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES
        ${BUSY.map(id => `('${id}','${ALPHA_HEAD}','oscar:alpha','busy room')`).join(',')};
      SELECT set_config('test.jwt','',false);
      SET track_functions = 'all';
    `)
    // The counter only grows, so each count is measured as a difference.
    const checksSoFar = async () => Number(await scalar(`SELECT coalesce(sum(calls), 0) FROM pg_stat_xact_user_functions WHERE funcname = 'can_access_chat_room'`))
    const count = () => as(ALPHA_MEMBER, async () => {
      await db.exec('BEGIN')
      try {
        const start = await checksSoFar()
        const total = await unread(ALPHA_MEMBER)
        return { total, checks: await checksSoFar() - start }
      } finally { await db.exec('ROLLBACK') }
    })
    const ticks = () => as(ALPHA_MEMBER, async () => {
      await db.exec('BEGIN')
      try {
        const start = await checksSoFar()
        const rows = await readsFor([...BUSY, TANGO_MSG])
        return { rows, checks: await checksSoFar() - start }
      } finally { await db.exec('ROLLBACK') }
    })
    await db.exec(`INSERT INTO public.chat_message_reads(message_id, user_id) VALUES ('${BUSY[0]}','${ALPHA_HEAD}'), ('${BUSY[1]}','${ALPHA_HEAD}')`)
    const before = await count()
    const ticksBefore = await ticks()
    assert.ok(ticksBefore.checks >= 12, `before the fix every message is checked (${ticksBefore.checks} checks)`)
    assert.equal(before.total, 12)
    assert.ok(before.checks >= 12, `before the fix every message is checked (${before.checks} checks)`)
    await db.exec(roomCheckOnce)
    await db.exec(roomCheckOnce) // repeatable
    const after = await count()
    assert.equal(after.total, 12, 'the count itself does not change')
    assert.equal(after.checks, 2, 'one check for each of the two rooms with recent messages')
    const ticksAfter = await ticks()
    assert.deepEqual(ticksAfter.rows, ticksBefore.rows, 'the same read ticks as before')
    assert.deepEqual(ticksAfter.rows, [`${BUSY[0]}:${ALPHA_HEAD}`, `${BUSY[1]}:${ALPHA_HEAD}`])
    assert.equal(ticksAfter.checks, 2, 'one check per room, including the room the officer cannot open')
    await db.exec(`RESET track_functions; DELETE FROM public.chat_messages WHERE id IN (${BUSY.map(id => `'${id}'`).join(',')})`)
  })

  await t.test('receipts follow their message and reader when either is deleted', async () => {
    await db.exec(`DELETE FROM public.chat_messages WHERE id='${READ}'`)
    assert.ok(!(await receipts()).some(row => row.startsWith(READ)))
  })
})
