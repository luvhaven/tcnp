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
const runningCount = fs.readFileSync('supabase/migrations/20261203150000_unread_badge_running_count.sql', 'utf8')
const unreadRooms = fs.readFileSync('supabase/migrations/20261214110000_unread_chat_rooms.sql', 'utf8')
const feedHints = fs.readFileSync('supabase/migrations/20261203160000_chat_feed_hints.sql', 'utf8')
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
  await db.exec(unreadRooms)
  await db.exec(unreadRooms) // repeatable

  async function as(userId, fn) {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SELECT set_config('test.jwt','{"role":"authenticated"}',false); SET ROLE authenticated;`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0]
  const unread = userId => scalar('SELECT public.get_unread_message_count($1)', [userId])
  const unreadByRoom = () => scalar('SELECT public.get_unread_chat_rooms()')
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

  await t.test('the same unread messages are reported per room, with the mentions of the caller', async () => {
    // UNREAD + PRIVATE_MENTION in the Alpha room; one of them mentions this officer.
    await as(ALPHA_MEMBER, async () => assert.deepEqual(await unreadByRoom(),
      [{ program_id: null, papa_id: null, team: 'oscar:alpha', unread: 2, mentions: 1 }]))
    // Tango's member wrote the only Tango message and cannot open Alpha.
    await as(TANGO_MEMBER, async () => assert.deepEqual(await unreadByRoom(), []))
    // An executive can open every Oscar: both rooms, and no mention of them.
    await as(EXECUTIVE, async () => assert.deepEqual(
      (await unreadByRoom()).sort((a, b) => a.team.localeCompare(b.team)),
      [{ program_id: null, papa_id: null, team: 'oscar:alpha', unread: 3, mentions: 0 }, { program_id: null, papa_id: null, team: 'oscar:tango', unread: 1, mentions: 0 }]))
    await as(INACTIVE, async () => assert.deepEqual(await unreadByRoom(), []))
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','',false); SELECT set_config('test.jwt','{"role":"anon"}',false); SET ROLE anon;`)
    try { await assert.rejects(db.query('SELECT public.get_unread_chat_rooms()'), error => error.code === '42501') } finally { await db.exec('RESET ROLE') }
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

  await t.test('the badge keeps a running count and only reads messages newer than it', async () => {
    // Counting read every message of the last 7 days on every call, so it
    // slowed down as a programme went on (6 ms at 1,200 messages, 14 ms at 1,900).
    const OLD_ONE = uuid(401), OLD_TWO = uuid(402), FRESH = uuid(403), BACKLOG = uuid(404)
    const asBackend = sql => db.exec(`SELECT set_config('test.jwt','{"role":"service_role"}',false); ${sql}; SELECT set_config('test.jwt','',false);`)
    await asBackend(`INSERT INTO public.chat_messages(id,sender_id,team,content,created_at) VALUES
      ('${OLD_ONE}','${ALPHA_HEAD}','oscar:alpha','ten minutes old',now() - interval '10 minutes'),
      ('${OLD_TWO}','${ALPHA_HEAD}','oscar:alpha','ten minutes old',now() - interval '10 minutes')`)
    await as(ALPHA_MEMBER, async () => assert.equal(await unread(ALPHA_MEMBER), 2, 'still correct before the change'))
    await db.exec(runningCount)
    await db.exec(runningCount) // repeatable
    const stored = async userId => (await db.query(
      `SELECT base_count, computed_at::text AS computed_at, counted_through < now() - interval '50 seconds' AS leaves_out_the_last_minute
       FROM public.chat_unread_cache WHERE user_id = $1`, [userId])).rows[0]
    const checksSoFar = async () => Number(await scalar(`SELECT coalesce(sum(calls), 0) FROM pg_stat_xact_user_functions WHERE funcname = 'can_access_chat_room'`))
    const countWithChecks = () => as(ALPHA_MEMBER, async () => {
      await db.exec('BEGIN')
      try {
        const start = await checksSoFar()
        const total = await unread(ALPHA_MEMBER)
        return { total, checks: await checksSoFar() - start }
      } finally { await db.exec('ROLLBACK') }
    })

    // A read-only caller gets the right number and nothing is stored.
    await as(ALPHA_MEMBER, async () => {
      await db.exec('BEGIN READ ONLY')
      try { assert.equal(await unread(ALPHA_MEMBER), 2) } finally { await db.exec('ROLLBACK') }
    })
    assert.equal(await stored(ALPHA_MEMBER), undefined)

    // The first call counts in full and stores the result.
    await as(ALPHA_MEMBER, async () => assert.equal(await unread(ALPHA_MEMBER), 2))
    const first = await stored(ALPHA_MEMBER)
    assert.equal(first.base_count, 2)
    assert.equal(first.leaves_out_the_last_minute, true, 'a message still being saved is never missed')

    // A new message is added on top of the stored count; nothing is recounted.
    await asBackend(`INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES ('${FRESH}','${ALPHA_HEAD}','oscar:alpha','just now')`)
    await db.exec(`SET track_functions = 'all'`)
    // TANGO_MSG, in a room this officer cannot open, is also only seconds old.
    assert.deepEqual(await countWithChecks(), { total: 3, checks: 2 }, 'one check for each of the two rooms with a new message')
    assert.deepEqual(await stored(ALPHA_MEMBER), first, 'the stored count is untouched')

    // Reading that new message needs no recount either.
    await as(ALPHA_MEMBER, () => db.query('SELECT public.mark_chat_messages_read($1::uuid[])', [[FRESH, OWN]]))
    assert.deepEqual(await stored(ALPHA_MEMBER), first)
    assert.deepEqual(await countWithChecks(), { total: 2, checks: 1 }, 'the two older unread messages come from the stored count; their room is not checked again')
    await db.exec('RESET track_functions')

    // Reading a message the stored count includes makes the next call recount.
    await as(ALPHA_MEMBER, () => db.query('SELECT public.mark_chat_messages_read($1::uuid[])', [[OLD_ONE]]))
    assert.equal((await stored(ALPHA_MEMBER)).computed_at, '-infinity')
    await as(ALPHA_MEMBER, async () => assert.equal(await unread(ALPHA_MEMBER), 1))
    const second = await stored(ALPHA_MEMBER)
    assert.equal(second.base_count, 1)
    assert.notEqual(second.computed_at, first.computed_at)

    // A change nobody read their way into shows at the next full count.
    await asBackend(`UPDATE public.chat_messages SET deleted_at = now() WHERE id = '${OLD_TWO}';
      INSERT INTO public.chat_messages(id,sender_id,team,content,created_at) VALUES ('${BACKLOG}','${ALPHA_HEAD}','oscar:alpha','ten minutes old',now() - interval '10 minutes')`)
    await as(ALPHA_MEMBER, async () => assert.equal(await unread(ALPHA_MEMBER), 1, 'the stored count answers for up to 5 minutes'))
    await db.exec(`UPDATE public.chat_unread_cache SET computed_at = now() - interval '6 minutes' WHERE user_id = '${ALPHA_MEMBER}'`)
    await as(ALPHA_MEMBER, async () => assert.equal(await unread(ALPHA_MEMBER), 1, 'OLD_TWO is gone, BACKLOG has arrived'))
    assert.equal((await stored(ALPHA_MEMBER)).base_count, 1)

    // Opening the room clears the badge at once.
    await as(ALPHA_MEMBER, async () => {
      assert.equal(await scalar(`SELECT public.mark_chat_room_read(NULL, NULL, 'oscar:alpha')`), 1)
      assert.equal(await unread(ALPHA_MEMBER), 0)
      assert.equal(await scalar(`SELECT public.mark_chat_room_read(NULL, NULL, 'oscar:alpha')`), 0)
    })
    assert.equal((await stored(ALPHA_MEMBER)).base_count, 0)

    // The stored counts are private, and one officer cannot touch another's.
    await as(ALPHA_MEMBER, async () => {
      await assert.rejects(db.query('SELECT * FROM public.chat_unread_cache'), error => error.code === '42501')
      await assert.rejects(db.query('SELECT public.settle_chat_unread_cache($1, $2::uuid[])', [ALPHA_HEAD, [OLD_ONE]]), error => error.code === '42501')
      await assert.rejects(db.query('SELECT public.lock_chat_unread_cache($1)', [ALPHA_HEAD]), error => error.code === '42501')
      assert.equal(await unread(ALPHA_HEAD), 0, 'nobody can read another officer\'s badge')
    })
    assert.equal(await stored(ALPHA_HEAD), undefined, 'and asking stores nothing for them')
    await as(INACTIVE, async () => assert.equal(await unread(INACTIVE), 0))
    assert.equal(await stored(INACTIVE), undefined)
    // The head has not read the member's own message.
    await as(ALPHA_HEAD, async () => assert.equal(await unread(ALPHA_HEAD), 1))
    await db.exec(`DELETE FROM public.chat_messages WHERE id IN ('${OLD_ONE}','${OLD_TWO}','${FRESH}','${BACKLOG}')`)
  })

  await t.test('a saved, edited or deleted message sends the room a hint with no content', async () => {
    const PROGRAM = uuid(40), PAPA = uuid(41), CASCADE_PAPA = uuid(42)
    const asBackend = sql => db.exec(`SELECT set_config('test.jwt','{"role":"service_role"}',false); ${sql}; SELECT set_config('test.jwt','',false);`)
    await db.exec(feedHints)
    await db.exec(feedHints) // repeatable
    assert.equal(Number(await scalar(`SELECT count(*) FROM pg_trigger WHERE tgname = 'chat_messages_broadcast_hint'`)), 1)

    // Without a working realtime.send the message is still saved.
    const UNSENT = uuid(500)
    await as(ALPHA_MEMBER, () => db.query(`INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES ($1,$2,'oscar:alpha','no realtime')`, [UNSENT, ALPHA_MEMBER]))
    await db.exec(`
      CREATE TABLE realtime.sent(n serial, payload jsonb, event text, topic text, private boolean);
      CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
      BEGIN
        IF payload->>'message_id' = '${uuid(599)}' THEN RAISE EXCEPTION 'realtime is down'; END IF;
        INSERT INTO realtime.sent(payload, event, topic, private) VALUES (payload, event, topic, private);
      END $$;
      INSERT INTO public.programs VALUES ('${PROGRAM}','active');
      INSERT INTO public.papas VALUES ('${PAPA}','${PROGRAM}',false),('${CASCADE_PAPA}','${PROGRAM}',false);
      ALTER TABLE public.chat_messages DROP CONSTRAINT chat_messages_papa_id_fkey,
        ADD CONSTRAINT chat_messages_papa_id_fkey FOREIGN KEY (papa_id) REFERENCES public.papas(id) ON DELETE CASCADE;
    `)
    const sent = async () => {
      const rows = (await db.query('SELECT payload, event, topic, private FROM realtime.sent ORDER BY n')).rows
      await db.exec('DELETE FROM realtime.sent')
      return rows.map(row => `${row.topic} ${row.event} ${row.private} ${row.payload.op} ${row.payload.message_id} ${Object.keys(row.payload).sort()}`)
    }
    const hint = (topic, id, op) => `${topic} message true ${op} ${id} message_id,op`

    // One hint per room kind, named like conversationKey() in the app.
    const OSCAR = uuid(501), TEAM = uuid(502), IN_PROGRAM = uuid(503), IN_PAPA = uuid(504), RESTRICTED = uuid(505), WITH_PAPA = uuid(506), DOWN = uuid(599)
    await as(ALPHA_MEMBER, () => db.query(`INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES ($1,$2,'oscar:alpha','secret words')`, [OSCAR, ALPHA_MEMBER]))
    await asBackend(`INSERT INTO public.chat_messages(id,sender_id,team,program_id,papa_id,content,is_private,mentions) VALUES
      ('${TEAM}','${ALPHA_MEMBER}','strength',NULL,NULL,'team',false,'[]'),
      ('${IN_PROGRAM}','${ALPHA_MEMBER}',NULL,'${PROGRAM}',NULL,'program',false,'[]'),
      ('${IN_PAPA}','${ALPHA_MEMBER}',NULL,'${PROGRAM}','${PAPA}','papa',false,'[]'),
      ('${RESTRICTED}','${ALPHA_HEAD}','oscar:alpha',NULL,NULL,'restricted',true,'["${ALPHA_MEMBER}"]'),
      ('${DOWN}','${ALPHA_MEMBER}','oscar:alpha',NULL,NULL,'sent while realtime failed',false,'[]'),
      ('${WITH_PAPA}','${ALPHA_MEMBER}',NULL,'${PROGRAM}','${CASCADE_PAPA}','goes with its Papa',false,'[]')`)
    assert.deepEqual(await sent(), [
      hint('chat-feed:oscar:alpha', OSCAR, 'INSERT'),
      hint('chat-feed:team:strength', TEAM, 'INSERT'),
      hint(`chat-feed:program:${PROGRAM}`, IN_PROGRAM, 'INSERT'),
      hint(`chat-feed:papa:${PAPA}`, IN_PAPA, 'INSERT'),
      hint(`chat-feed:papa:${CASCADE_PAPA}`, WITH_PAPA, 'INSERT'),
    ], 'id and kind of change only; restricted messages are never hinted; a failed hint loses nothing')
    assert.equal(Number(await scalar(`SELECT count(*) FROM public.chat_messages WHERE id IN ('${DOWN}','${UNSENT}')`)), 2, 'both messages were saved')

    // Edits and removals are hinted; receipts and archiving are not.
    await asBackend(`
      UPDATE public.chat_messages SET read_by = '["${ALPHA_HEAD}"]', updated_at = now() WHERE id = '${OSCAR}';
      UPDATE public.chat_messages SET is_archived = true WHERE id = '${TEAM}';
      UPDATE public.chat_messages SET content = 'edited' WHERE id = '${RESTRICTED}';
      UPDATE public.chat_messages SET content = 'edited' WHERE id = '${OSCAR}';
      UPDATE public.chat_messages SET deleted_at = now() WHERE id = '${IN_PROGRAM}';
      DELETE FROM public.chat_messages WHERE id IN ('${IN_PAPA}', '${RESTRICTED}');
      DELETE FROM public.papas WHERE id = '${CASCADE_PAPA}'`)
    assert.deepEqual((await sent()).sort(), [
      hint('chat-feed:oscar:alpha', OSCAR, 'UPDATE'),
      hint(`chat-feed:program:${PROGRAM}`, IN_PROGRAM, 'UPDATE'),
      hint(`chat-feed:papa:${PAPA}`, IN_PAPA, 'DELETE'),
      hint('chat-feed:oscar:alpha', RESTRICTED, 'DELETE'),
    ].sort(), 'a deletion carries only the id; a room emptied with its Papa sends nothing')
    assert.equal(Number(await scalar(`SELECT count(*) FROM public.chat_messages WHERE id = '${WITH_PAPA}'`)), 0)

    // Only officers who can open the room may listen, and no app can send.
    const feed = name => scalar('SELECT public.can_receive_chat_feed($1)', [name])
    const listen = async name => {
      await db.query(`SELECT set_config('test.topic', $1, false)`, [name])
      return Number(await scalar('SELECT count(*) FROM realtime.messages'))
    }
    await db.exec(`DELETE FROM realtime.messages; INSERT INTO realtime.messages(extension) VALUES ('broadcast')`)
    await as(ALPHA_MEMBER, async () => {
      assert.equal(await feed('chat-feed:oscar:alpha'), true)
      assert.equal(await feed('chat-feed:team:strength'), true)
      for (const name of ['chat-feed:oscar:tango', 'chat-feed:team:wisdom', 'chat-feed:oscar:alpha:x', 'chat-room:oscar:alpha', 'oscar:alpha', null]) {
        assert.equal(await feed(name), false, String(name))
      }
      // The test database has a broad "everything" policy on realtime.messages:
      // the guards must hold even then.
      assert.equal(await listen('chat-feed:oscar:alpha'), 1)
      assert.equal(await listen('chat-feed:oscar:tango'), 0)
      assert.equal(await listen('dashboard-deletions'), 1, 'other topics are not affected')
      await db.query(`SELECT set_config('test.topic', 'chat-feed:oscar:alpha', false)`)
      await assert.rejects(db.exec(`INSERT INTO realtime.messages(extension) VALUES ('broadcast')`), error => error.code === '42501', 'hints come from the database only')
      await db.query(`SELECT set_config('test.topic', 'chat-room:oscar:alpha', false)`)
      await db.exec(`INSERT INTO realtime.messages(extension) VALUES ('broadcast')`) // typing still works
    })
    await as(TANGO_MEMBER, async () => assert.equal(await listen('chat-feed:oscar:alpha'), 0))
    await as(EXECUTIVE, async () => assert.equal(await listen('chat-feed:oscar:tango'), 2, 'executives can open every Oscar (two rows by now)'))
    await as(INACTIVE, async () => assert.equal(await listen('chat-feed:oscar:alpha'), 0))
    await db.query(`SELECT set_config('test.topic', '', false)`)
  })

  await t.test('receipts follow their message and reader when either is deleted', async () => {
    await db.exec(`DELETE FROM public.chat_messages WHERE id='${READ}'`)
    assert.ok(!(await receipts()).some(row => row.startsWith(READ)))
  })
})
