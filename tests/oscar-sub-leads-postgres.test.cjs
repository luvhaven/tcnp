const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const read = name => fs.readFileSync(`supabase/migrations/${name}.sql`, 'utf8').replace(/\r\n/g, '\n')
const MIGRATION = read('20261229160000_oscar_sub_leads_everywhere')
/** One statement or function, as the migration that last defined it wrote it. */
const between = (name, start, end) => {
  const sql = read(name), from = sql.indexOf(start)
  assert.ok(from >= 0, `${name}: ${start}`)
  return sql.slice(from, sql.indexOf(end, from) + end.length)
}
const functionOf = (name, fn) => between(name, `CREATE OR REPLACE FUNCTION public.${fn}(`, '$$;')
const triggerOf = (name, trigger) => between(name, `CREATE TRIGGER ${trigger}`, ';')

const id = n => `66000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(1), HOC = id(2), COMMAND = id(3)
const ALPHA_LEAD = id(10), ALPHA_A = id(11), ALPHA_B = id(12), ALPHA_OFF = id(13)
const TANGO_LEAD = id(20), TANGO_A = id(21), DEN_SUB = id(30), ECHO_LEAD = id(40), HIDDEN_LEAD = id(41), QA_LEAD = id(42), DELTA = id(50)
const RETREAT = id(60), CRUSADE = id(61), PAST = id(62), TEST_RUN = id(63)
const TOLU = id(70), SINGER = id(71)
const AUTO = ['OSCAR_TEAM_LEAD_AUTO', 'OSCAR_SUB_TEAM_LEAD_AUTO']

test('the migration names every row it changes and drops nothing', () => {
  const body = MIGRATION.replace(/--.*$/gm, '')
  for (const statement of body.match(/\b(?:DELETE FROM public\.|UPDATE public\.)[^;]*;/g) ?? []) assert.match(statement, /WHERE/, statement)
  assert.match(body, /SET LOCAL lock_timeout/)
  assert.doesNotMatch(body, /DROP TABLE|DROP COLUMN|TRUNCATE/)
})

async function world() {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text, email text, photo_url text, role text, oscar text, team text,
      is_active boolean DEFAULT true, activation_status text DEFAULT 'active', has_admin_access boolean DEFAULT false, is_directory_hidden boolean DEFAULT false);
    CREATE TABLE programs(id uuid PRIMARY KEY, name text, status text, hop_user_id uuid, is_test boolean DEFAULT false);
    CREATE TABLE papas(id uuid PRIMARY KEY, full_name text, program_id uuid, is_deleted boolean DEFAULT false, is_music_minister boolean DEFAULT false);
    CREATE TABLE units(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE, name text, is_active boolean DEFAULT true);
    CREATE TABLE unit_memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid NOT NULL REFERENCES units(id), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      access_level text NOT NULL DEFAULT 'member' CHECK (access_level IN ('member','sub_lead','head')), status text NOT NULL DEFAULT 'active', managed_by_legacy boolean NOT NULL DEFAULT false,
      assigned_by uuid, updated_at timestamptz DEFAULT now(), UNIQUE(unit_id, user_id));
    CREATE TABLE official_titles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text UNIQUE, name text, unit text, is_fixed boolean, is_team_lead boolean, max_positions int, description text);
    CREATE TABLE title_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id) ON DELETE CASCADE, title_id uuid REFERENCES official_titles(id), program_id uuid REFERENCES programs(id),
      assigned_by uuid, is_active boolean, assigned_at timestamptz DEFAULT now(), UNIQUE(user_id, title_id, program_id));
    CREATE VIEW current_title_assignments AS SELECT * FROM title_assignments WHERE is_active;
    CREATE TABLE notifications(id bigserial PRIMARY KEY, user_id uuid, title text, message text, type text, channel text, metadata jsonb, is_read boolean);
    CREATE TABLE chat_room_removals(user_id uuid, program_id uuid, papa_id uuid, UNIQUE NULLS NOT DISTINCT (user_id, program_id, papa_id));
    CREATE TABLE chat_room_memberships(user_id uuid, program_id uuid, papa_id uuid);
    CREATE TABLE chat_music_room_members(program_id uuid, user_id uuid, allowed boolean, PRIMARY KEY(program_id, user_id));
    CREATE TABLE chat_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid, program_id uuid, papa_id uuid, team text, content text);
    CREATE FUNCTION current_user_platform_rank() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT CASE WHEN has_admin_access OR role IN ('super_admin','dev_admin','admin','captain','vice_captain') THEN 80 WHEN role IN ('head_of_command','command') THEN 60 ELSE 0 END
      FROM users WHERE id = auth.uid() AND is_active AND activation_status = 'active' $$;
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce(current_user_platform_rank(), 0) >= 80 $$;
    CREATE FUNCTION is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce(current_user_platform_rank(), 0) >= 60 $$;
    CREATE FUNCTION is_music_minister_duty_officer(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION is_papa_duty_officer(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION is_available_program_duty_officer(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    ALTER TABLE unit_memberships ENABLE ROW LEVEL SECURITY;
    ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_team_read ON chat_messages FOR SELECT TO authenticated USING (team IS NULL OR team = (SELECT u.team FROM users u WHERE u.id = auth.uid()) OR team LIKE 'oscar:%');
    CREATE POLICY own_team_post ON chat_messages FOR INSERT TO authenticated WITH CHECK (sender_id = auth.uid() AND (team IS NULL OR team = (SELECT u.team FROM users u WHERE u.id = auth.uid())));
    INSERT INTO units(slug, name) SELECT s, initcap(s) FROM unnest(ARRAY['alpha','command','compliance','echo','november_nest','november_den','serial','tango','training','victor','welfare']) s;
    INSERT INTO official_titles(code, name, unit, max_positions) VALUES ('HEAD_OF_OPERATIONS','Head of Operations','command',1), ('TANGO_OSCAR_LEAD','Team Lead - Tango','tango',1), ('DELTA_OSCAR','Delta Oscar','delta',1000);
  `)
  // What is deployed, in order.
  await db.exec([
    functionOf('20260901090000_unit_operations_foundation', 'is_unit_member'),
    functionOf('20261115120000_november_den_unit_foundation', 'mark_curated_unit_membership'), triggerOf('20261115120000_november_den_unit_foundation', 'unit_memberships_mark_curated'),
    functionOf('20261115120000_november_den_unit_foundation', 'legacy_matches_november_den'),
    functionOf('20261115150000_programme_addition_requests', 'can_approve_program_additions'),
    ...['legacy_matches_unit', 'legacy_unit_access_level', 'rebuild_legacy_unit_memberships', 'sync_legacy_unit_memberships_for_user'].map(fn => functionOf('20261116170000_unit_access_single_rule', fn)),
    triggerOf('20260901090000_unit_operations_foundation', 'users_sync_legacy_unit_memberships'),
    functionOf('20261120120000_chat_removals_cleared_on_reassignment', 'chat_removals_clear_on_title_assignment'), triggerOf('20261120120000_chat_removals_cleared_on_reassignment', 'title_assignments_clear_chat_removals'),
    ...['is_unit_head', 'is_tango_programme_lead', 'can_manage_unit'].map(fn => functionOf('20261121140000_tango_programme_lead', fn)),
    between('20261121140000_tango_programme_lead', 'CREATE POLICY unit_memberships_scoped_write', ';'),
    `CREATE OR REPLACE FUNCTION public.notify_program_chat_join() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;`,
    triggerOf('20261026120000_device_push_and_chat_invites', 'title_assignment_notify_chat'),
    functionOf('20261129150000_oscar_chat_rooms', 'is_chat_oscar_unit'),
    functionOf('20261222180000_programme_hop', 'sync_programme_hop'), triggerOf('20261222180000_programme_hop', 'programs_sync_hop'),
  ].join('\n'))
  await db.exec(`
    GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
    GRANT SELECT ON users, units, programs, papas TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON unit_memberships, chat_messages TO authenticated;
    INSERT INTO users(id, full_name, role, oscar, team) VALUES
      ('${ADMIN}','Admin','admin',NULL,NULL), ('${HOC}','Hoc','head_of_command','Command',NULL), ('${COMMAND}','Com','command','Command',NULL),
      ('${ALPHA_LEAD}','Ada','head_alpha_oscar','Alpha Oscar','strength'), ('${ALPHA_A}','Bayo','alpha_oscar','Alpha Oscar','strength'), ('${ALPHA_B}','Chi','alpha_oscar','Alpha Oscar','wisdom'),
      ('${TANGO_LEAD}','Tobi','head_tango_oscar','Tango Oscar','swift'), ('${TANGO_A}','Tari','tango_oscar','Tango Oscar','swift'),
      ('${DEN_SUB}','Dami','noscar_den','November (Den)',NULL), ('${ECHO_LEAD}','Eka','head_echo_oscar','Echo Oscar',NULL), ('${DELTA}','Dele','delta_oscar',NULL,'wisdom');
    INSERT INTO users(id, full_name, role, oscar, is_active) VALUES ('${ALPHA_OFF}','Off','alpha_oscar','Alpha Oscar',false);
    INSERT INTO users(id, full_name, email, role, oscar, is_directory_hidden) VALUES ('${HIDDEN_LEAD}','Hidden','h@example.test','head_victor_oscar','Victor Oscar',true), ('${QA_LEAD}','Qa','lead@tcnp-qa.test','head_victor_oscar','Victor Oscar',false);
    UPDATE unit_memberships SET access_level = 'sub_lead' WHERE user_id = '${DEN_SUB}';
    INSERT INTO programs(id, name, status, is_test) VALUES ('${RETREAT}','Retreat','active',false), ('${PAST}','Past','completed',false), ('${TEST_RUN}','Test','active',true);
    INSERT INTO papas VALUES ('${TOLU}','Tolu','${RETREAT}',false,false), ('${SINGER}','Ada','${RETREAT}',false,true);
    INSERT INTO title_assignments(user_id, title_id, program_id, is_active) SELECT '${TANGO_LEAD}', t.id, '${RETREAT}', true FROM official_titles t WHERE code = 'TANGO_OSCAR_LEAD';
    INSERT INTO chat_room_removals VALUES ('${ALPHA_LEAD}','${RETREAT}',NULL);
    INSERT INTO chat_messages(team, content) VALUES ('wisdom','hello');
  `)
  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // repeatable
  return db
}

