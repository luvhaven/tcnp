const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Optional runtime: see tests/chat-access-postgres.test.cjs.
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const read = name => fs.readFileSync(`supabase/migrations/${name}`, 'utf8')
const migration = read('20261229200000_chat_pins.sql')
const functionFrom = (sql, name) => { const from = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`); return sql.slice(from, sql.indexOf('$$;', from) + 3) }
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADMIN, EXECUTIVE, HOC, HOP, PROGRAMME_HOP, OFFICER, OUTSIDER, INACTIVE_ADMIN] = [1, 2, 3, 4, 5, 6, 7, 8].map(uuid)
const [PROGRAM, OTHER, PAPA] = [20, 21, 22].map(uuid)

test('actual PostgreSQL: who may pin, who sees pins, and the limit of three', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed.' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA realtime;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TABLE realtime.sent(n serial, payload jsonb, event text, topic text, private boolean);
    CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
      IF current_setting('test.realtime', true) = 'down' THEN RAISE EXCEPTION 'realtime is down'; END IF;
      INSERT INTO realtime.sent(payload, event, topic, private) VALUES (payload, event, topic, private); END $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, role text, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE public.programs(id uuid PRIMARY KEY, hop_user_id uuid);
    CREATE TABLE public.members(user_id uuid, program_id uuid);
    CREATE TABLE public.chat_messages(id uuid PRIMARY KEY, sender_id uuid, program_id uuid, papa_id uuid, team text, content text, attachments jsonb DEFAULT '[]',
      mentions jsonb DEFAULT '[]', is_private boolean DEFAULT false, is_archived boolean DEFAULT false, deleted_at timestamptz, created_at timestamptz DEFAULT now());
    ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id = auth.uid() AND is_active AND role IN ('admin', 'captain')) $$;
    CREATE FUNCTION public.is_programme_head(target_program uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.programs WHERE id = target_program AND hop_user_id = auth.uid()) $$;
    CREATE FUNCTION public.can_access_chat_room(target_program_id uuid DEFAULT NULL, target_papa_id uuid DEFAULT NULL, target_team text DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.members m JOIN public.users u ON u.id = m.user_id AND u.is_active WHERE m.user_id = auth.uid() AND m.program_id = target_program_id) $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
    INSERT INTO public.users(id, role, is_active) VALUES ('${ADMIN}','admin',true),('${EXECUTIVE}','captain',true),('${HOC}','head_of_command',true),('${HOP}','head_of_operations',true),
      ('${PROGRAMME_HOP}','alpha_oscar',true),('${OFFICER}','tango_oscar',true),('${OUTSIDER}','tango_oscar',true),('${INACTIVE_ADMIN}','admin',false);
    INSERT INTO public.programs VALUES ('${PROGRAM}','${PROGRAMME_HOP}'),('${OTHER}',null);
    INSERT INTO public.members SELECT id, '${PROGRAM}' FROM public.users WHERE id NOT IN ('${OUTSIDER}');
    INSERT INTO public.members VALUES ('${PROGRAMME_HOP}','${OTHER}');
  `)
  await db.exec(functionFrom(read('20261025210000_explicit_chat_room_access.sql'), 'can_access_chat_message'))
  await db.exec(migration)
  await db.exec(migration) // repeatable

  const as = async (user, work) => {
    await db.exec(`SELECT set_config('test.user_id','${user}',false); SET ROLE authenticated;`)
    try { return await work() } finally { await db.exec('RESET ROLE') }
  }
  let next = 100
  const message = async (extra = {}) => {
    const row = { id: uuid(next++), sender_id: OFFICER, program_id: PROGRAM, papa_id: null, team: null, content: 'Words', is_private: false, deleted_at: null, ...extra }
    await db.query(`INSERT INTO public.chat_messages(${Object.keys(row)}) VALUES (${Object.keys(row).map((_, i) => `$${i + 1}`)})`, Object.values(row))
    return row.id
  }
  const pin = (user, id, on = true) => as(user, () => db.query('SELECT public.set_chat_message_pinned($1, $2)', [id, on]))
  const pins = (user, program = PROGRAM, papa = null, team = null) => as(user, async () => (await db.query('SELECT * FROM public.get_chat_room_pins($1, $2, $3)', [program, papa, team])).rows)
  const ids = async (...args) => (await pins(...args)).map(row => row.message_id)
  const refused = (work, code = '42501') => assert.rejects(work, error => error.code === code)
  const clear = () => db.exec('DELETE FROM public.chat_pins; DELETE FROM realtime.sent')

  await t.test('admins, executives, the Head of Command and HOPs pin; everyone in the chat sees it', async () => {
    for (const user of [ADMIN, EXECUTIVE, HOC, HOP, PROGRAMME_HOP]) {
      await clear()
      const id = await message({ content: 'Meet at the gate' })
      await pin(user, id)
      const [row, ...rest] = await pins(OFFICER)
      assert.equal(rest.length, 0)
      assert.deepEqual([row.message_id, row.content, row.sender_id, row.pinned_by], [id, 'Meet at the gate', OFFICER, user])
      assert.deepEqual(await ids(OUTSIDER), [], 'someone who cannot open the chat sees none')
      await pin(user, id, false)
      assert.deepEqual(await ids(OFFICER), [])
    }
  })

  await t.test('nobody else can pin or unpin, in any way', async () => {
    await clear()
    const id = await message(), elsewhere = await message({ program_id: OTHER })
    for (const user of [OFFICER, OUTSIDER, INACTIVE_ADMIN]) await refused(pin(user, id))
    await refused(pin(PROGRAMME_HOP, elsewhere), '42501')
    await refused(pin(HOP, elsewhere), '42501')
    await pin(ADMIN, id)
    await refused(pin(OFFICER, id, false))
    await as(OFFICER, async () => {
      await refused(db.query('SELECT * FROM public.chat_pins'))
      await refused(db.query('DELETE FROM public.chat_pins'))
      await refused(db.query('INSERT INTO public.chat_pins(message_id) VALUES ($1)', [elsewhere]))
    })
    await db.exec('SET ROLE anon')
    try { await refused(db.query('SELECT * FROM public.get_chat_room_pins($1, NULL, NULL)', [PROGRAM])); await refused(db.query('SELECT public.set_chat_message_pinned($1, true)', [id])) } finally { await db.exec('RESET ROLE') }
    assert.deepEqual(await ids(OFFICER), [id])
  })

  await t.test('restricted and deleted messages are never pinned or shown', async () => {
    await clear()
    await refused(pin(ADMIN, await message({ is_private: true })), '22023')
    await refused(pin(ADMIN, await message({ deleted_at: new Date().toISOString() })), '22023')
    const id = await message()
    await pin(ADMIN, id)
    await db.query('UPDATE public.chat_messages SET deleted_at = now() WHERE id = $1', [id])
    assert.deepEqual(await ids(ADMIN), [], 'a deleted message leaves the bar for everyone')
    await db.query('DELETE FROM public.chat_messages WHERE id = $1', [id])
    assert.equal((await db.query('SELECT 1 FROM public.chat_pins')).rows.length, 0, 'an erased one takes its pin with it')
  })

  await t.test('three pins, newest first; a fourth replaces the oldest, a deleted one gives way before that', async () => {
    await clear()
    const four = [await message(), await message(), await message(), await message()]
    for (const id of four.slice(0, 3)) await pin(ADMIN, id)
    await pin(ADMIN, four[0])
    assert.deepEqual(await ids(OFFICER), [four[2], four[1], four[0]], 'pinning again changes nothing')
    await pin(ADMIN, four[3])
    assert.deepEqual(await ids(OFFICER), [four[3], four[2], four[1]])
    await db.query('UPDATE public.chat_messages SET deleted_at = now() WHERE id = $1', [four[3]])
    const fifth = await message()
    await pin(ADMIN, fifth)
    assert.deepEqual(await ids(OFFICER), [fifth, four[2], four[1]])
  })

  await t.test('each room has its own pins, and its phones are told on its own topic', async () => {
    await clear()
    const rooms = [
      [{ program_id: PROGRAM }, `chat-feed:program:${PROGRAM}`], [{ program_id: PROGRAM, papa_id: PAPA }, `chat-feed:papa:${PAPA}`],
      [{ program_id: PROGRAM, team: 'music_ministers' }, `chat-feed:music:${PROGRAM}`],
      [{ program_id: null, team: 'swift' }, 'chat-feed:team:swift'], [{ program_id: null, team: 'oscar:alpha' }, 'chat-feed:oscar:alpha'],
    ]
    for (const [room, topic] of rooms) {
      const id = await message(room)
      await pin(ADMIN, id)
      assert.deepEqual(await ids(ADMIN, room.program_id, room.papa_id ?? null, room.team ?? null), [id])
      const news = (await db.query('SELECT * FROM realtime.sent ORDER BY n DESC LIMIT 1')).rows[0]
      assert.deepEqual([news.event, news.topic, news.private, news.payload], ['pins', topic, true, { message_id: id }])
    }
  })

  await t.test('a pin is saved even when the live news cannot be sent', async () => {
    await clear()
    const id = await message()
    await db.exec(`SELECT set_config('test.realtime','down',false)`)
    await pin(ADMIN, id)
    assert.deepEqual(await ids(OFFICER), [id])
  })
})
