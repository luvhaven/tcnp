const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const read = name => fs.readFileSync(`supabase/migrations/${name}.sql`, 'utf8').replace(/\r\n/g, '\n')
const MIGRATION = read('20261225180000_music_minister_papas')
/** One function as the migration that last defined it wrote it. */
const functionOf = (name, fn) => {
  const sql = read(name), from = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`)
  assert.ok(from >= 0, fn)
  return sql.slice(from, sql.indexOf('$$;', from) + 3)
}
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DO = uuid(10), DO_TWO = uuid(11), DO_PAPA = uuid(12), OFFICER = uuid(13), ADMIN = uuid(14), CAPTAIN = uuid(15), INACTIVE = uuid(16)
const RETREAT = uuid(20), CRUSADE = uuid(21), PAST = uuid(22)
const TOLU = uuid(30), BOLA = uuid(31), GRACE = uuid(32), CRUSADE_SINGER = uuid(33), PAST_SINGER = uuid(34)
const MUSIC = 'music_ministers'

test('every row the migration changes is named, and it leaves the applied one alone', () => {
  const body = MIGRATION.replace(/--.*$/gm, '')
  for (const statement of body.match(/\b(?:DELETE FROM|UPDATE public\.)[^;]*;/g) ?? []) assert.match(statement, /WHERE/, statement)
  assert.match(body, /SET LOCAL lock_timeout/)
  assert.doesNotMatch(body, /DROP TABLE|DROP COLUMN|TRUNCATE/)
})

test('actual PostgreSQL: one Music Ministers chat per programme', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA realtime;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt', true), '')::jsonb, '{}'::jsonb) $$;
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('test.topic', true) $$;
    CREATE TABLE realtime.sent(n serial, payload jsonb, topic text);
    CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ INSERT INTO realtime.sent(payload, topic) VALUES (payload, topic) $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, team text, is_active boolean, activation_status text);
    CREATE TABLE public.programs(id uuid PRIMARY KEY, name text, status text);
    CREATE TABLE public.papas(id uuid PRIMARY KEY, full_name text, program_id uuid REFERENCES public.programs(id), is_deleted boolean);
    CREATE UNIQUE INDEX papas_one_music_ministers_group ON public.papas(program_id) WHERE lower(btrim(full_name)) = 'music ministers' AND is_deleted = false;
    CREATE TABLE public.units(id uuid PRIMARY KEY, slug text UNIQUE, is_active boolean);
    CREATE TABLE public.unit_memberships(user_id uuid, unit_id uuid, access_level text, status text);
    CREATE TABLE public.journeys(id uuid PRIMARY KEY, program_id uuid, papa_id uuid, assigned_duty_officer_id uuid, assigned_do_id uuid, status text DEFAULT 'planned', is_deleted boolean DEFAULT false);
    CREATE TABLE public.journey_papas(journey_id uuid, papa_id uuid);
    CREATE TABLE public.journey_duty_officers(journey_id uuid, user_id uuid, status text);
    CREATE TABLE public.chat_room_removals(user_id uuid, program_id uuid, papa_id uuid);
    CREATE TABLE public.current_title_assignments(user_id uuid, program_id uuid, is_active boolean);
    CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, title text, message text, type text, channel text, metadata jsonb);
    CREATE TABLE public.chat_messages(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid REFERENCES public.users(id),
      program_id uuid REFERENCES public.programs(id), papa_id uuid REFERENCES public.papas(id), team text CHECK (team IN ('strength','wisdom','swift')),
      content text, created_at timestamptz DEFAULT now(), updated_at timestamptz, edited_at timestamptz,
      deleted_at timestamptz, deleted_by_admin boolean DEFAULT false, flagged boolean DEFAULT false, flagged_by uuid,
      is_archived boolean DEFAULT false, is_private boolean DEFAULT false, read_by jsonb DEFAULT '[]', mentions jsonb DEFAULT '[]',
      reply_to_id uuid REFERENCES public.chat_messages(id), attachments jsonb DEFAULT '[]');
    CREATE TABLE public.chat_message_reads(message_id uuid, user_id uuid, PRIMARY KEY(message_id, user_id));
    CREATE TABLE public.message_reactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), message_id uuid REFERENCES public.chat_messages(id), user_id uuid, emoji text);
    CREATE TABLE realtime.messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), extension text);
    ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND role IN ('admin','captain')) $$;
    CREATE POLICY users_view_messages ON public.chat_messages FOR SELECT USING (
      team IS NULL OR team = (SELECT u.team FROM public.users u WHERE u.id = auth.uid()) OR is_admin());
    CREATE POLICY active_users_insert_messages ON public.chat_messages FOR INSERT WITH CHECK (
      sender_id = auth.uid() AND (team IS NULL OR team = (SELECT u.team FROM public.users u WHERE u.id = auth.uid()) OR is_admin()));
    CREATE POLICY legacy_everything ON public.message_reactions FOR ALL TO authenticated USING (true) WITH CHECK (true);
    CREATE POLICY legacy_everything ON realtime.messages FOR ALL TO authenticated USING (true) WITH CHECK (true);
    CREATE FUNCTION public.is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active AND activation_status='active') $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND is_active AND activation_status='active' AND role IN ('admin','captain')) $$;
    CREATE FUNCTION public.is_unit_member(unit_slug text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.is_available_program_duty_officer(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(auth.jwt()->>'role','')='service_role' $$;
    GRANT USAGE ON SCHEMA public,auth,realtime TO authenticated,anon,service_role;
    GRANT SELECT ON public.users,public.programs,public.papas TO authenticated;
    GRANT ALL ON public.chat_messages,public.message_reactions,realtime.messages TO authenticated;
    INSERT INTO public.users VALUES ('${DO}','delta_oscar','strength',true,'active'),('${DO_TWO}','delta_oscar','wisdom',true,'active'),('${DO_PAPA}','delta_oscar',null,true,'active'),
      ('${OFFICER}','tango_oscar','swift',true,'active'),('${ADMIN}','admin',null,true,'active'),('${CAPTAIN}','captain',null,true,'active'),('${INACTIVE}','delta_oscar',null,false,'active');
    INSERT INTO public.programs VALUES ('${RETREAT}','Retreat','active'),('${CRUSADE}','Crusade','active'),('${PAST}','Past','archived');
    INSERT INTO public.papas VALUES ('${TOLU}','Tolu','${RETREAT}',false),('${BOLA}','Bola','${RETREAT}',false),('${GRACE}','Grace','${RETREAT}',false),('${CRUSADE_SINGER}','Ada','${CRUSADE}',false),('${PAST_SINGER}','Eze','${PAST}',false);
    INSERT INTO public.journeys(id,program_id,papa_id,assigned_duty_officer_id) VALUES ('${uuid(50)}','${RETREAT}','${TOLU}','${DO}'),('${uuid(51)}','${RETREAT}','${GRACE}','${DO_PAPA}'),
      ('${uuid(53)}','${RETREAT}','${TOLU}','${INACTIVE}'),('${uuid(54)}','${PAST}','${PAST_SINGER}','${OFFICER}');
    INSERT INTO public.journeys(id,program_id,papa_id) VALUES ('${uuid(52)}','${RETREAT}','${GRACE}');
    INSERT INTO public.journey_papas VALUES ('${uuid(52)}','${BOLA}');
    INSERT INTO public.journey_duty_officers VALUES ('${uuid(52)}','${DO_TWO}','acknowledged');
  `)
  // What is deployed, in order.
  await db.exec(read('20261025210000_explicit_chat_room_access'))
  await db.exec(functionOf('20261031121000_chat_auto_members_and_removals', 'is_papa_duty_officer'))
  await db.exec(read('20261129150000_oscar_chat_rooms'))
  await db.exec(functionOf('20261120120000_chat_removals_cleared_on_reassignment', 'clear_journey_chat_removals'))
  await db.exec(functionOf('20261120120000_chat_removals_cleared_on_reassignment', 'chat_removals_clear_on_duty_officer'))
  await db.exec(`CREATE TRIGGER journey_duty_officers_clear_chat_removals AFTER INSERT OR UPDATE ON public.journey_duty_officers FOR EACH ROW EXECUTE FUNCTION public.chat_removals_clear_on_duty_officer();`)
  await db.exec(read('20261214110000_unread_chat_rooms'))
  await db.exec(functionOf('20261220150000_chat_feed_hint_carries_message', 'broadcast_chat_message_hint'))
  await db.exec(`CREATE TRIGGER chat_messages_broadcast_hint AFTER INSERT OR UPDATE OR DELETE ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.broadcast_chat_message_hint();`)

  const rows = async (sql, args) => (await db.query(sql, args)).rows
  const scalar = async (sql, args) => Object.values((await rows(sql, args))[0])[0]
  async function as(userId, fn, role = 'authenticated') {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId ?? ''}',false); SELECT set_config('test.jwt','{"role":"${role}"}',false); SET ROLE ${role};`)
    try { return await fn() } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user_id','',false); SELECT set_config('test.jwt','{"role":"service_role"}',false);`) }
  }
  const opens = (userId, program, papa = null, team = null) => as(userId, () => scalar('SELECT public.can_access_chat_room($1,$2,$3)', [program, papa, team]))
  const music = (userId, program = RETREAT) => opens(userId, program, null, MUSIC)
  const post = (userId, program, papa, team, content = 'hello') => as(userId, () => rows('INSERT INTO public.chat_messages(sender_id,program_id,papa_id,team,content) VALUES ($1,$2,$3,$4,$5) RETURNING id', [userId, program, papa, team, content]))
  const choose = (userId, allowed, program = RETREAT) => as(null, () => rows(`INSERT INTO public.chat_music_room_members(program_id,user_id,allowed) VALUES ($1,$2,$3) ON CONFLICT (program_id,user_id) DO UPDATE SET allowed = excluded.allowed`, [program, userId, allowed]), 'service_role')
  const unread = userId => as(userId, async () => (await scalar('SELECT public.get_unread_chat_rooms()')).map(room => [room.program_id, room.papa_id, room.team, Number(room.unread)]))

  await post(DO, RETREAT, TOLU, null, 'before he was marked')
  assert.equal(await opens(DO, RETREAT, TOLU), true)
  assert.equal(await music(ADMIN), false, 'refused by the deployed rules')

  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // repeatable

  await t.test('nobody is a music minister until marked, so nothing changes by itself', async () => {
    assert.equal(await scalar('SELECT count(*)::int FROM public.papas WHERE is_music_minister'), 0)
    assert.equal(await opens(DO, RETREAT, TOLU), true); assert.equal(await music(ADMIN), false)
    assert.equal(await scalar(`SELECT count(*)::int FROM pg_indexes WHERE indexname = 'papas_one_music_ministers_group'`), 0)
    await db.exec(`UPDATE public.papas SET is_music_minister = true WHERE id IN ('${TOLU}','${BOLA}','${CRUSADE_SINGER}','${PAST_SINGER}')`)
  })

  await t.test('the duty officers of any of them, and the administrators, are in; nobody else is', async () => {
    for (const userId of [DO, DO_TWO, ADMIN, CAPTAIN]) assert.equal(await music(userId), true, userId)
    for (const userId of [DO_PAPA, OFFICER, INACTIVE]) assert.equal(await music(userId), false, userId)
    assert.equal(await music(DO, CRUSADE), false, 'each programme has its own')
    assert.equal(await music(ADMIN, CRUSADE), true)
    assert.equal(await music(ADMIN, PAST), false, 'closed with the programme'); assert.equal(await music(OFFICER, PAST), false)
    assert.equal(await opens(ADMIN, null, null, MUSIC), false); assert.equal(await opens(ADMIN, RETREAT, TOLU, MUSIC), false)
  })

  await t.test('he has no Papa room, and the other rooms are as they were', async () => {
    for (const userId of [DO, ADMIN]) assert.equal(await opens(userId, RETREAT, TOLU), false)
    assert.equal(await opens(DO_PAPA, RETREAT, GRACE), true); assert.equal(await opens(DO, RETREAT, GRACE), false)
    assert.equal(await opens(ADMIN, RETREAT), true); assert.equal(await opens(DO, RETREAT), false)
    assert.equal(await opens(DO, null, null, 'strength'), true); assert.equal(await opens(DO, null, null, 'wisdom'), false)
    assert.equal(await opens(DO, RETREAT, null, 'strength'), false)
  })

  await t.test('messages are posted and read inside the room only, and arrive live on its own topic', async () => {
    await db.exec('DELETE FROM realtime.sent WHERE true')
    const [{ id }] = await post(DO, RETREAT, null, MUSIC, 'sound check at 4')
    const [hint] = await rows('SELECT topic, payload FROM realtime.sent')
    assert.equal(hint.topic, `chat-feed:music:${RETREAT}`); assert.equal(hint.payload.row.id, id)
    await post(ADMIN, RETREAT, null, null, 'program message')
    await post(ADMIN, CRUSADE, null, MUSIC, 'crusade only')
    for (const userId of [DO_PAPA, OFFICER]) await assert.rejects(post(userId, RETREAT, null, MUSIC), /row-level security|do not have access to this chat room/)
    await assert.rejects(post(DO, CRUSADE, null, MUSIC), /row-level security|do not have access to this chat room/)
    await assert.rejects(as(DO, () => rows(`INSERT INTO public.chat_messages(sender_id,program_id,team,content) VALUES ('${ADMIN}','${RETREAT}','${MUSIC}','spoofed')`)), /row-level security|Invalid message metadata/)
    const seen = userId => as(userId, async () => (await rows('SELECT content FROM public.chat_messages ORDER BY content')).map(row => row.content))
    assert.deepEqual(await seen(DO_TWO), ['sound check at 4'])
    assert.deepEqual(await seen(DO_PAPA), [])
    assert.deepEqual(await seen(CAPTAIN), ['crusade only', 'program message', 'sound check at 4'])
  })

  await t.test('unread counts name the room, and a closed Papa room leaves no badge behind', async () => {
    assert.deepEqual(await unread(DO_TWO), [[RETREAT, null, MUSIC, 1]])
    assert.deepEqual(await unread(OFFICER), [])
    assert.ok(!(await unread(CAPTAIN)).some(([, papa]) => papa === TOLU))
  })

  await t.test('the typing topic follows the same access', async () => {
    const topic = (userId, name) => as(userId, () => scalar('SELECT public.can_access_chat_topic($1)', [name]))
    assert.equal(await topic(DO, `chat-room:music:${RETREAT}`), true); assert.equal(await topic(OFFICER, `chat-room:music:${RETREAT}`), false)
    assert.equal(await topic(DO, `chat-room:music:${CRUSADE}`), false); assert.equal(await topic(ADMIN, 'chat-room:music:nope'), false)
    assert.equal(await topic(DO, `chat-room:papa:${TOLU}`), false); assert.equal(await topic(DO, `chat-room:team:${MUSIC}`), false)
  })

  await t.test('an administrator adds and removes; the officer added is told once', async () => {
    const told = async () => (await rows(`SELECT message, metadata->>'url' AS url FROM public.notifications WHERE user_id = '${OFFICER}'`))
    await choose(OFFICER, true); await choose(OFFICER, true)
    assert.equal(await music(OFFICER), true); assert.equal(await music(OFFICER, CRUSADE), false)
    assert.deepEqual(await told(), [{ message: 'You can now join the Music Ministers chat for Retreat.', url: `/chat?programId=${RETREAT}&team=${MUSIC}` }])
    await choose(OFFICER, false); assert.equal(await music(OFFICER), false); assert.equal((await told()).length, 1)
    await choose(DO, false); assert.equal(await music(DO), false, 'a removal overrides the duty')
    await choose(ADMIN, false); assert.equal(await music(ADMIN), true, 'never an administrator')
    await as(DO, async () => {
      assert.deepEqual((await rows('SELECT user_id FROM public.chat_music_room_members')).map(row => row.user_id), [DO], 'an officer sees only their own row')
      await assert.rejects(rows('UPDATE public.chat_music_room_members SET allowed = true WHERE user_id = $1', [DO]), /permission denied/)
      await assert.rejects(rows('SELECT public.notify_music_room_join()'), /permission denied/)
    })
  })

  await t.test('put on duty again for a music minister, a removed officer is back; on another Papa they are not', async () => {
    await db.exec(`INSERT INTO public.journeys(id,program_id,papa_id) VALUES ('${uuid(60)}','${RETREAT}','${GRACE}'),('${uuid(61)}','${RETREAT}','${BOLA}')`)
    await db.exec(`INSERT INTO public.journey_duty_officers VALUES ('${uuid(60)}','${DO}','pending')`)
    assert.equal(await music(DO), false)
    await db.exec(`INSERT INTO public.journey_duty_officers VALUES ('${uuid(61)}','${DO}','pending')`)
    assert.equal(await music(DO), true)
    await choose(OFFICER, true)
    await db.exec(`INSERT INTO public.journey_duty_officers VALUES ('${uuid(61)}','${OFFICER}','pending')`)
    assert.equal(await scalar(`SELECT allowed FROM public.chat_music_room_members WHERE user_id = '${OFFICER}'`), true, 'an invitation is kept')
  })

  await t.test('unmarked, he has his own room and its messages back; the last one out closes the shared room', async () => {
    await db.exec(`UPDATE public.papas SET is_music_minister = false WHERE id = '${TOLU}'`)
    assert.equal(await opens(DO, RETREAT, TOLU), true)
    assert.ok((await as(DO, () => rows('SELECT content FROM public.chat_messages'))).some(row => row.content === 'before he was marked'))
    assert.equal(await music(DO_TWO), true)
    await db.exec(`UPDATE public.papas SET is_deleted = true WHERE id = '${BOLA}'`)
    for (const userId of [DO_TWO, OFFICER, ADMIN]) assert.equal(await music(userId), false)
  })

  await t.test('the column takes the value only with a programme and no Papa', async () => {
    const insert = (program, papa, team) => rows('INSERT INTO public.chat_messages(sender_id,program_id,papa_id,team,content) VALUES ($1,$2,$3,$4,$5)', [ADMIN, program, papa, team, 'x'])
    await insert(CRUSADE, null, MUSIC); await insert(null, null, 'oscar:alpha'); await insert(null, null, 'wisdom')
    for (const scope of [[null, null, MUSIC], [CRUSADE, CRUSADE_SINGER, MUSIC], [null, null, 'elsewhere']]) await assert.rejects(insert(...scope), error => error.code === '23514')
  })
})