test('actual PostgreSQL: sub-leads in every Oscar, and leads everywhere', { skip: !PGlite }, async t => {
  const db = await world()
  t.after(() => db.close())
  const rows = async (sql, args) => (await db.query(sql, args)).rows
  const as = async (userId, sql, args) => {
    await db.exec(`SELECT set_config('test.user','${userId}',false); SET ROLE authenticated`)
    try { return await rows(sql, args) } finally { await db.exec(`RESET ROLE; SELECT set_config('test.user','',false)`) }
  }
  const setSub = (by, who, on, slug = 'alpha') => as(by, 'SELECT set_oscar_sub_lead($1,$2,$3) AS level', [slug, who, on]).then(r => r[0].level)
  const refused = (promise, pattern) => assert.rejects(promise, error => { assert.match(error.message, pattern); return true })
  const level = async (who, slug = 'alpha') => (await rows('SELECT m.access_level, m.managed_by_legacy FROM unit_memberships m JOIN units u ON u.id = m.unit_id WHERE m.user_id = $1 AND u.slug = $2', [who, slug]))[0]
  const titles = async (who, program = RETREAT) => (await rows('SELECT t.code FROM current_title_assignments a JOIN official_titles t ON t.id = a.title_id WHERE a.user_id = $1 AND a.program_id = $2 ORDER BY 1', [who, program])).map(row => row.code)
  const opens = (who, program, papa = null, team = null) => as(who, 'SELECT can_access_chat_room($1,$2,$3) AS ok', [program, papa, team]).then(r => r[0].ok)
  const team = async (who, slug = 'alpha') => Object.fromEntries((await as(who, 'SELECT * FROM oscar_team($1)', [slug])).map(row => [row.user_id, row]))
  const sent = async who => (await rows('SELECT title, metadata FROM notifications WHERE user_id = $1 ORDER BY id', [who]))
  const clearDecisions = () => db.exec(`DELETE FROM oscar_sub_lead_decisions WHERE true; UPDATE unit_memberships SET access_level = 'member' WHERE access_level = 'sub_lead' AND user_id <> '${DEN_SUB}'; DELETE FROM notifications WHERE true`)

  await t.test("today's leads are put on open programmes, quietly, keeping titles and removals", async () => {
    assert.deepEqual(await titles(ALPHA_LEAD), [AUTO[0]])
    assert.deepEqual(await titles(DEN_SUB), [AUTO[1]])
    assert.deepEqual(await titles(HOC), [AUTO[0]])
    assert.deepEqual(await titles(TANGO_LEAD), ['TANGO_OSCAR_LEAD'], 'the title they had is kept')
    for (const who of [ALPHA_A, COMMAND, DELTA, ECHO_LEAD, HIDDEN_LEAD, QA_LEAD]) assert.deepEqual(await titles(who), [], who)
    for (const program of [PAST, TEST_RUN]) assert.deepEqual(await titles(ALPHA_LEAD, program), [])
    assert.equal((await rows('SELECT 1 FROM notifications')).length, 0)
    assert.equal((await rows('SELECT 1 FROM chat_room_removals')).length, 1)
    assert.equal(await opens(ALPHA_LEAD, RETREAT), false, 'an administrator removed them before today')
    await db.exec('DELETE FROM chat_room_removals WHERE true')
  })

  await t.test('a Team Lead appoints and undoes in their own Oscar only', async () => {
    assert.equal(await setSub(ALPHA_LEAD, ALPHA_A, true), 'sub_lead')
    assert.deepEqual(await level(ALPHA_A), { access_level: 'sub_lead', managed_by_legacy: false })
    assert.deepEqual(await titles(ALPHA_A), [AUTO[1]])
    assert.equal(await setSub(ALPHA_LEAD, ALPHA_A, true), 'sub_lead', 'a second tap is harmless')
    const messages = await sent(ALPHA_A)
    assert.equal(messages.length, 1, 'one message, not one per programme')
    assert.deepEqual(messages[0].metadata, { kind: 'oscar_sub_lead', unit_slug: 'alpha' })
    await refused(setSub(ALPHA_LEAD, TANGO_A, true, 'tango'), /Only the Team Lead/)
    for (const who of [ALPHA_A, ALPHA_B, COMMAND, DELTA]) await refused(setSub(who, ALPHA_B, true), /Only the Team Lead/)
    await refused(setSub(ALPHA_LEAD, TANGO_A, true), /not an active member/)
    await refused(setSub(ALPHA_LEAD, ALPHA_OFF, true), /not an active member/)
    await refused(setSub(ADMIN, ALPHA_LEAD, false), /already the Team Lead/)
    await refused(setSub(ADMIN, ECHO_LEAD, true, 'echo'), /Oscar not found/)
    assert.equal(await setSub(ALPHA_LEAD, ALPHA_A, false), 'member')
    assert.deepEqual(await level(ALPHA_A), { access_level: 'member', managed_by_legacy: true }, 'follows their account again')
    assert.deepEqual(await titles(ALPHA_A), [], 'off open programmes')
    assert.equal((await rows('SELECT 1 FROM oscar_sub_lead_decisions')).length, 0)
  })

  await t.test('admins and the Head of Command do the same in every Oscar', async () => {
    for (const by of [ADMIN, HOC]) for (const [slug, who] of [['alpha', ALPHA_B], ['tango', TANGO_A], ['command', COMMAND]]) {
      assert.equal(await setSub(by, who, true, slug), 'sub_lead')
      assert.equal(await setSub(by, who, false, slug), 'member')
    }
    await clearDecisions()
  })

  await t.test('leadership has the final word, however the row is written', async () => {
    // Their appointment stands against the Team Lead.
    await setSub(HOC, ALPHA_A, true)
    await refused(setSub(ALPHA_LEAD, ALPHA_A, false), /Leadership has decided/)
    const write = (by, sql) => as(by, `UPDATE unit_memberships SET ${sql} WHERE user_id = '${ALPHA_A}' RETURNING id`)
    await refused(write(ALPHA_LEAD, `access_level = 'member'`), /Leadership has decided/)
    await refused(write(ALPHA_LEAD, `status = 'inactive'`), /Leadership has decided/)
    await refused(as(ALPHA_LEAD, `DELETE FROM unit_memberships WHERE user_id = '${ALPHA_A}'`), /Leadership has decided/)
    let seen = await team(ALPHA_LEAD)
    assert.deepEqual([seen[ALPHA_A].set_by_leadership, seen[ALPHA_A].can_change, seen[ALPHA_B].can_change, seen[ALPHA_LEAD].can_change], [true, false, true, false])
    assert.equal((await team(ADMIN))[ALPHA_A].can_change, true)
    assert.equal((await team(HOC))[ALPHA_A].can_change, true)
    assert.equal((await team(ALPHA_B))[ALPHA_A].can_change, false, 'a member sees the team and changes nothing')
    assert.deepEqual(await team(TANGO_A), {}, 'another Oscar does not')
    // Undoing it hands the choice back.
    await setSub(ADMIN, ALPHA_A, false)
    assert.equal(await setSub(ALPHA_LEAD, ALPHA_A, true), 'sub_lead')
    // Taking the Team Lead's choice away also stands.
    await setSub(ADMIN, ALPHA_A, false)
    await refused(setSub(ALPHA_LEAD, ALPHA_A, true), /Leadership has decided/)
    await refused(write(ALPHA_LEAD, `access_level = 'sub_lead'`), /Leadership has decided/)
    assert.equal((await level(ALPHA_A)).access_level, 'member')
    // An account edit is not a decision and is not held back.
    await db.exec(`UPDATE users SET oscar = 'Alpha' WHERE id = '${ALPHA_A}'`)
    assert.equal(await setSub(HOC, ALPHA_A, true), 'sub_lead')
    await db.exec(`UPDATE users SET role = 'head_alpha_oscar' WHERE id = '${ALPHA_A}'`)
    assert.equal((await level(ALPHA_A)).access_level, 'head', 'promoted to Team Lead')
    assert.deepEqual(await titles(ALPHA_A), [AUTO[0]])
    assert.equal((await rows('SELECT 1 FROM oscar_sub_lead_decisions')).length, 0)
    await db.exec(`UPDATE users SET role = 'alpha_oscar', oscar = 'Alpha Oscar' WHERE id = '${ALPHA_A}'`)
    assert.deepEqual([(await level(ALPHA_A)).access_level, await titles(ALPHA_A)], ['member', []])
    await clearDecisions()
  })

  await t.test('decisions cannot be read or changed directly', async () => {
    await refused(as(ALPHA_LEAD, 'SELECT * FROM oscar_sub_lead_decisions'), /permission denied/)
    await refused(as(ALPHA_LEAD, 'SELECT sync_oscar_lead_programmes(NULL,NULL)'), /permission denied/)
  })

  await t.test('a new or reopened programme gets every lead, and its HOP keeps that title', async () => {
    await setSub(ALPHA_LEAD, ALPHA_A, true)
    await db.exec(`INSERT INTO programs(id, name, status, hop_user_id) VALUES ('${CRUSADE}','Crusade','planning','${TANGO_LEAD}')`)
    assert.deepEqual(await titles(ALPHA_LEAD, CRUSADE), [AUTO[0]])
    assert.deepEqual(await titles(ALPHA_A, CRUSADE), [AUTO[1]])
    assert.deepEqual(await titles(TANGO_LEAD, CRUSADE), ['HEAD_OF_OPERATIONS'])
    assert.deepEqual(await titles(ALPHA_B, CRUSADE), [])
    // The HOP hands over: still a lead, so still on the programme.
    await db.exec(`UPDATE programs SET hop_user_id = '${ALPHA_B}' WHERE id = '${CRUSADE}'`)
    assert.deepEqual(await titles(TANGO_LEAD, CRUSADE), [AUTO[0]])
    await db.exec(`UPDATE programs SET status = 'active' WHERE id = '${PAST}'`)
    assert.deepEqual(await titles(ALPHA_A, PAST), [AUTO[1]])
    await db.exec(`UPDATE programs SET status = 'completed' WHERE id = '${PAST}'`)
    await setSub(ALPHA_LEAD, ALPHA_A, false)
    assert.deepEqual([await titles(ALPHA_A, PAST), await titles(ALPHA_A, CRUSADE)], [[AUTO[1]], []], 'finished programmes keep their record')
  })

  await t.test('an entry an administrator takes off stays off, and a switched-off account leaves', async () => {
    await db.exec(`UPDATE title_assignments SET is_active = false WHERE user_id = '${ALPHA_LEAD}' AND program_id = '${CRUSADE}'`)
    await db.exec(`UPDATE programs SET status = 'active' WHERE id = '${CRUSADE}'`)
    assert.deepEqual(await titles(ALPHA_LEAD, CRUSADE), [])
    await db.exec(`UPDATE users SET is_active = false WHERE id = '${DEN_SUB}'`)
    assert.deepEqual(await titles(DEN_SUB), [])
    await db.exec(`UPDATE users SET is_active = true WHERE id = '${DEN_SUB}'`)
    assert.deepEqual(await titles(DEN_SUB), [AUTO[1]])
    await db.exec(`UPDATE title_assignments SET is_active = true WHERE user_id = '${ALPHA_LEAD}'`)
  })

  await t.test('leads are in every chat room; nobody else gains one', async () => {
    const rooms = [[RETREAT], [RETREAT, TOLU], [RETREAT, null, 'music_ministers'], [null, null, 'strength'], [null, null, 'wisdom'], [null, null, 'oscar:tango'], [null, null, 'oscar:victor']]
    for (const who of [ALPHA_LEAD, DEN_SUB, HOC, ADMIN]) for (const room of rooms) assert.equal(await opens(who, ...room), true, `${who} ${room}`)
    const plain = []
    for (const room of rooms) plain.push(await opens(ALPHA_B, ...room))
    assert.deepEqual(plain, [false, false, false, false, true, false, false], 'only their own team')
    assert.equal(await opens(ECHO_LEAD, RETREAT), false)
    assert.equal(await opens(ALPHA_LEAD, null, null, 'oscar:echo'), false, 'Echo has no room')
    // Reading and posting in a team that is not theirs.
    assert.equal((await as(ALPHA_LEAD, `SELECT 1 FROM chat_messages WHERE team = 'wisdom'`)).length, 1)
    assert.equal((await as(ALPHA_A, `SELECT 1 FROM chat_messages WHERE team = 'wisdom'`)).length, 0)
    await as(ALPHA_LEAD, `INSERT INTO chat_messages(sender_id, team, content) VALUES ('${ALPHA_LEAD}','wisdom','hi')`)
    await refused(as(ALPHA_A, `INSERT INTO chat_messages(sender_id, team, content) VALUES ('${ALPHA_A}','wisdom','hi')`), /row-level security/)
    await refused(as(ALPHA_LEAD, `INSERT INTO chat_messages(sender_id, team, content) VALUES ('${ALPHA_A}','wisdom','hi')`), /row-level security/)
  })

  await t.test('an administrator can still take a lead out of a programme, Papa or music room', async () => {
    await db.exec(`INSERT INTO chat_room_removals VALUES ('${ALPHA_LEAD}','${RETREAT}',NULL), ('${ALPHA_LEAD}','${RETREAT}','${TOLU}'); INSERT INTO chat_music_room_members VALUES ('${RETREAT}','${ALPHA_LEAD}',false)`)
    for (const room of [[RETREAT], [RETREAT, TOLU], [RETREAT, null, 'music_ministers']]) assert.equal(await opens(ALPHA_LEAD, ...room), false, room.join())
  })

  await t.test("a completed programme's chats close to everyone, and open again with it", async () => {
    await db.exec(read('20261229180000_completed_programme_chats_hidden'))
    await db.exec(read('20261229180000_completed_programme_chats_hidden')) // repeatable
    const state = status => db.query('UPDATE programs SET status = $1 WHERE id = $2', [status, RETREAT])
    const rooms = [[RETREAT], [RETREAT, TOLU], [RETREAT, null, 'music_ministers']]
    for (const [status, open] of [['active', true], ['completed', false], [' Completed ', false], ['archived', false], ['planning', true]]) {
      await state(status)
      for (const room of rooms) for (const who of [ADMIN, TANGO_LEAD]) assert.equal(await opens(who, ...room), open, `${status} ${room}`)
      assert.equal(await opens(TANGO_A, null, null, 'swift'), true, 'team rooms belong to no programme')
    }
  })

  await t.test('a Sub-Team Lead is removed by the Team Lead, an open programme\'s HOP, or leadership', async () => {
    const REMOVAL = read('20270102120000_sub_lead_removal')
    for (const statement of REMOVAL.replace(/--.*$/gm, '').match(/\b(?:DELETE FROM public\.|UPDATE public\.)[^;]*;/g) ?? []) assert.match(statement, /WHERE/, statement)
    await db.exec(REMOVAL)
    await db.exec(REMOVAL) // repeatable
    await clearDecisions()
    await db.exec(`UPDATE programs SET status = 'active', hop_user_id = '${ALPHA_B}' WHERE id = '${CRUSADE}'`)
    const HOP = ALPHA_B
    const decisions = async () => (await rows('SELECT 1 FROM oscar_sub_lead_decisions')).length
    const listed = async who => (await as(who, 'SELECT user_id, unit_slug, set_by_leadership FROM oscar_sub_leads()')).map(row => `${row.unit_slug}:${row.user_id}${row.set_by_leadership ? ':leadership' : ''}`).sort()

    // The Team Lead undoes leadership's appointment, and the choice is theirs again.
    await setSub(HOC, ALPHA_A, true)
    assert.deepEqual([(await team(ALPHA_LEAD))[ALPHA_A].set_by_leadership, (await team(ALPHA_LEAD))[ALPHA_A].can_change], [true, true])
    assert.equal(await setSub(ALPHA_LEAD, ALPHA_A, false), 'member')
    assert.deepEqual([await level(ALPHA_A), await titles(ALPHA_A), await decisions()], [{ access_level: 'member', managed_by_legacy: true }, [], 0])
    assert.equal(await setSub(ALPHA_LEAD, ALPHA_A, true), 'sub_lead')
    // Leadership's removal still stands.
    await setSub(ADMIN, ALPHA_A, false)
    await refused(setSub(ALPHA_LEAD, ALPHA_A, true), /Leadership has decided/)
    assert.equal((await team(ALPHA_LEAD))[ALPHA_A].can_change, false)
    // A direct write is held as before.
    await setSub(ADMIN, ALPHA_A, true)
    await refused(as(ALPHA_LEAD, `UPDATE unit_memberships SET access_level = 'member' WHERE user_id = '${ALPHA_A}' RETURNING id`), /Leadership has decided/)
    await clearDecisions()

    // Not another Oscar's Team Lead, and not an ordinary officer.
    await setSub(TANGO_LEAD, TANGO_A, true, 'tango')
    await setSub(ALPHA_LEAD, ALPHA_A, true)
    for (const who of [ALPHA_LEAD, ALPHA_A, TANGO_A, COMMAND, DELTA]) await refused(setSub(who, TANGO_A, false, 'tango'), /Only the Team Lead, a programme's HOP/)
    assert.deepEqual(await listed(TANGO_A), [])
    assert.deepEqual(await listed(ALPHA_LEAD), [`alpha:${ALPHA_A}`], 'a Team Lead: their own Oscar')
    assert.deepEqual(await listed(TANGO_LEAD), [`tango:${TANGO_A}`])

    // The HOP of an open programme removes in any Oscar, and appoints nobody.
    const everyone = [`alpha:${ALPHA_A}`, `november_den:${DEN_SUB}`, `tango:${TANGO_A}`]
    assert.deepEqual(await listed(HOP), everyone)
    assert.deepEqual(await listed(ADMIN), everyone)
    assert.deepEqual(await listed(HOC), everyone)
    await refused(setSub(HOP, TANGO_A, true, 'tango'), /Only the Team Lead, an administrator/)
    await refused(setSub(HOP, ALPHA_LEAD, false), /already the Team Lead/)
    let seen = await team(HOP)
    assert.deepEqual([seen[ALPHA_A].can_change, seen[HOP].can_change, seen[ALPHA_LEAD].can_change], [true, false, false], 'sub-leads only')
    assert.equal(await setSub(HOP, TANGO_A, false, 'tango'), 'member')
    assert.deepEqual([await titles(TANGO_A, CRUSADE), await decisions()], [[], 0], 'not a decision: the Team Lead may appoint again')
    assert.equal(await setSub(TANGO_LEAD, TANGO_A, true, 'tango'), 'sub_lead')
    await setSub(TANGO_LEAD, TANGO_A, false, 'tango')
    // Also one leadership appointed.
    await setSub(ADMIN, TANGO_A, true, 'tango')
    assert.deepEqual(await listed(HOP), [everyone[0], everyone[1], `${everyone[2]}:leadership`])
    assert.equal(await setSub(HOP, TANGO_A, false, 'tango'), 'member')
    assert.equal(await decisions(), 0)
    assert.equal((await sent(TANGO_A)).filter(row => !/Sub-Team Lead/.test(row.title)).length, 0, 'no alert for a removal')

    // The right ends with the programme.
    await db.exec(`UPDATE programs SET status = 'completed' WHERE id = '${CRUSADE}'`)
    await refused(setSub(HOP, ALPHA_A, false), /Only the Team Lead, a programme's HOP/)
    assert.deepEqual(await listed(HOP), [])
    assert.equal((await team(HOP))[ALPHA_A].can_change, false)
    assert.equal((await level(ALPHA_A)).access_level, 'sub_lead')
  })
})
