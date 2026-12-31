const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Optional runtime: see tests/chat-access-postgres.test.cjs.
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const read = name => fs.readFileSync(`supabase/migrations/${name}`, 'utf8').replace(/\r\n/g, '\n')
const migration = read('20261231140000_chat_polls.sql')
const functionFrom = (sql, name) => { const from = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`); return sql.slice(from, sql.indexOf('$$;', from) + 3) }
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADMIN, EXECUTIVE, HOC, HOP_ROLE, PROGRAMME_HOP, OFFICER, SECOND, OUTSIDER, INACTIVE_ADMIN] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(uuid)
const [PROGRAM, OTHER, PAPA] = [20, 21, 22].map(uuid)

test('actual PostgreSQL: who creates polls, who votes, and what everyone is told', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed.' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA realtime;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NULL $$;
    CREATE TABLE realtime.sent(n serial, payload jsonb, event text, topic text, private boolean);
    CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
      IF current_setting('test.realtime', true) = 'down' THEN RAISE EXCEPTION 'realtime is down'; END IF;
      INSERT INTO realtime.sent(payload, event, topic, private) VALUES (payload, event, topic, private); END $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY, full_name text, role text, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE public.programs(id uuid PRIMARY KEY, hop_user_id uuid);
    CREATE TABLE public.members(user_id uuid, program_id uuid);
    CREATE TABLE public.chat_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid, program_id uuid, papa_id uuid, team text, content text, attachments jsonb DEFAULT '[]',
      mentions jsonb DEFAULT '[]', is_private boolean DEFAULT false, is_archived boolean DEFAULT false, deleted_at timestamptz, created_at timestamptz DEFAULT now());
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id = auth.uid() AND is_active AND role IN ('admin', 'captain')) $$;
    CREATE FUNCTION public.is_programme_head(target_program uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.programs WHERE id = target_program AND hop_user_id = auth.uid()) $$;
    CREATE FUNCTION public.can_access_chat_room(target_program_id uuid DEFAULT NULL, target_papa_id uuid DEFAULT NULL, target_team text DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT public.is_platform_admin() OR EXISTS(SELECT 1 FROM public.members m JOIN public.users u ON u.id = m.user_id AND u.is_active WHERE m.user_id = auth.uid() AND m.program_id IS NOT DISTINCT FROM target_program_id) $$;
    CREATE FUNCTION public.can_post_chat_photo(target_team text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.can_post_program_chat_photo(target_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
    GRANT SELECT, INSERT, UPDATE ON public.chat_messages TO authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
    INSERT INTO public.users(id, full_name, role, is_active) VALUES ('${ADMIN}','Admin','admin',true),('${EXECUTIVE}','Captain','captain',true),('${HOC}','Hoc','head_of_command',true),('${HOP_ROLE}','Hop','head_of_operations',true),
      ('${PROGRAMME_HOP}','Ada','alpha_oscar',true),('${OFFICER}','Ben','tango_oscar',true),('${SECOND}','Dee','tango_oscar',true),('${OUTSIDER}','Out','tango_oscar',true),('${INACTIVE_ADMIN}','Gone','admin',false);
    INSERT INTO public.programs VALUES ('${PROGRAM}','${PROGRAMME_HOP}'),('${OTHER}',null);
    INSERT INTO public.members SELECT id, '${PROGRAM}' FROM public.users WHERE id <> '${OUTSIDER}';
    INSERT INTO public.members VALUES ('${PROGRAMME_HOP}','${OTHER}'), ('${PROGRAMME_HOP}', NULL), ('${HOC}', NULL);
  `)
  await db.exec(functionFrom(read('20261025210000_explicit_chat_room_access.sql'), 'can_access_chat_message'))
  await db.exec(migration)
  await db.exec(migration) // repeatable
  await db.exec('CREATE TRIGGER chat_messages_guard_photo BEFORE INSERT ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.guard_chat_message_photo()')

  const as = async (user, work) => {
    await db.exec(`SELECT set_config('test.user_id','${user}',false); SET ROLE authenticated;`)
    try { return await work() } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user_id','',false)`) }
  }
  let next = 100
  const definition = (extra = {}) => ({ type: 'poll', question: 'Which gate?', options: ['North', 'South', 'East'], multiple: false, anonymous: false, closes_at: null, ...extra })
  const create = async (user, extra = {}, row = {}) => {
    const values = { id: uuid(next++), sender_id: user, program_id: PROGRAM, papa_id: null, team: null, content: 'anything', attachments: JSON.stringify([definition(extra)]), is_private: false, ...row }
    await as(user, () => db.query(`INSERT INTO public.chat_messages(${Object.keys(values)}) VALUES (${Object.keys(values).map((_, i) => `$${i + 1}`)})`, Object.values(values)))
    return values.id
  }
  const vote = (user, id, choices) => as(user, async () => (await db.query('SELECT public.vote_chat_poll($1, $2) AS v', [id, choices])).rows[0].v)
  const results = (user, ids, program = PROGRAM, papa = null, team = null) => as(user, async () => (await db.query('SELECT public.get_chat_polls($1, $2, $3, $4) AS v', [program, papa, team, ids])).rows[0].v)
  const voters = (user, id) => as(user, async () => (await db.query('SELECT * FROM public.get_chat_poll_voters($1)', [id])).rows)
  const close = (user, id) => as(user, () => db.query('SELECT public.close_chat_poll($1)', [id]))
  const refused = (work, code = '42501') => assert.rejects(work, error => error.code === code)
  const sent = async () => (await db.query('SELECT * FROM realtime.sent ORDER BY n')).rows
  const quiet = () => db.exec(`DELETE FROM realtime.sent WHERE true; UPDATE public.chat_polls SET announced_at = NULL WHERE true`)

  await t.test('admins, executives, the Head of Command and the programme’s own HOP create polls', async () => {
    for (const user of [ADMIN, EXECUTIVE, HOC, PROGRAMME_HOP]) {
      const id = await create(user, { question: '  Which\n gate?  ', options: [' North ', 'South'], extra: 'dropped' })
      const { rows: [message] } = await db.query('SELECT content, attachments FROM public.chat_messages WHERE id = $1', [id])
      assert.equal(message.content, '📊 Which gate?')
      assert.deepEqual(message.attachments, [{ type: 'poll', question: 'Which gate?', options: ['North', 'South'], multiple: false, anonymous: false, closes_at: null }])
      assert.deepEqual(await results(OFFICER, [id]), [{ message_id: id, version: 0, closed_at: null, voters: 0, counts: [0, 0], faces: [[], []], mine: [] }])
    }
    await create(PROGRAMME_HOP, {}, { papa_id: PAPA })
    await create(HOC, {}, { program_id: null, team: 'swift' })
  })

  await t.test('nobody else can, and a HOP cannot outside their programme', async () => {
    for (const user of [OFFICER, HOP_ROLE, INACTIVE_ADMIN]) await refused(create(user))
    await refused(create(PROGRAMME_HOP, {}, { program_id: OTHER }))
    await refused(create(PROGRAMME_HOP, {}, { program_id: null, team: 'swift' }))
    await db.exec('SET ROLE anon')
    try { for (const call of [`can_create_chat_poll(NULL)`, `get_chat_polls(NULL, NULL, NULL, '{}')`, `vote_chat_poll('${uuid(1)}', '{0}')`, `close_chat_poll('${uuid(1)}')`, `announce_chat_poll('${uuid(1)}')`]) await refused(db.query(`SELECT public.${call}`)) } finally { await db.exec('RESET ROLE') }
  })

  await t.test('a poll that makes no sense is refused', async () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    for (const extra of [{ question: '  ' }, { question: 'x'.repeat(301) }, { options: ['One'] }, { options: ['Same', ' same '] }, { options: ['A', ' '] }, { options: 'A' }, { options: ['A', 2] }, { options: Array.from({ length: 13 }, (_, i) => `${i}`) },
      { options: ['A', 'x'.repeat(101)] }, { closes_at: past }, { closes_at: 'soon' }, { closes_at: '2099-01-01T00:00:00Z' }]) await refused(create(ADMIN, extra), '23514')
    await refused(create(ADMIN, {}, { is_private: true }), '23514')
    await refused(create(ADMIN, {}, { attachments: JSON.stringify([definition(), definition()]) }), '23514')
    await refused(create(ADMIN, {}, { attachments: JSON.stringify([{ type: 'image' }, definition()]) }), '23514')
    const { rows } = await db.query('SELECT 1 FROM public.chat_messages m WHERE NOT EXISTS (SELECT 1 FROM public.chat_polls p WHERE p.message_id = m.id)')
    assert.equal(rows.length, 0)
  })

  await t.test('sending the same poll twice keeps one, and its question cannot be reworded', async () => {
    const id = await create(ADMIN)
    await refused(create(ADMIN, {}, { id }), '23505')
    await refused(as(ADMIN, () => db.query(`UPDATE public.chat_messages SET content = 'Other' WHERE id = $1`, [id])))
  })

  await t.test('one answer: voting, changing and taking it back; several where allowed', async () => {
    const one = await create(ADMIN), many = await create(ADMIN, { multiple: true })
    assert.deepEqual((await vote(OFFICER, one, [0])).counts, [1, 0, 0])
    const changed = await vote(OFFICER, one, [2])
    assert.deepEqual([changed.counts, changed.mine, changed.voters, changed.faces], [[0, 0, 1], [2], 1, [[], [], [OFFICER]]])
    await refused(vote(OFFICER, one, [0, 1]), '22023')
    assert.deepEqual((await vote(OFFICER, one, [])).counts, [0, 0, 0])
    await vote(SECOND, many, [0, 1, 1])
    const both = await vote(OFFICER, many, [1])
    assert.deepEqual([both.counts, both.voters], [[1, 2, 0], 2])
    for (const bad of [[3], [-1], [null]]) await refused(vote(OFFICER, many, bad), '22023')
    assert.deepEqual((await results(SECOND, [many]))[0].mine, [0, 1])
    assert.deepEqual((await voters(OFFICER, many)).map(row => [row.full_name, row.choice]), [['Dee', 0], ['Ben', 1], ['Dee', 1]])
  })

  await t.test('only someone who can open the chat sees a poll or votes, and the tables are closed', async () => {
    const id = await create(ADMIN)
    assert.deepEqual(await results(OUTSIDER, [id]), [])
    assert.deepEqual(await results(PROGRAMME_HOP, [id], OTHER), [], 'asked for through another room')
    await refused(vote(OUTSIDER, id, [0]))
    await refused(voters(OUTSIDER, id))
    await as(ADMIN, async () => { for (const table of ['chat_polls', 'chat_poll_votes']) { await refused(db.query(`SELECT * FROM public.${table}`)); await refused(db.query(`DELETE FROM public.${table}`)) } })
    await db.query('UPDATE public.chat_messages SET deleted_at = now() WHERE id = $1', [id])
    assert.deepEqual(await results(ADMIN, [id]), [])
    for (const user of [OFFICER, ADMIN]) await refused(vote(user, id, [0]))
    await vote(OFFICER, await create(ADMIN), [0])
    await db.query('DELETE FROM public.chat_messages WHERE id = $1', [id])
    assert.equal((await db.query('SELECT 1 FROM public.chat_polls WHERE message_id = $1', [id])).rows.length, 0)
  })

  await t.test('an anonymous poll never says who voted, to anyone', async () => {
    const id = await create(ADMIN, { anonymous: true })
    await quiet()
    const answer = await vote(OFFICER, id, [1])
    assert.equal(answer.faces, null)
    const [news] = await sent()
    assert.ok(!JSON.stringify(news.payload).includes(OFFICER))
    assert.equal((await results(ADMIN, [id]))[0].faces, null)
    await refused(voters(ADMIN, id))
  })

  await t.test('closing: by its creator or someone who may create polls here, or by the clock', async () => {
    const id = await create(ADMIN)
    await vote(OFFICER, id, [0])
    await refused(close(OFFICER, id))
    await quiet()
    await close(PROGRAMME_HOP, id)
    await refused(vote(OFFICER, id, [1]), '22023')
    const [{ closed_at, counts }] = await results(OFFICER, [id])
    assert.ok(closed_at)
    assert.deepEqual(counts, [1, 0, 0])
    assert.equal((await sent()).length, 1, 'phones are told at once')
    await close(ADMIN, id)
    assert.equal((await sent()).length, 1, 'closing twice changes nothing')
    const timed = await create(ADMIN, { closes_at: new Date(Date.now() + 3_600_000).toISOString() })
    await vote(OFFICER, timed, [0])
    await db.query(`UPDATE public.chat_polls SET closes_at = now() - interval '1 second' WHERE message_id = $1`, [timed])
    await refused(vote(SECOND, timed, [0]), '22023')
  })

  await t.test('a burst of votes sends one piece of news, and the last counts still go out', async () => {
    const id = await create(ADMIN)
    await quiet()
    assert.equal((await vote(OFFICER, id, [0])).announced, true)
    assert.equal((await vote(SECOND, id, [0])).announced, false)
    assert.equal((await vote(HOC, id, [1])).announced, false)
    assert.equal((await vote(HOC, id, [1])).announced, true, 'the same vote again changes nothing')
    let news = await sent()
    assert.equal(news.length, 1)
    assert.deepEqual([news[0].event, news[0].topic, news[0].private, news[0].payload.counts], ['polls', `chat-feed:program:${PROGRAM}`, true, [1, 0, 0]])
    assert.equal(news[0].payload.mine, undefined)
    const announce = user => as(user, () => db.query('SELECT public.announce_chat_poll($1)', [id]))
    await announce(SECOND)
    assert.equal((await sent()).length, 1, 'too soon')
    await db.exec(`UPDATE public.chat_polls SET announced_at = now() - interval '3 seconds' WHERE true`)
    await announce(OUTSIDER)
    assert.equal((await sent()).length, 1, 'not theirs to ask')
    await announce(SECOND); await announce(HOC)
    news = await sent()
    assert.equal(news.length, 2, 'the second phone finds it done')
    assert.deepEqual([news[1].payload.counts, news[1].payload.voters], [[2, 1, 0], 3])
  })

  await t.test('each room hears of its own polls, and a vote is saved when the news cannot be sent', async () => {
    const rooms = [[{ papa_id: PAPA }, `chat-feed:papa:${PAPA}`], [{ team: 'music_ministers' }, `chat-feed:music:${PROGRAM}`], [{ program_id: null, team: 'swift' }, 'chat-feed:team:swift'], [{ program_id: null, team: 'oscar:alpha' }, 'chat-feed:oscar:alpha']]
    for (const [room, topic] of rooms) {
      const id = await create(ADMIN, {}, room)
      await vote(ADMIN, id, [0])
      assert.equal((await sent()).at(-1).topic, topic)
    }
    const id = await create(ADMIN)
    await db.exec(`SELECT set_config('test.realtime','down',false)`)
    assert.deepEqual((await vote(OFFICER, id, [0])).counts, [1, 0, 0])
    assert.equal((await results(OFFICER, [id]))[0].voters, 1)
  })

  await t.test('photos, documents and words are treated as before', async () => {
    const plain = values => as(OFFICER, () => db.query('INSERT INTO public.chat_messages(sender_id, program_id, content, attachments) VALUES ($1, $2, $3, $4)', [OFFICER, PROGRAM, 'Hello', JSON.stringify(values)]))
    await plain([])
    await refused(plain([{ type: 'other' }]), '23514')
    assert.equal(functionFrom(migration, 'guard_chat_message_photo').replace("IN ('document', 'poll')", "= 'document'"), functionFrom(read('20261229130000_chat_documents.sql'), 'guard_chat_message_photo'), 'only the one word differs')
  })
})

test('every UPDATE and DELETE names its rows, which the live API requires', () => {
  for (const [statement] of migration.replace(/--.*$/gm, '').matchAll(/^\s*(?:UPDATE public|DELETE FROM)[^;]*;/gm)) assert.match(statement, /\bWHERE\b/, statement)
})
