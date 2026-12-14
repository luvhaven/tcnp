// Meeting attendance: the database rules, proved in a local PGlite world.
// The browser-side helpers are covered by meeting-attendance.test.cjs.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

let PGlite
try {
  ;({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite')))
} catch {}

const uuid = n => '40000000-0000-4000-8000-' + String(n).padStart(12, '0')
const captain = uuid(1)       // rank 80
const command = uuid(2)       // rank 60
const strengthHead = uuid(3)  // head of Team Strength
const strengthA = uuid(4)     // Team Strength, member of Alpha
const strengthB = uuid(5)     // Team Strength
const wisdomHead = uuid(6)    // head of Team Wisdom, member of Tango
const alphaHead = uuid(7)     // head of Alpha, Team Swift
const swiftA = uuid(8)        // Team Swift, member of Alpha
const inactive = uuid(9)      // Team Strength, deactivated
const pending = uuid(10)      // Team Strength, not yet approved
const ACTIVE = [captain, command, strengthHead, strengthA, strengthB, wisdomHead, alphaHead, swiftA]
const MIGRATION = 'supabase/migrations/20261214120000_meeting_attendance.sql'

test('meeting attendance: organisers, expected lists, check-in and the register', { skip: !PGlite && 'PostgreSQL runtime unavailable' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())

  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user_id', true), '')::uuid $$;
    CREATE TABLE public.users (
      id uuid PRIMARY KEY, full_name text, role text, oscar text, photo_url text, team text, is_team_head boolean NOT NULL DEFAULT false,
      is_active boolean DEFAULT true, activation_status text DEFAULT 'active', has_admin_access boolean DEFAULT false
    );
    CREATE TABLE public.units (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE, name text, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.unit_memberships (
      unit_id uuid REFERENCES public.units(id), user_id uuid REFERENCES public.users(id),
      access_level text NOT NULL DEFAULT 'member', status text NOT NULL DEFAULT 'active', UNIQUE (unit_id, user_id)
    );
    INSERT INTO public.units (slug, name, is_active) VALUES ('alpha', 'Alpha Oscar', true), ('tango', 'Tango Oscar', true), ('echo', 'Echo Oscar', false);
    INSERT INTO public.users (id, full_name, role, team, is_team_head, oscar, is_active, activation_status) VALUES
      ('${captain}', 'Cap Tain', 'captain', 'executive', false, 'Executive', true, 'active'),
      ('${command}', 'Com Mand', 'command', NULL, false, 'Command', true, 'active'),
      ('${strengthHead}', 'Strength Head', 'delta_oscar', 'strength', true, NULL, true, 'active'),
      ('${strengthA}', 'Ada Strength', 'alpha_oscar', 'strength', false, 'Alpha Oscar', true, 'active'),
      ('${strengthB}', 'Bola Strength', 'delta_oscar', 'strength', false, NULL, true, 'active'),
      ('${wisdomHead}', 'Wisdom Head', 'tango_oscar', 'wisdom', true, 'Tango Oscar', true, 'active'),
      ('${alphaHead}', 'Alpha Head', 'head_alpha_oscar', 'swift', false, 'Alpha Oscar', true, 'active'),
      ('${swiftA}', 'Sade Swift', 'alpha_oscar', 'swift', false, 'Alpha Oscar', true, 'active'),
      ('${inactive}', 'Gone Officer', 'delta_oscar', 'strength', false, NULL, false, 'active'),
      ('${pending}', 'Pending Officer', 'delta_oscar', 'strength', false, NULL, true, 'pending');
    INSERT INTO public.unit_memberships (unit_id, user_id, access_level, status)
    SELECT u.id, m.user_id::uuid, m.level, m.status FROM (VALUES
      ('alpha', '${alphaHead}', 'head', 'active'), ('alpha', '${strengthA}', 'member', 'active'), ('alpha', '${swiftA}', 'member', 'active'),
      ('alpha', '${strengthB}', 'member', 'inactive'), ('alpha', '${inactive}', 'member', 'active'),
      ('tango', '${wisdomHead}', 'member', 'active')
    ) AS m(slug, user_id, level, status) JOIN public.units u ON u.slug = m.slug;

    -- As on live (20261109120000 / 20261121140000).
    CREATE FUNCTION public.current_user_platform_rank() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT CASE
        WHEN u.role = 'super_admin' THEN 100
        WHEN u.has_admin_access OR u.role IN ('admin', 'dev_admin', 'captain', 'vice_captain') THEN 80
        WHEN u.role IN ('head_of_command', 'head_of_operations', 'command', 'hod', 'hop') THEN 60
        ELSE 0 END
      FROM public.users u WHERE u.id = auth.uid() AND coalesce(u.is_active, false) = true AND u.activation_status = 'active' LIMIT 1 $$;
    CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT coalesce(public.current_user_platform_rank(), 0) >= 80 $$;
    CREATE FUNCTION public.is_unit_head(unit_slug text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT public.is_platform_admin() OR EXISTS (
        SELECT 1 FROM public.unit_memberships membership
        JOIN public.units unit_record ON unit_record.id = membership.unit_id
        JOIN public.users user_record ON user_record.id = membership.user_id
        WHERE membership.user_id = auth.uid() AND membership.status = 'active' AND membership.access_level = 'head'
          AND unit_record.slug = unit_slug AND unit_record.is_active = true
          AND coalesce(user_record.is_active, true) = true AND coalesce(user_record.activation_status, 'active') = 'active') $$;
    GRANT EXECUTE ON FUNCTION public.current_user_platform_rank(), public.is_platform_admin(), public.is_unit_head(text) TO authenticated;
    -- Supabase grants new tables and functions in public to the API roles by default.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
  `)

  const migration = fs.readFileSync(MIGRATION, 'utf8')
  await db.exec(migration)
  // Applying it twice must be harmless.
  await db.exec(migration)

  const as = userId => db.exec(`RESET ROLE; SELECT set_config('test.user_id', '${userId}', false); SET ROLE authenticated;`)
  const asAnon = () => db.exec(`RESET ROLE; SELECT set_config('test.user_id', '', false); SET ROLE anon;`)
  const root = () => db.exec(`RESET ROLE; SELECT set_config('test.user_id', '', false);`)
  const rows = async (sql, params) => (await db.query(sql, params)).rows
  const call = async (sql, params) => (await rows(`SELECT ${sql} AS r`, params))[0].r
  const denied = promise => assert.rejects(promise, error => error.code === '42501')
  const invalid = (promise, message) => assert.rejects(promise, error => error.code === '22023' && (!message || message.test(error.message)))

  const hours = n => new Date(Date.now() + n * 3_600_000).toISOString()
  const create = async (title, kind, value, mode, extra = {}) => (await call(
    'public.create_meeting($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
    [title, kind, value, mode, extra.starts ?? hours(24), extra.ends ?? hours(25),
      mode === 'in_person' ? null : extra.platform ?? 'zoom', mode === 'in_person' ? null : extra.url ?? 'https://us02web.zoom.us/j/81234567890?pwd=AbC.1',
      mode === 'online' ? null : 'Main Hall', extra.notes ?? null],
  ))
  /** Move a meeting in time, as the clock would. */
  const moveTo = async (id, startMinutesFromNow, lengthMinutes = 60) => {
    await root()
    await db.query(`UPDATE public.meetings SET starts_at = now() + ($2 || ' minutes')::interval,
      ends_at = now() + ($2 || ' minutes')::interval + ($3 || ' minutes')::interval WHERE id = $1`, [id, String(startMinutesFromNow), String(lengthMinutes)])
  }
  const codeOf = async id => { await root(); return (await rows('SELECT check_in_code FROM public.meetings WHERE id = $1', [id]))[0].check_in_code }
  const wrongCodeFor = code => (code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA')
  const attendance = async (id, user) => { await root(); return (await rows('SELECT status, channel, method, marked_by FROM public.meeting_attendance WHERE meeting_id = $1 AND user_id = $2', [id, user]))[0] ?? null }
  const listed = async user => { await as(user); return call('public.my_meetings()') }
  const titles = async user => (await listed(user)).meetings.map(m => m.title)
  const names = register => register.officers.map(o => o.full_name)

  await t.test('the tables are closed to the API and the helpers cannot be called directly', async () => {
    for (const user of [strengthA, captain]) {
      await as(user)
      for (const table of ['meetings', 'meeting_attendance', 'meeting_code_attempts']) {
        await assert.rejects(db.query(`SELECT * FROM public.${table}`), /permission denied/)
      }
      await assert.rejects(db.query(`SELECT public.meeting_expected_users('general', NULL)`), /permission denied/)
      await assert.rejects(db.query(`SELECT public.meeting_can_organise('general', NULL)`), /permission denied/)
      await assert.rejects(db.query(`SELECT public.meeting_new_code()`), /permission denied/)
    }
    await root()
    const { relrowsecurity } = (await rows(`SELECT bool_and(relrowsecurity) AS relrowsecurity FROM pg_class WHERE relname IN ('meetings', 'meeting_attendance', 'meeting_code_attempts')`))[0]
    assert.equal(relrowsecurity, true)
  })

  await t.test('anon cannot execute anything', async () => {
    await root()
    const functions = (await rows(`SELECT p.oid::regprocedure::text AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND (p.proname LIKE '%meeting%')`)).map(r => r.signature)
    assert.equal(functions.length, 20)
    for (const signature of functions) {
      const { anon, everyone } = (await rows(`SELECT has_function_privilege('anon', $1, 'EXECUTE') AS anon, has_function_privilege('public', $1, 'EXECUTE') AS everyone`, [signature]))[0]
      assert.equal(anon, false, signature)
      assert.equal(everyone, false, signature)
    }
    await asAnon()
    await assert.rejects(db.query('SELECT public.my_meetings()'), /permission denied/)
    await assert.rejects(db.query('SELECT public.my_meeting_attendance_summary()'), /permission denied/)
    await assert.rejects(db.query(`SELECT public.check_in_to_meeting('${uuid(99)}', 'AAAAAA')`), /permission denied/)
    await assert.rejects(db.query(`SELECT public.meeting_register('${uuid(99)}')`), /permission denied/)
  })

  await t.test('officers who are not active are refused', async () => {
    for (const user of [inactive, pending]) {
      await as(user)
      await denied(db.query('SELECT public.my_meetings()'))
      await denied(db.query('SELECT public.my_meeting_attendance_summary()'))
      await denied(create('Nope', 'team', 'strength', 'in_person'))
    }
  })

  let general, strength, wisdom, alpha
  await t.test('who can organise each kind of meeting, and who cannot', async () => {
    // General: rank 60 and above only.
    for (const user of [strengthHead, alphaHead, strengthA]) { await as(user); await denied(create('General', 'general', null, 'hybrid')) }
    await as(command)
    general = await create('General Meeting', 'general', null, 'hybrid')
    assert.match(general.meeting.check_in_code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/)
    assert.equal(general.meeting.audience_value, null)

    // Team: that team's head, or rank 60 and above.
    for (const user of [wisdomHead, strengthA, alphaHead]) { await as(user); await denied(create('Strength', 'team', 'strength', 'in_person')) }
    await as(strengthHead)
    strength = await create('Strength Meeting', 'team', 'strength', 'in_person')
    assert.equal(strength.meeting.platform, null)
    assert.equal(strength.meeting.join_url, null)
    await as(captain)
    wisdom = await create('Wisdom Meeting', 'team', 'wisdom', 'online', { platform: 'google_meet', url: 'https://meet.google.com/usm-igdo-cct' })
    assert.equal(wisdom.meeting.venue, null)

    // Oscar: that unit's head, or rank 60 and above.
    for (const user of [strengthHead, swiftA, wisdomHead]) { await as(user); await denied(create('Alpha', 'oscar', 'alpha', 'in_person')) }
    await as(alphaHead)
    alpha = await create('Alpha Meeting', 'oscar', 'alpha', 'in_person')
    assert.equal(alpha.meeting.audience_label, 'Alpha Oscar')
    await denied(create('Tango', 'oscar', 'tango', 'in_person'))

    // What each officer is offered in the New meeting dialog.
    assert.deepEqual((await listed(command)).organise, { general: true, teams: ['strength', 'wisdom', 'swift'], units: [{ slug: 'alpha', name: 'Alpha Oscar' }, { slug: 'tango', name: 'Tango Oscar' }] })
    assert.deepEqual((await listed(strengthHead)).organise, { general: false, teams: ['strength'], units: [] })
    assert.deepEqual((await listed(alphaHead)).organise, { general: false, teams: [], units: [{ slug: 'alpha', name: 'Alpha Oscar' }] })
    assert.deepEqual((await listed(strengthA)).organise, { general: false, teams: [], units: [] })
  })

  await t.test('what an organiser types is checked', async () => {
    await as(command)
    await invalid(create('', 'general', null, 'in_person'), /title/)
    await invalid(create('x'.repeat(121), 'general', null, 'in_person'), /120/)
    await invalid(create('Bad kind', 'everyone', null, 'in_person'), /who the meeting is for/)
    await invalid(create('Bad team', 'team', 'executive', 'in_person'), /team/)
    await invalid(create('Bad unit', 'oscar', 'nope', 'in_person'), /unit/)
    await invalid(create('Closed unit', 'oscar', 'echo', 'in_person'), /unit/)
    await invalid(create('Bad mode', 'general', null, 'phone'), /in person, online or both/)
    await invalid(create('Backwards', 'general', null, 'in_person', { starts: hours(5), ends: hours(4) }), /end after it starts/)
    await invalid(create('Too long', 'general', null, 'in_person', { starts: hours(1), ends: hours(30) }), /24 hours/)
    await invalid(create('Bad link', 'general', null, 'online', { url: 'javascript:alert(1)' }), /https/)
    await invalid(create('Bad link', 'general', null, 'online', { url: 'https://zoom.us/j/1 and more' }), /https/)
    await invalid(create('No platform', 'general', null, 'online', { platform: 'skype' }), /Zoom, Google Meet/)
    await invalid(db.query(`SELECT public.create_meeting('No venue', 'general', NULL, 'in_person', now() + interval '1 day', now() + interval '25 hours')`), /where the meeting is held/)
    // A link is optional until the organiser has one.
    const noLink = await call(`public.create_meeting('Link later', 'team', 'swift', 'online', now() + interval '1 day', now() + interval '25 hours', 'zoom')`)
    assert.equal(noLink.meeting.join_url, null)
    await call('public.cancel_meeting($1)', [noLink.meeting.id])
  })

  await t.test('each officer sees the meetings they are expected at; organisers see what they organise', async () => {
    assert.deepEqual(await titles(strengthA), ['General Meeting', 'Strength Meeting', 'Alpha Meeting'])
    assert.deepEqual(await titles(strengthB), ['General Meeting', 'Strength Meeting'])
    assert.deepEqual(await titles(swiftA), ['General Meeting', 'Alpha Meeting', 'Link later'])
    assert.deepEqual(await titles(wisdomHead), ['General Meeting', 'Wisdom Meeting'])
    assert.deepEqual(await titles(alphaHead), ['General Meeting', 'Alpha Meeting', 'Link later'])
    assert.deepEqual(await titles(command), ['General Meeting', 'Strength Meeting', 'Wisdom Meeting', 'Alpha Meeting', 'Link later'])

    // The list never carries the code, and only organisers get counts.
    const officerView = await listed(strengthA)
    assert.doesNotMatch(JSON.stringify(officerView), /check_in_code/)
    assert.equal(JSON.stringify(officerView).includes(general.meeting.check_in_code), false)
    for (const meeting of officerView.meetings) {
      assert.equal(meeting.can_organise, false)
      assert.equal(meeting.expected, true)
      assert.equal(meeting.counts, null)
      assert.equal(meeting.my_attendance, null)
    }
    const headView = await listed(strengthHead)
    assert.doesNotMatch(JSON.stringify(headView), /check_in_code/)
    const own = headView.meetings.find(m => m.title === 'Strength Meeting')
    assert.equal(own.can_organise, true)
    assert.deepEqual(own.counts, { expected: 3, present: 0, late: 0, joined: 0, excused: 0, absent: 3 })
    assert.equal(headView.meetings.find(m => m.title === 'General Meeting').counts, null)
    // Rank 60 organises a team meeting without being on the team.
    const commandView = await listed(command)
    const team = commandView.meetings.find(m => m.title === 'Strength Meeting')
    assert.equal(team.can_organise, true)
    assert.equal(team.expected, false)
  })

  await t.test('expected lists: active officers only, by audience', async () => {
    await as(command)
    assert.deepEqual(names(await call('public.meeting_register($1)', [general.meeting.id])).sort(),
      ['Ada Strength', 'Alpha Head', 'Bola Strength', 'Cap Tain', 'Com Mand', 'Sade Swift', 'Strength Head', 'Wisdom Head'])
    assert.deepEqual(names(await call('public.meeting_register($1)', [strength.meeting.id])), ['Ada Strength', 'Bola Strength', 'Strength Head'])
    assert.deepEqual(names(await call('public.meeting_register($1)', [wisdom.meeting.id])), ['Wisdom Head'])
    // An inactive membership and a deactivated officer are not expected.
    const alphaRegister = await call('public.meeting_register($1)', [alpha.meeting.id])
    assert.deepEqual(names(alphaRegister), ['Ada Strength', 'Alpha Head', 'Sade Swift'])
    assert.deepEqual(alphaRegister.officers[0], { user_id: strengthA, full_name: 'Ada Strength', team: 'strength', oscar: 'Alpha Oscar', photo_url: null, expected: true, attendance: null })
    assert.deepEqual(alphaRegister.counts, { expected: 3, present: 0, late: 0, joined: 0, excused: 0, absent: 3 })
  })

  await t.test('an officer cannot read a register, the code, or change a meeting', async () => {
    for (const [user, meeting] of [[strengthA, strength], [strengthA, general], [wisdomHead, strength], [strengthHead, alpha], [alphaHead, strength], [strengthHead, general]]) {
      await as(user)
      const id = meeting.meeting.id
      await denied(db.query('SELECT public.meeting_register($1)', [id]))
      await denied(db.query(`SELECT public.mark_meeting_attendance($1, $2, 'present')`, [id, user]))
      await denied(db.query('SELECT public.confirm_meeting_joined($1)', [id]))
      await denied(db.query('SELECT public.close_meeting($1)', [id]))
      await denied(db.query('SELECT public.cancel_meeting($1)', [id]))
      await denied(db.query(`SELECT public.update_meeting($1, 'Mine now', 'in_person', now(), now() + interval '1 hour', NULL, NULL, 'Hall')`, [id]))
    }
    // A meeting that does not exist gives the same answer.
    await as(strengthA)
    await denied(db.query('SELECT public.meeting_register($1)', [uuid(99)]))
  })

  await t.test('code check-in: only inside the window, and only for officers on the list', async () => {
    const id = strength.meeting.id
    const code = await codeOf(id)

    // Tomorrow's meeting: too early.
    await as(strengthA)
    await invalid(db.query('SELECT public.check_in_to_meeting($1, $2)', [id, code]), /opens 30 minutes before/)
    await moveTo(id, 31)
    await as(strengthA)
    await invalid(db.query('SELECT public.check_in_to_meeting($1, $2)', [id, code]), /opens 30 minutes before/)

    // Not on the list: refused whatever the code.
    await moveTo(id, 20)
    for (const user of [wisdomHead, swiftA]) { await as(user); await denied(db.query('SELECT public.check_in_to_meeting($1, $2)', [id, code])) }

    // 20 minutes before the start: on time. Lower case and spaces are forgiven.
    await as(strengthA)
    assert.deepEqual(await call('public.check_in_to_meeting($1, $2)', [id, ` ${code.slice(0, 3).toLowerCase()} ${code.slice(3).toLowerCase()} `]),
      { ok: true, already: false, status: 'present', channel: 'in_person' })
    assert.deepEqual(await attendance(id, strengthA), { status: 'present', channel: 'in_person', method: 'code', marked_by: null })
    // A second tap changes nothing.
    await as(strengthA)
    assert.deepEqual(await call('public.check_in_to_meeting($1, $2)', [id, 'whatever']), { ok: true, already: true, status: 'present', channel: 'in_person' })

    // More than 60 minutes after the end: too late.
    await moveTo(id, -125)
    await as(strengthB)
    await invalid(db.query('SELECT public.check_in_to_meeting($1, $2)', [id, code]), /Check-in has ended/)
    // 55 minutes after the end is still inside the window, and late.
    await moveTo(id, -115)
    await as(strengthB)
    assert.deepEqual(await call('public.check_in_to_meeting($1, $2)', [id, code]), { ok: true, already: false, status: 'late', channel: 'in_person' })

    const mine = (await listed(strengthB)).meetings.find(m => m.id === id).my_attendance
    assert.equal(mine.status, 'late')
    assert.equal(mine.method, 'code')
  })

  await t.test('the late rule: more than 15 minutes after the start', async () => {
    const id = alpha.meeting.id
    const code = await codeOf(id)
    await moveTo(id, -14)
    await as(swiftA)
    assert.equal((await call('public.check_in_to_meeting($1, $2)', [id, code])).status, 'present')
    await moveTo(id, -16)
    await as(strengthA)
    assert.equal((await call('public.check_in_to_meeting($1, $2)', [id, code])).status, 'late')
    // The organiser checks in with the code like anyone else.
    await as(alphaHead)
    assert.equal((await call('public.check_in_to_meeting($1, $2)', [id, code])).status, 'late')
    assert.deepEqual((await call('public.meeting_register($1)', [id])).counts, { expected: 3, present: 1, late: 2, joined: 0, excused: 0, absent: 0 })
  })

  await t.test('a wrong code is counted, and five of them lock that officer out', async () => {
    const id = general.meeting.id
    const code = await codeOf(id)
    const wrong = wrongCodeFor(code)
    await moveTo(id, -5)
    await as(strengthB)
    for (const left of [4, 3, 2, 1, 0]) {
      assert.deepEqual(await call(`public.check_in_to_meeting($1, $2, 'in_person')`, [id, wrong]), { ok: false, reason: 'wrong_code', attempts_left: left })
    }
    // Locked: even the right code is refused now.
    await denied(db.query(`SELECT public.check_in_to_meeting($1, $2, 'in_person')`, [id, code]))
    await assert.rejects(db.query(`SELECT public.check_in_to_meeting($1, $2, 'in_person')`, [id, code]), /Too many wrong codes/)
    assert.equal(await attendance(id, strengthB), null)
    // Another officer is not affected.
    await as(strengthA)
    assert.equal((await call(`public.check_in_to_meeting($1, $2, 'in_person')`, [id, wrong])).attempts_left, 4)
    assert.equal((await call(`public.check_in_to_meeting($1, $2, 'in_person')`, [id, code])).ok, true)
    // An organiser marks the locked officer.
    await as(command)
    await call(`public.mark_meeting_attendance($1, $2, 'present', 'in_person')`, [id, strengthB])
    assert.deepEqual(await attendance(id, strengthB), { status: 'present', channel: 'in_person', method: 'marked', marked_by: command })
  })

  await t.test('hybrid: the officer says hall or online; other modes take it from the meeting', async () => {
    const id = general.meeting.id
    const code = await codeOf(id)
    await as(swiftA)
    await invalid(db.query('SELECT public.check_in_to_meeting($1, $2)', [id, code]), /in the hall or online/)
    await invalid(db.query(`SELECT public.check_in_to_meeting($1, $2, 'zoom')`, [id, code]), /in the hall or online/)
    assert.deepEqual(await call(`public.check_in_to_meeting($1, $2, 'online')`, [id, code]), { ok: true, already: false, status: 'present', channel: 'online' })
    assert.equal((await attendance(id, strengthA)).channel, 'in_person')

    // An online meeting records online whatever is sent.
    const online = wisdom.meeting.id
    await moveTo(online, -5)
    await as(wisdomHead)
    assert.equal((await call(`public.check_in_to_meeting($1, $2, 'in_person')`, [online, await codeOf(online).then(async c => { await as(wisdomHead); return c })])).channel, 'online')
  })

  await t.test('the Join tap records "joined" and never lowers present or late', async () => {
    const id = general.meeting.id
    const code = await codeOf(id)
    // In person only: there is nothing to join.
    await as(strengthA)
    await invalid(db.query('SELECT public.record_meeting_join($1)', [strength.meeting.id]), /in person only/)
    await as(swiftA)
    await denied(db.query('SELECT public.record_meeting_join($1)', [wisdom.meeting.id]))

    // No row yet: joined.
    await as(alphaHead)
    assert.deepEqual(await call('public.record_meeting_join($1)', [id]), { recorded: true, status: 'joined', join_url: 'https://us02web.zoom.us/j/81234567890?pwd=AbC.1' })
    assert.deepEqual(await attendance(id, alphaHead), { status: 'joined', channel: 'online', method: 'join_link', marked_by: null })
    await as(alphaHead)
    assert.deepEqual(await call('public.record_meeting_join($1)', [id]), { recorded: false, status: 'joined', join_url: 'https://us02web.zoom.us/j/81234567890?pwd=AbC.1' })

    // Already present (in the hall) or marked: the tap changes nothing.
    await as(strengthA)
    assert.equal((await call('public.record_meeting_join($1)', [id])).recorded, false)
    assert.deepEqual(await attendance(id, strengthA), { status: 'present', channel: 'in_person', method: 'code', marked_by: null })
    await as(strengthB)
    assert.equal((await call('public.record_meeting_join($1)', [id])).status, 'present')
    assert.equal((await attendance(id, strengthB)).method, 'marked')

    // A late arrival stays late.
    await moveTo(id, -20)
    await as(wisdomHead)
    assert.equal((await call(`public.check_in_to_meeting($1, $2, 'online')`, [id, code])).status, 'late')
    assert.equal((await call('public.record_meeting_join($1)', [id])).status, 'late')

    // Joined, then the code: confirmed, and the time of the Join tap is kept.
    await as(captain)
    await call('public.record_meeting_join($1)', [id])
    assert.deepEqual(await call(`public.check_in_to_meeting($1, $2, 'online')`, [id, code]), { ok: true, already: false, status: 'late', channel: 'online' })
    assert.equal((await attendance(id, captain)).method, 'code')

    // Before the window opens the link still works, and nothing is recorded.
    const later = await (async () => { await as(command); return create('Later', 'team', 'swift', 'online') })()
    await as(swiftA)
    assert.deepEqual(await call('public.record_meeting_join($1)', [later.meeting.id]), { recorded: false, status: null, join_url: 'https://us02web.zoom.us/j/81234567890?pwd=AbC.1' })
    await as(command)
    await call('public.cancel_meeting($1)', [later.meeting.id])
  })

  await t.test('organiser marking: present, late, excused, remove, and the channel', async () => {
    const id = general.meeting.id
    await as(command)
    await invalid(db.query(`SELECT public.mark_meeting_attendance($1, $2, 'absent')`, [id, strengthHead]), /present, late, excused or remove/)
    await invalid(db.query(`SELECT public.mark_meeting_attendance($1, $2, 'present')`, [id, strengthHead]), /in the hall or online/)
    await invalid(db.query(`SELECT public.mark_meeting_attendance($1, $2, 'present', 'in_person')`, [id, inactive]), /not active/)

    let register = await call(`public.mark_meeting_attendance($1, $2, 'excused', NULL, 'Travelling')`, [id, strengthHead])
    const excused = register.officers.find(o => o.user_id === strengthHead).attendance
    assert.deepEqual({ ...excused, checked_in_at: null }, { status: 'excused', channel: null, method: 'marked', checked_in_at: null, note: 'Travelling' })

    // An excused officer who joins after all becomes "joined".
    await as(strengthHead)
    assert.equal((await call('public.record_meeting_join($1)', [id])).status, 'joined')
    await as(command)
    register = await call(`public.mark_meeting_attendance($1, $2, 'late', 'online')`, [id, strengthHead])
    assert.equal(register.officers.find(o => o.user_id === strengthHead).attendance.status, 'late')

    register = await call(`public.mark_meeting_attendance($1, $2, 'remove')`, [id, strengthHead])
    assert.equal(register.officers.find(o => o.user_id === strengthHead).attendance, null)
    // Removing also clears the wrong-code count, so the officer can try again.
    await call(`public.mark_meeting_attendance($1, $2, 'remove')`, [id, strengthB])
    await root()
    assert.deepEqual(await rows('SELECT 1 FROM public.meeting_code_attempts WHERE meeting_id = $1 AND user_id = $2', [id, strengthB]), [])
    await as(command)
    await call(`public.mark_meeting_attendance($1, $2, 'present', 'in_person')`, [id, strengthB])

    // A team head marks on their own team's register; non-hybrid needs no channel.
    await as(strengthHead)
    register = await call(`public.mark_meeting_attendance($1, $2, 'present')`, [strength.meeting.id, strengthHead])
    assert.equal(register.officers.find(o => o.user_id === strengthHead).attendance.channel, 'in_person')
    // A guest from another team is listed as not expected, and does not change "absent".
    register = await call(`public.mark_meeting_attendance($1, $2, 'present')`, [strength.meeting.id, swiftA])
    assert.deepEqual(register.officers.find(o => o.user_id === swiftA), { ...register.officers.find(o => o.user_id === swiftA), expected: false, full_name: 'Sade Swift' })
    assert.deepEqual(register.counts, { expected: 3, present: 3, late: 1, joined: 0, excused: 0, absent: 0 })
    // The guest now sees the meeting they attended.
    assert.ok((await titles(swiftA)).includes('Strength Meeting'))
  })

  await t.test('"confirm everyone who joined online" in one call', async () => {
    const id = general.meeting.id
    await moveTo(id, -10)
    await as(strengthHead)
    await call('public.record_meeting_join($1)', [id])
    await as(command)
    await call('public.record_meeting_join($1)', [id])
    // alphaHead joined earlier; make that tap a late one.
    await root()
    await db.query(`UPDATE public.meeting_attendance SET checked_in_at = now() + interval '10 minutes' WHERE meeting_id = $1 AND user_id = $2`, [id, alphaHead])

    await as(command)
    const before = (await call('public.meeting_register($1)', [id])).counts
    assert.deepEqual(before, { expected: 8, present: 3, late: 2, joined: 3, excused: 0, absent: 0 })
    const after = await call('public.confirm_meeting_joined($1)', [id])
    assert.equal(after.confirmed, 3)
    assert.deepEqual(after.counts, { expected: 8, present: 5, late: 3, joined: 0, excused: 0, absent: 0 })
    assert.deepEqual(await attendance(id, strengthHead), { status: 'present', channel: 'online', method: 'join_link', marked_by: command })
    assert.equal((await attendance(id, alphaHead)).status, 'late')
    // Nothing left to confirm; rows already present or late are untouched.
    await as(command)
    assert.equal((await call('public.confirm_meeting_joined($1)', [id])).confirmed, 0)
    assert.deepEqual(await attendance(id, strengthA), { status: 'present', channel: 'in_person', method: 'code', marked_by: null })
  })

  await t.test('changing and cancelling a meeting', async () => {
    await as(captain)
    const draft = await create('Draft', 'team', 'wisdom', 'hybrid')
    const id = draft.meeting.id
    const changed = await call(`public.update_meeting($1, '  Wisdom Review ', 'in_person', now() + interval '2 days', now() + interval '49 hours', 'zoom', 'https://zoom.us/j/1', ' Room 2 ', NULL)`, [id])
    assert.equal(changed.meeting.title, 'Wisdom Review')
    assert.equal(changed.meeting.venue, 'Room 2')
    // In person: the online details are dropped. The code and audience stay.
    assert.equal(changed.meeting.platform, null)
    assert.equal(changed.meeting.join_url, null)
    assert.equal(changed.meeting.check_in_code, draft.meeting.check_in_code)
    assert.equal(changed.meeting.audience_value, 'wisdom')
    await invalid(db.query(`SELECT public.update_meeting($1, 'x', 'in_person', now() + interval '2 days', now() + interval '1 day', NULL, NULL, 'Room 2')`, [id]), /end after it starts/)

    const cancelled = await call('public.cancel_meeting($1)', [id])
    assert.equal(cancelled.meeting.status, 'cancelled')
    await invalid(db.query(`SELECT public.update_meeting($1, 'x', 'in_person', now() + interval '2 days', now() + interval '49 hours', NULL, NULL, 'Room 2')`, [id]), /no longer be changed/)
    await invalid(db.query('SELECT public.close_meeting($1)', [id]), /cancelled/)
    await invalid(db.query(`SELECT public.mark_meeting_attendance($1, $2, 'present')`, [id, wisdomHead]), /cancelled/)
    await moveTo(id, -5)
    await as(wisdomHead)
    await invalid(db.query('SELECT public.check_in_to_meeting($1, $2)', [id, draft.meeting.check_in_code]), /cancelled/)
    // Officers still see it, marked cancelled.
    assert.equal((await listed(wisdomHead)).meetings.find(m => m.id === id).status, 'cancelled')
  })

  await t.test('closing the register: check-in stops, and the rest are absent', async () => {
    await as(command)
    const fresh = await create('Swift Meeting', 'team', 'swift', 'hybrid')
    const id = fresh.meeting.id
    await moveTo(id, -5)
    await as(swiftA)
    await call(`public.check_in_to_meeting($1, $2, 'in_person')`, [id, fresh.meeting.check_in_code])

    await as(alphaHead)
    await denied(db.query('SELECT public.close_meeting($1)', [id]))
    await as(command)
    const closed = await call('public.close_meeting($1)', [id])
    assert.equal(closed.meeting.status, 'closed')
    assert.ok(closed.meeting.closed_at)
    assert.deepEqual(closed.counts, { expected: 2, present: 1, late: 0, joined: 0, excused: 0, absent: 1 })
    // Absent is computed, never stored.
    await root()
    assert.deepEqual((await rows('SELECT user_id FROM public.meeting_attendance WHERE meeting_id = $1', [id])).map(r => r.user_id), [swiftA])
    assert.equal((await rows('SELECT closed_by FROM public.meetings WHERE id = $1', [id]))[0].closed_by, command)

    await as(alphaHead)
    await invalid(db.query(`SELECT public.check_in_to_meeting($1, $2, 'in_person')`, [id, fresh.meeting.check_in_code]), /register is closed/)
    assert.deepEqual(await call('public.record_meeting_join($1)', [id]), { recorded: false, status: null, join_url: fresh.meeting.join_url })
    await as(command)
    await invalid(db.query('SELECT public.cancel_meeting($1)', [id]), /already closed/)
    // Closing twice is harmless and keeps the first closing time.
    assert.equal((await call('public.close_meeting($1)', [id])).meeting.closed_at, closed.meeting.closed_at)
    // An organiser can still put a mistake right after closing.
    const corrected = await call(`public.mark_meeting_attendance($1, $2, 'excused')`, [id, alphaHead])
    assert.deepEqual(corrected.counts, { expected: 2, present: 1, late: 0, joined: 0, excused: 1, absent: 0 })
    await call(`public.mark_meeting_attendance($1, $2, 'remove')`, [id, alphaHead])
  })

  await t.test('the list covers upcoming meetings and the last 60 days', async () => {
    await as(strengthHead)
    const old = await create('Old Strength', 'team', 'strength', 'in_person')
    await moveTo(old.meeting.id, -61 * 24 * 60)
    assert.equal((await titles(strengthA)).includes('Old Strength'), false)
    await moveTo(old.meeting.id, -59 * 24 * 60)
    const seen = await titles(strengthA)
    assert.equal(seen[0], 'Old Strength')
    // Oldest first.
    const starts = (await listed(strengthA)).meetings.map(m => Date.parse(m.starts_at))
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b))
    await invalid((async () => { await as(strengthHead); return create('Ancient', 'team', 'strength', 'in_person', { starts: hours(-61 * 24), ends: hours(-61 * 24 + 1) }) })(), /60 days/)
  })

  await t.test("an officer's own attendance over the last 90 days", async () => {
    // A meeting counts once it has ended or its register is closed.
    await as(command)
    await call('public.close_meeting($1)', [general.meeting.id])
    await as(alphaHead)
    assert.equal((await call('public.my_meeting_attendance_summary()')).expected, 2)
    await call('public.close_meeting($1)', [alpha.meeting.id])
    // alphaHead: General (late), Alpha (late), Swift Meeting (closed, absent). 'Link later' and 'Later' were cancelled.
    await as(alphaHead)
    assert.deepEqual(await call('public.my_meeting_attendance_summary()'), { days: 90, expected: 3, attended: 2, late: 2, excused: 0, unconfirmed: 0 })
    // strengthA: General (present), Strength (present), Alpha (late); Old Strength has ended with no row.
    await as(strengthA)
    assert.deepEqual(await call('public.my_meeting_attendance_summary()'), { days: 90, expected: 4, attended: 3, late: 1, excused: 0, unconfirmed: 0 })
    // A meeting that has not ended and is not closed does not count yet.
    await as(command)
    await create('Next week', 'general', null, 'in_person', { starts: hours(100), ends: hours(101) })
    await as(strengthA)
    assert.equal((await call('public.my_meeting_attendance_summary()')).expected, 4)
    // swiftA attended Strength Meeting as a guest: it counts for them.
    await as(swiftA)
    assert.deepEqual(await call('public.my_meeting_attendance_summary()'), { days: 90, expected: 4, attended: 4, late: 0, excused: 0, unconfirmed: 0 })
  })

  await t.test('every code is six characters from the unambiguous alphabet', async () => {
    await root()
    const codes = (await rows('SELECT public.meeting_new_code() AS code FROM generate_series(1, 300)')).map(r => r.code)
    for (const code of codes) assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/)
    assert.ok(new Set(codes).size > 295)
  })
})
