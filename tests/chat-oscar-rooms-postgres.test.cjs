const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Optional runtime, same as tests/chat-access-postgres.test.cjs:
// npm install --prefix .next/chat-sql-qa --no-audit --no-fund --package-lock=false @electric-sql/pglite@0.3.14
let PGlite
try {
  ;({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite')))
} catch {}

const roomAccess = fs.readFileSync('supabase/migrations/20261025210000_explicit_chat_room_access.sql', 'utf8')
const oscarRooms = fs.readFileSync('supabase/migrations/20261129150000_oscar_chat_rooms.sql', 'utf8')
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALPHA_MEMBER = uuid(10), ALPHA_HEAD = uuid(11), TANGO_MEMBER = uuid(12), EXECUTIVE = uuid(13), ADMIN = uuid(14), INACTIVE = uuid(15)
const ALPHA = uuid(30), TANGO = uuid(31), ECHO = uuid(32), RETIRED = uuid(33)

test('migration keeps Oscar rooms in the team column and leaves Echo out', () => {
  assert.match(oscarRooms, /team ~ '\^oscar:\[a-z_\]\+\$'/)
  assert.match(oscarRooms, /unit_slug <> 'echo'/)
  assert.match(oscarRooms, /IF kind = 'oscar' THEN RETURN public\.can_access_chat_room\(NULL, NULL, 'oscar:' \|\| identifier\)/)
})

test('actual PostgreSQL Oscar room access', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see installation command in this test.' }, async t => {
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
    ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND role IN ('admin','captain','vice_captain')) $$;
    -- The legacy team policies (20260706235623) as permissive policies: they
    -- only accept no team, the caller's own team, or is_admin().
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
      ('${TANGO_MEMBER}','${TANGO}','member','active'),('${TANGO_MEMBER}','${ECHO}','member','active'),
      ('${ADMIN}','${TANGO}','member','active'),('${INACTIVE}','${ALPHA}','member','active');
    INSERT INTO public.chat_messages(sender_id,team,content) VALUES ('${ALPHA_MEMBER}','strength','Team message');
  `)
  await db.exec(roomAccess)
  // 20261031121000 installs the removals-aware body this migration builds on.
  await db.exec(oscarRooms)
  await db.exec(oscarRooms) // repeatable

  async function as(userId, fn) {
    await db.exec(`RESET ROLE; SELECT set_config('test.user_id','${userId}',false); SELECT set_config('test.jwt','{"role":"authenticated"}',false); SET ROLE authenticated;`)
    try { return await fn() } finally { await db.exec('RESET ROLE') }
  }
  async function scalar(sql, args = []) { return Object.values((await db.query(sql, args)).rows[0])[0] }
  const room = team => scalar('SELECT public.can_access_chat_room(NULL,NULL,$1)', [team])
  const post = (userId, team) => db.exec(`INSERT INTO public.chat_messages(sender_id,team,content) VALUES ('${userId}','${team}','hello ${team}')`)
  const visibleTeams = async () => (await db.query('SELECT DISTINCT team FROM public.chat_messages ORDER BY team')).rows.map(row => row.team)

  await t.test('members reach only their Oscar; executives and admins reach every Oscar; Echo and retired units have none', async () => {
    await as(ALPHA_MEMBER, async () => {
      assert.equal(await room('oscar:alpha'), true); assert.equal(await room('oscar:tango'), false); assert.equal(await room('strength'), true)
    })
    await as(TANGO_MEMBER, async () => { assert.equal(await room('oscar:tango'), true); assert.equal(await room('oscar:echo'), false) })
    for (const userId of [EXECUTIVE, ADMIN]) await as(userId, async () => {
      assert.equal(await room('oscar:alpha'), true); assert.equal(await room('oscar:tango'), true)
      assert.equal(await room('oscar:echo'), false); assert.equal(await room('oscar:retired'), false); assert.equal(await room('oscar:missing'), false)
    })
    await as(INACTIVE, async () => assert.equal(await room('oscar:alpha'), false))
    await as(EXECUTIVE, async () => assert.equal(await scalar(`SELECT public.can_access_chat_room('${uuid(99)}',NULL,'oscar:alpha')`), false))
  })

  await t.test('posting and reading pass the legacy team policies only inside the Oscar', async () => {
    await as(ALPHA_MEMBER, () => post(ALPHA_MEMBER, 'oscar:alpha'))
    await as(ALPHA_HEAD, () => post(ALPHA_HEAD, 'oscar:alpha'))
    await as(EXECUTIVE, () => post(EXECUTIVE, 'oscar:tango'))
    await as(ADMIN, () => post(ADMIN, 'oscar:alpha'))
    await as(ALPHA_MEMBER, () => assert.rejects(post(ALPHA_MEMBER, 'oscar:tango')))
    await as(ALPHA_MEMBER, () => assert.rejects(db.exec(`INSERT INTO public.chat_messages(sender_id,team,content) VALUES ('${ALPHA_HEAD}','oscar:alpha','spoofed')`)))
    await as(ALPHA_MEMBER, async () => assert.deepEqual(await visibleTeams(), ['oscar:alpha', 'strength']))
    await as(TANGO_MEMBER, async () => assert.deepEqual(await visibleTeams(), ['oscar:tango']))
    await as(EXECUTIVE, async () => assert.deepEqual(await visibleTeams(), ['oscar:alpha', 'oscar:tango', 'strength']))
  })

  await t.test('the column accepts officer teams and oscar:<slug> only', async () => {
    await db.exec(`RESET ROLE; SELECT set_config('test.jwt','{"role":"service_role"}',false);`)
    await db.exec(`INSERT INTO public.chat_messages(sender_id,team,content) VALUES ('${ADMIN}','oscar:november_den','ok'),('${ADMIN}','wisdom','ok')`)
    await assert.rejects(db.exec(`INSERT INTO public.chat_messages(sender_id,team,content) VALUES ('${ADMIN}','oscar:Alpha','x')`), error => error.code === '23514')
    await assert.rejects(db.exec(`INSERT INTO public.chat_messages(sender_id,team,content) VALUES ('${ADMIN}','elsewhere','x')`), error => error.code === '23514')
  })

  await t.test('realtime typing topics follow Oscar access', async () => {
    const topic = name => scalar('SELECT public.can_access_chat_topic($1)', [name])
    await as(ALPHA_MEMBER, async () => {
      assert.equal(await topic('chat-room:oscar:alpha'), true); assert.equal(await topic('chat-room:oscar:tango'), false)
      assert.equal(await topic('chat-room:team:strength'), true); assert.equal(await topic('chat-room:oscar:alpha:x'), false)
    })
    await as(EXECUTIVE, async () => assert.equal(await topic('chat-room:oscar:tango'), true))
  })
})
