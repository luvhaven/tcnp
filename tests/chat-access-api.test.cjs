const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(path, imports = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, {
    module: mod, exports: mod.exports, URL, URLSearchParams,
    console: { error() {}, warn() {} },
    require: name => name in imports ? imports[name] : require(name),
  })
  return mod.exports
}

const utils = load('lib/utils.ts')
const errorUtils = load('lib/supabase/error-utils.ts')
const programMembership = load('lib/chat-program-membership.ts')
const autoMembership = load('lib/chat-auto-membership.ts')
const access = load('lib/chat-access.ts', { '@/lib/utils': utils })
const unitAccess = load('lib/unit-access.ts')
const musicRoom = load('lib/chat-music-room.ts', { '@/lib/chat-auto-membership': autoMembership })
const oscarRooms = load('lib/chat-oscar-rooms.ts', { '@/lib/unit-access': unitAccess, '@/lib/chat-access': access })
const unitRow = (userId, slug, level = 'member') => ({ user_id: userId, access_level: level, status: 'active', units: { slug, is_active: true }, 'units.slug': slug, 'units.is_active': true })
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PROGRAM = id(1), PAPA = id(2), MESSAGE = id(3), CALLER = id(4), AUTHOR = id(5)
const MEMBER = id(6), PAPA_MEMBER = id(7), EXECUTIVE = id(8), OUTSIDER = id(9), ANSWERED = id(10)

function api(options = {}) {
  const config = {
    signedIn: true, role: 'tango_oscar', active: true, status: 'active', allowed: true,
    message: { id: MESSAGE, sender_id: CALLER, content: 'Room message', mentions: [], created_at: new Date(Date.now() - 1000).toISOString(), deleted_at: null, is_archived: false, is_private: false, program_id: PROGRAM, papa_id: null, team: null, flagged: false, flagged_by: null },
    recipients: [], memberships: [], assignments: [], deleteIds: [], failing: [],
    ...options,
  }
  const calls = []
  const writes = []
  const rpcCalls = [], roomAlerts = [], claims = new Map(), later = []
  const notifications = new Map()
  let adminCreated = 0
  function result(kind, table, query) {
    calls.push({ kind, table, ...query })
    if (query.action !== 'select') {
      writes.push({ kind, table, ...query })
      if (table === 'notifications') {
        for (const row of query.value) if (!notifications.has(row.id)) notifications.set(row.id, row)
      }
      if (config.failReactions && table === 'message_reactions') return { error: { message: 'private database failure' } }
      return { data: null, error: null }
    }
    // A read that got no answer, named by who asked and for what.
    if (config.failing.includes(`${kind}:${table}`)) return { data: null, error: { message: 'Unavailable', code: '' } }
    if (kind === 'auth' && table === 'users' && config.profileError) return { data: null, error: { message: 'Unavailable' } }
    if (kind === 'auth' && table === 'users') return { data: config.profileMissing ? null : { id: CALLER, full_name: config.fullName ?? null, role: config.role, has_admin_access: config.hasAdminAccess, is_active: config.active, activation_status: config.status, team: config.team ?? null, is_team_head: config.isTeamHead ?? false }, error: null }
    if (table === 'chat_messages') {
      if (query.columns === 'id') {
        const [start, end] = query.range ?? [0, 499]
        return { data: config.deleteIds.slice(start, end + 1).map(id => ({ id })), error: null }
      }
      // The mention route asks who wrote the message this one answers.
      if (query.columns === 'sender_id') return { data: config.answeredAuthor ? { sender_id: config.answeredAuthor } : null, error: null }
      return { data: config.message, error: null }
    }
    let data = table === 'users' ? config.recipients : table === 'chat_room_memberships' ? config.memberships : table === 'current_title_assignments' ? config.assignments : (config.tables?.[table] ?? [])
    for (const [method, key, value] of query.filters) {
      data = data.filter(row => method === 'in' ? value.includes(row[key]) : row[key] === value)
    }
    if (query.range) data = data.slice(query.range[0], query.range[1] + 1)
    return { data, error: null }
  }
  function from(kind, table) {
    const query = { action: 'select', filters: [] }
    const builder = {
      select(columns) { query.columns = columns; return this },
      eq(key, value) { query.filters.push(['eq', key, value]); return this },
      is(key, value) { query.filters.push(['is', key, value]); return this },
      in(key, value) { query.filters.push(['in', key, value]); return this },
      lte() { return this }, order() { return this }, or() { return this }, neq() { return this },
      range(start, end) { query.range = [start, end]; return this },
      update(value) { query.action = 'update'; query.value = value; return this },
      delete() { query.action = 'delete'; return this },
      insert(value) { query.action = 'insert'; query.value = value; return this },
      upsert(value, settings) { query.action = 'upsert'; query.value = value; query.settings = settings; return this },
      maybeSingle: async () => result(kind, table, query),
      then(resolve, reject) { return Promise.resolve(result(kind, table, query)).then(resolve, reject) },
    }
    return builder
  }
  const auth = {
    auth: { getUser: async () => ({ data: { user: config.signedIn ? { id: CALLER } : null }, error: config.authError ?? null }) },
    from: table => from('auth', table),
    rpc: async (name, args) => { rpcCalls.push({ name, args }); return { data: config.allowed, error: config.rpcError ? { message: 'Unavailable' } : null } },
  }
  const imports = {
    '@/lib/chat-room-alerts': { alertRoom: async (_db, message, sender, already, claim) => { if (await claim()) roomAlerts.push({ id: message.id, sender, already: [...already] }); return 0 } },
    'next/server': { after: work => { later.push(work()) }, NextResponse: { json: (body, init = {}) => ({ body, status: init.status ?? 200 }) } },
    '@/lib/supabase/server': { createClient: async () => auth },
    '@/lib/supabase/admin': { createAdminClient: () => { adminCreated++; return { from: table => from('admin', table), rpc: async name => name === 'is_oscar_lead' && config.oscarLeads ? { data: false, error: null } : { data: null, error: { code: 'PGRST202' } } } } },
    '@/lib/supabase/error-utils': errorUtils,
    '@/lib/security/rate-limit': { checkRateLimit: async () => ({ success: !config.rateLimited }), checkUserRateLimit: async (user, name, limit) => { const key = `${name}:${user}`; claims.set(key, (claims.get(key) ?? 0) + 1); return { success: claims.get(key) <= limit } } },
    '@/lib/utils': utils,
    '@/lib/chat-program-membership': programMembership,
    '@/lib/chat-auto-membership': autoMembership,
    '@/lib/chat-access': access,
    // Fresh each time: it remembers whether the database has is_oscar_lead().
    '@/lib/chat-oscar-rooms': config.oscarLeads ? load('lib/chat-oscar-rooms.ts', { '@/lib/unit-access': unitAccess, '@/lib/chat-access': access }) : oscarRooms,
    '@/lib/documents/store': { cleanUpDocumentsLater: () => {} },
    '@/lib/chat-music-room': musicRoom,
  }
  const admin = load('app/api/admin/chat/route.ts', imports)
  const mentions = load('app/api/chat/mention-notifications/route.ts', imports)
  const request = (body, search = '') => ({ url: `https://app.test/api/admin/chat${search}`, json: async () => body })
  return { admin, mentions, request, calls, writes, rpcCalls, roomAlerts, afterAnswer: () => Promise.all(later), notifications, adminCreated: () => adminCreated, config }
}

test('anonymous and inactive accounts cannot moderate or notify', async () => {
  for (const options of [{ signedIn: false }, { active: false }, { active: null }, { status: 'pending' }]) {
    const app = api(options)
    const expected = options.signedIn === false ? 401 : 403
    assert.equal((await app.admin.POST(app.request({ action: 'soft_delete', messageId: MESSAGE }))).status, expected)
    assert.equal((await app.admin.DELETE(app.request(null, '?all=true'))).status, expected)
    assert.equal((await app.mentions.POST(app.request({ messageId: MESSAGE }))).status, expected)
    assert.equal(app.adminCreated(), 0)
  }
})

test('moderation asks for another try when the sign-in or account check got no answer', async () => {
  const busy = { name: 'AuthRetryableFetchError', status: 0 }
  for (const options of [{ signedIn: false, authError: busy }, { profileError: true }]) {
    const app = api(options)
    for (const answer of [await app.admin.POST(app.request({ action: 'soft_delete', messageId: MESSAGE })), await app.admin.DELETE(app.request(null, '?all=true'))]) {
      assert.deepEqual([answer.status, answer.body.error], [503, 'Could not check your access. Please retry.'])
    }
    assert.equal(app.adminCreated(), 0)
  }
})

test('legacy Command and HOP roles cannot archive or permanently delete chats', async () => {
  for (const role of ['command', 'head_of_operations', 'head_victor_oscar', 'tango_oscar']) {
    const app = api({ role })
    assert.equal((await app.admin.POST(app.request({ action: 'archive', programId: PROGRAM }))).status, 403)
    assert.equal((await app.admin.DELETE(app.request(null, `?messageId=${MESSAGE}`))).status, 403)
    assert.equal((await app.admin.DELETE(app.request(null, '?all=true'))).status, 403)
    assert.equal(app.adminCreated(), 0)
  }
})

test('Executives and granted admins retain moderation access without assigned room membership', async () => {
  for (const role of ['captain', 'vice_captain', 'head_of_command', 'admin', 'tango_oscar']) {
    const app = api({ role, hasAdminAccess: ['head_of_command', 'tango_oscar'].includes(role), allowed: false, message: { id: MESSAGE, sender_id: AUTHOR, team: 'swift', deleted_at: null } })
    assert.equal((await app.admin.POST(app.request({ action: 'soft_delete', messageId: MESSAGE }))).status, 200)
    assert.equal(app.rpcCalls.length, 0)
    assert.equal(app.writes[0].value.deleted_by_admin, true)
  }
})

test('removed members and unavailable access checks fail before any service-role message operation', async () => {
  // A check that got no answer is a 503, so the officer is not told the message is gone.
  for (const [options, status] of [[{ allowed: false }, 404], [{ rpcError: true }, 503]]) {
    const app = api(options)
    assert.equal((await app.admin.POST(app.request({ action: 'soft_delete', messageId: MESSAGE }))).status, status)
    assert.equal(app.adminCreated(), 0)
    assert.equal(app.rpcCalls[0].name, 'can_access_chat_message')
    assert.equal(app.rpcCalls[0].args.target_message_id, MESSAGE)
  }
})

test('authors can remove their visible messages; team heads only moderate their own team', async () => {
  const author = api()
  assert.equal((await author.admin.POST(author.request({ action: 'soft_delete', messageId: MESSAGE }))).status, 200)
  assert.equal(author.writes[0].value.deleted_by_admin, false)
  for (const [messageTeam, status] of [['wisdom', 200], ['swift', 403], [null, 403]]) {
    const app = api({ team: 'wisdom', isTeamHead: true, message: { id: MESSAGE, sender_id: AUTHOR, team: messageTeam, deleted_at: null } })
    assert.equal((await app.admin.POST(app.request({ action: 'soft_delete', messageId: MESSAGE }))).status, status)
  }
})

test('an Oscar head moderates only their own Oscar room; members and other heads cannot', async () => {
  const message = room => ({ id: MESSAGE, sender_id: AUTHOR, team: room, deleted_at: null })
  for (const [level, room, status] of [['head', 'oscar:alpha', 200], ['head', 'oscar:tango', 403], ['member', 'oscar:alpha', 403], ['head', 'wisdom', 403]]) {
    const app = api({ message: message(room), tables: { unit_memberships: [unitRow(CALLER, 'alpha', level)] } })
    const result = await app.admin.POST(app.request({ action: 'soft_delete', messageId: MESSAGE }))
    assert.equal(result.status, status, `${level} on ${room}`)
    if (status === 200) assert.equal(app.writes[0].value.deleted_by_admin, true)
  }
  // A captain moderates every Oscar room without belonging to it.
  const captain = api({ role: 'captain', message: message('oscar:tango') })
  assert.equal((await captain.admin.POST(captain.request({ action: 'soft_delete', messageId: MESSAGE }))).status, 200)
})

test('Oscar mentions notify only that Oscar and the executives', async () => {
  const app = api({
    message: { ...api().config.message, program_id: null, team: 'oscar:alpha', mentions: [MEMBER, OUTSIDER, EXECUTIVE] },
    recipients: [recipient(MEMBER, 'alpha_oscar'), recipient(OUTSIDER), recipient(EXECUTIVE, 'captain')],
    tables: { unit_memberships: [unitRow(MEMBER, 'alpha'), unitRow(OUTSIDER, 'tango')] },
  })
  const result = await app.mentions.POST(app.request({ messageId: MESSAGE }))
  assert.equal(result.status, 200)
  assert.deepEqual([...app.notifications.values()].map(row => row.user_id).sort(), [MEMBER, EXECUTIVE].sort())
})

test('an Oscar lead can be mentioned in any room', async () => {
  assert.ok(oscarRooms.leadsAnOscar([{ slug: 'tango', access_level: 'sub_lead' }]))
  for (const [slug, level] of [['tango', 'member'], ['echo', 'head']]) assert.equal(oscarRooms.leadsAnOscar([{ slug, access_level: level }]), false)
  const app = api({
    oscarLeads: true,
    message: { ...api().config.message, program_id: null, team: 'oscar:alpha', mentions: [MEMBER, OUTSIDER, AUTHOR] },
    recipients: [recipient(MEMBER, 'alpha_oscar'), recipient(OUTSIDER)],
    tables: { unit_memberships: [unitRow(MEMBER, 'alpha'), { ...unitRow(OUTSIDER, 'tango'), access_level: 'head' }] },
  })
  assert.equal((await app.mentions.POST(app.request({ messageId: MESSAGE }))).status, 200)
  assert.deepEqual([...app.notifications.values()].map(row => row.user_id).sort(), [MEMBER, OUTSIDER].sort())
})

test('chat actions reject ambiguous and malformed scopes and limit Papa operations to that exact room', async () => {
  const app = api({ role: 'captain' })
  for (const body of [{}, { programId: 'bad' }, { papaId: PAPA }, { programId: PROGRAM, team: 'wisdom' }, { team: 'unknown' }, { team: 'oscar:echo' }, { team: 'oscar:../x' }, { programId: PROGRAM, all: true }]) {
    assert.equal((await app.admin.POST(app.request({ action: 'archive', ...body }))).status, 400)
  }
  assert.equal(app.adminCreated(), 0)
  assert.equal((await app.admin.POST(app.request({ action: 'archive', programId: PROGRAM, papaId: PAPA }))).status, 200)
  assert.ok(app.writes.at(-1).filters.some(([method, key, value]) => method === 'eq' && key === 'papa_id' && value === PAPA))
  assert.equal((await app.admin.POST(app.request({ action: 'archive', programId: PROGRAM }))).status, 200)
  assert.ok(app.writes.at(-1).filters.some(([method, key, value]) => method === 'is' && key === 'papa_id' && value === null))
  assert.equal((await app.admin.POST(app.request({ action: 'archive', all: true }))).status, 200)
})

test('permanent deletion covers more than one database page and stops on dependency failure', async () => {
  const ids = Array.from({ length: 1001 }, (_, index) => id(index + 100))
  const app = api({ role: 'admin', deleteIds: ids })
  const response = await app.admin.DELETE(app.request(null, '?team=wisdom'))
  assert.equal(response.status, 200)
  assert.equal(response.body.count, 1001)
  assert.equal(app.calls.filter(call => call.table === 'chat_messages' && call.action === 'select').length, 3)
  assert.equal(app.writes.filter(write => write.table === 'chat_messages' && write.action === 'delete').length, 3)
  const broken = api({ role: 'captain', deleteIds: [MESSAGE], failReactions: true })
  const failed = await broken.admin.DELETE(broken.request(null, `?messageId=${MESSAGE}`))
  assert.equal(failed.status, 500)
  assert.doesNotMatch(failed.body.error, /private database failure/)
  assert.equal(broken.writes.some(write => write.table === 'chat_messages' && write.action === 'delete'), false)
})

function recipient(userId, role = 'tango_oscar', team = null) {
  return { id: userId, role, team, is_active: true, activation_status: 'active' }
}

test('program mentions notify only exact program-room members and authorized executives', async () => {
  const app = api({ recipients: [recipient(MEMBER), recipient(PAPA_MEMBER), recipient(OUTSIDER), recipient(EXECUTIVE, 'vice_captain')], memberships: [
    { program_id: PROGRAM, papa_id: null, user_id: MEMBER },
    { program_id: PROGRAM, papa_id: PAPA, user_id: PAPA_MEMBER },
  ] })
  app.config.message.mentions = [MEMBER, PAPA_MEMBER, OUTSIDER, EXECUTIVE, MEMBER.toUpperCase(), CALLER, 'not-a-uuid']
  const response = await app.mentions.POST(app.request({ messageId: MESSAGE, content: 'forged content', mentions: [OUTSIDER] }))
  assert.equal(response.status, 200)
  assert.equal(response.body.recipients, 2)
  assert.deepEqual([...app.notifications.values()].map(row => row.user_id).sort(), [MEMBER, EXECUTIVE].sort())
  assert.equal([...app.notifications.values()][0].message, 'Room message')
})

test('program membership does not grant Papa notifications, including for private mentions', async () => {
  const app = api({ recipients: [recipient(MEMBER), recipient(PAPA_MEMBER), recipient(EXECUTIVE, 'captain')], memberships: [
    { program_id: PROGRAM, papa_id: null, user_id: MEMBER },
    { program_id: PROGRAM, papa_id: PAPA, user_id: PAPA_MEMBER },
  ] })
  Object.assign(app.config.message, { papa_id: PAPA, is_private: true, mentions: [MEMBER, PAPA_MEMBER, EXECUTIVE] })
  const response = await app.mentions.POST(app.request({ messageId: MESSAGE }))
  assert.equal(response.status, 200)
  assert.deepEqual([...app.notifications.values()].map(row => row.user_id).sort(), [PAPA_MEMBER, EXECUTIVE].sort())
  assert.match([...app.notifications.values()][0].metadata.url, new RegExp(`papaId=${PAPA}`))
})

test('a Papa room mention reaches the duty officers who are in the room automatically, unless removed', async () => {
  const JOURNEY = id(50)
  const app = api({ recipients: [recipient(MEMBER), recipient(OUTSIDER), recipient(PAPA_MEMBER)], tables: {
    journeys: [{ id: JOURNEY, papa_id: PAPA, program_id: PROGRAM, assigned_duty_officer_id: MEMBER, assigned_do_id: null }],
    journey_duty_officers: [
      { journey_id: JOURNEY, user_id: OUTSIDER, status: 'acknowledged' },
      { journey_id: JOURNEY, user_id: PAPA_MEMBER, status: 'rejected' },
    ],
    chat_room_removals: [{ program_id: PROGRAM, papa_id: PAPA, user_id: OUTSIDER }],
  } })
  Object.assign(app.config.message, { papa_id: PAPA, mentions: [MEMBER, OUTSIDER, PAPA_MEMBER] })
  const response = await app.mentions.POST(app.request({ messageId: MESSAGE }))
  assert.equal(response.status, 200)
  // The lead DO is notified; the removed DO and the one who rejected the duty are not.
  assert.deepEqual([...app.notifications.values()].map(row => row.user_id), [MEMBER])
})

test('a Music Ministers mention reaches that room only: its duty officers, those added, the executives', async () => {
  const app = api({ recipients: [recipient(MEMBER), recipient(OUTSIDER), recipient(PAPA_MEMBER), recipient(EXECUTIVE, 'captain')], memberships: [{ program_id: PROGRAM, papa_id: null, user_id: OUTSIDER }], tables: {
    papas: [{ id: PAPA, program_id: PROGRAM, is_music_minister: true, is_deleted: false }],
    journeys: [{ id: id(50), papa_id: PAPA, program_id: PROGRAM, assigned_duty_officer_id: MEMBER, assigned_do_id: null }],
    chat_music_room_members: [{ program_id: PROGRAM, user_id: PAPA_MEMBER, allowed: true }],
  } })
  Object.assign(app.config.message, { team: 'music_ministers', mentions: [MEMBER, OUTSIDER, PAPA_MEMBER, EXECUTIVE] })
  const send = async () => { app.notifications.clear(); assert.equal((await app.mentions.POST(app.request({ messageId: MESSAGE }))).status, 200); return [...app.notifications.values()] }
  const sent = await send()
  assert.deepEqual(sent.map(row => row.user_id).sort(), [MEMBER, PAPA_MEMBER, EXECUTIVE].sort())
  assert.match(sent[0].metadata.url, new RegExp(`programId=${PROGRAM}`)); assert.match(sent[0].metadata.url, /team=music_ministers/)
  app.config.tables.chat_music_room_members = [{ program_id: PROGRAM, user_id: MEMBER, allowed: false }]
  assert.deepEqual((await send()).map(row => row.user_id), [EXECUTIVE])
})

test('moderating the Music Ministers room touches its messages only, and the Program chat never includes them', async () => {
  const archive = async body => {
    const app = api({ role: 'captain' })
    const response = await app.admin.POST(app.request({ action: 'archive', ...body }))
    return { status: response.status, filters: app.calls.filter(call => call.table === 'chat_messages' && call.action === 'update').flatMap(call => call.filters) }
  }
  const music = await archive({ programId: PROGRAM, team: 'music_ministers' })
  assert.equal(music.status, 200)
  assert.ok(music.filters.some(f => f[1] === 'program_id' && f[2] === PROGRAM) && music.filters.some(f => f[0] === 'eq' && f[1] === 'team' && f[2] === 'music_ministers'))
  const main = await archive({ programId: PROGRAM })
  assert.ok(main.filters.some(f => f[0] === 'is' && f[1] === 'team' && f[2] === null))
  for (const body of [{ team: 'music_ministers' }, { programId: PROGRAM, papaId: PAPA, team: 'music_ministers' }]) assert.equal((await archive(body)).status, 400)
})

test('program assignment enables main-room mentions only, never Papa or another program', async () => {
  for (const papaId of [null, PAPA]) {
    const app = api({ recipients: [recipient(MEMBER), recipient(OUTSIDER), recipient(PAPA_MEMBER)], assignments: [
      { program_id: PROGRAM, user_id: MEMBER, is_active: true },
      { program_id: id(99), user_id: OUTSIDER, is_active: true },
      { program_id: PROGRAM, user_id: PAPA_MEMBER, is_active: false },
    ] })
    Object.assign(app.config.message, { papa_id: papaId, is_private: true, mentions: [MEMBER, OUTSIDER, PAPA_MEMBER] })
    const response = await app.mentions.POST(app.request({ messageId: MESSAGE }))
    assert.equal(response.status, 200)
    assert.deepEqual([...app.notifications.values()].map(row => row.user_id), papaId ? [] : [MEMBER])
  }
})

test('team mentions never expose a message to another team or inactive account', async () => {
  const app = api({ recipients: [recipient(MEMBER, 'tango_oscar', 'wisdom'), recipient(OUTSIDER, 'tango_oscar', 'swift'), recipient(EXECUTIVE, 'captain'), { ...recipient(PAPA_MEMBER, 'tango_oscar', 'wisdom'), is_active: false }] })
  Object.assign(app.config.message, { program_id: null, team: 'wisdom', mentions: [MEMBER, OUTSIDER, EXECUTIVE, PAPA_MEMBER] })
  const response = await app.mentions.POST(app.request({ messageId: MESSAGE }))
  assert.equal(response.status, 200)
  assert.deepEqual([...app.notifications.values()].map(row => row.user_id).sort(), [MEMBER, EXECUTIVE].sort())
})

test('revoked, archived, deleted, old and invalid-date messages cannot send notifications', async () => {
  const cases = [
    { allowed: false }, { patch: { is_archived: true } }, { patch: { deleted_at: new Date().toISOString() } },
    { patch: { sender_id: AUTHOR } }, { patch: { created_at: 'bad-date' } }, { patch: { created_at: new Date(Date.now() - 700_000).toISOString() } },
  ]
  for (const options of cases) {
    const app = api({ ...options, recipients: [recipient(MEMBER)] })
    Object.assign(app.config.message, { mentions: [MEMBER] }, options.patch)
    const response = await app.mentions.POST(app.request({ messageId: MESSAGE }))
    assert.ok([404, 409].includes(response.status))
    assert.equal(app.adminCreated(), 0)
    assert.equal(app.notifications.size, 0)
  }
})

test('concurrent mention retries use stable unique ids and ignore duplicate inserts', async () => {
  const app = api({ recipients: [recipient(EXECUTIVE, 'captain')] })
  app.config.message.mentions = [EXECUTIVE]
  const request = () => app.mentions.POST(app.request({ messageId: MESSAGE }))
  const responses = await Promise.all([request(), request()])
  assert.deepEqual(responses.map(response => response.status), [200, 200])
  assert.equal(app.notifications.size, 1)
  const writes = app.writes.filter(write => write.table === 'notifications')
  assert.equal(writes[0].value[0].id, writes[1].value[0].id)
  assert.equal(writes[0].settings.ignoreDuplicates, true)
})

test('a check that could not be made answers 503, so the phone asks again; a true refusal stays one', async () => {
  const notMade = [
    { signedIn: false, authError: { name: 'AuthRetryableFetchError', status: 0 } },
    { signedIn: false, authError: { name: 'AuthApiError', status: 503 } },
    { failing: ['auth:users'] }, { rpcError: true }, { failing: ['auth:chat_messages'] },
    { failing: ['admin:chat_messages'], patch: { mentions: [], reply_to_id: ANSWERED } },
  ]
  for (const { patch, ...options } of notMade) {
    const app = api({ ...options, recipients: [recipient(MEMBER)] })
    Object.assign(app.config.message, { mentions: [MEMBER] }, patch)
    assert.equal((await app.mentions.POST(app.request({ messageId: MESSAGE }))).status, 503, JSON.stringify(options))
    assert.equal(app.notifications.size, 0)
  }
  const signedOut = api({ signedIn: false, authError: { name: 'AuthSessionMissingError', status: 400 } })
  assert.equal((await signedOut.mentions.POST(signedOut.request({ messageId: MESSAGE }))).status, 401)
  const expired = api({ signedIn: false, authError: { name: 'AuthApiError', status: 403 } })
  assert.equal((await expired.mentions.POST(expired.request({ messageId: MESSAGE }))).status, 401)
  const gone = api({ profileMissing: true })
  assert.equal((await gone.mentions.POST(gone.request({ messageId: MESSAGE }))).status, 403)
})

test('an answer tells the author of the message it answers, and says so', async () => {
  const app = api({ fullName: 'Ada  Obi', answeredAuthor: MEMBER.toUpperCase(), recipients: [recipient(MEMBER), recipient(OUTSIDER)], memberships: [{ program_id: PROGRAM, papa_id: null, user_id: MEMBER }] })
  app.config.message.reply_to_id = ANSWERED
  const response = await app.mentions.POST(app.request({ messageId: MESSAGE }))
  assert.equal(response.status, 200)
  const rows = [...app.notifications.values()]
  assert.deepEqual(rows.map(row => [row.user_id, row.title, row.metadata.kind, row.metadata.sender_id, row.metadata.message_id]), [[MEMBER, 'Ada Obi replied to you', 'reply', CALLER, MESSAGE]])
  assert.match(rows[0].metadata.url, new RegExp(`^/chat\\?highlight=${MESSAGE}&programId=${PROGRAM}`))
  await app.afterAnswer()
  assert.deepEqual(app.roomAlerts, [{ id: MESSAGE, sender: 'Ada Obi', already: [MEMBER] }], 'the rest of the room is alerted without them')
  // The phone asking again writes nothing new.
  await app.mentions.POST(app.request({ messageId: MESSAGE }))
  await app.afterAnswer()
  assert.equal(app.notifications.size, 1); assert.equal(app.roomAlerts.length, 1, 'and alerts the room once')
  assert.equal(app.calls.some(call => call.table === 'notifications' && call.action === 'select'), false, 'no search through everybody\'s notifications')
})

test('an ordinary message alerts the room, a restricted or refused one does not', async () => {
  const app = api({ fullName: 'Ada Obi' })
  Object.assign(app.config.message, { mentions: [], reply_to_id: null, is_private: false })
  assert.equal((await app.mentions.POST(app.request({ messageId: MESSAGE }))).status, 200)
  await app.afterAnswer()
  assert.deepEqual(app.roomAlerts, [{ id: MESSAGE, sender: 'Ada Obi', already: [] }]); assert.equal(app.notifications.size, 0)
  app.config.message.is_private = true
  await app.mentions.POST(app.request({ messageId: MESSAGE })); await app.afterAnswer(); assert.equal(app.roomAlerts.length, 1)
  // More named than are told by name: the rest are alerted as part of the room.
  const crowd = api({ fullName: 'Ada Obi' })
  Object.assign(crowd.config.message, { mentions: Array.from({ length: 230 }, (_, n) => `00000000-0000-4000-8000-${String(n + 500).padStart(12, '0')}`), reply_to_id: null })
  await crowd.mentions.POST(crowd.request({ messageId: MESSAGE })); await crowd.afterAnswer(); assert.equal(crowd.roomAlerts[0].already.length, 200)
  app.config.message.is_private = false; app.config.allowed = false
  assert.equal((await app.mentions.POST(app.request({ messageId: MESSAGE }))).status, 404); assert.equal(app.roomAlerts.length, 1)
})

test('one alert each: the answered officer who is also mentioned is told of the mention', async () => {
  const app = api({ fullName: 'Ada Obi', answeredAuthor: MEMBER, recipients: [recipient(MEMBER), recipient(OUTSIDER)], memberships: [MEMBER, OUTSIDER].map(user_id => ({ program_id: PROGRAM, papa_id: null, user_id })) })
  Object.assign(app.config.message, { reply_to_id: ANSWERED, mentions: [OUTSIDER, MEMBER] })
  await app.mentions.POST(app.request({ messageId: MESSAGE }))
  assert.deepEqual([...app.notifications.values()].map(row => [row.user_id, row.title, row.metadata.kind]).sort(), [[MEMBER, 'Ada Obi mentioned you', 'mention'], [OUTSIDER, 'Ada Obi mentioned you', 'mention']])
  // Mentioning somebody else leaves the answered officer a reply, in the same write.
  const both = api({ fullName: 'Ada Obi', answeredAuthor: MEMBER, recipients: [recipient(MEMBER), recipient(OUTSIDER)], memberships: [MEMBER, OUTSIDER].map(user_id => ({ program_id: PROGRAM, papa_id: null, user_id })) })
  Object.assign(both.config.message, { reply_to_id: ANSWERED, mentions: [OUTSIDER] })
  await both.mentions.POST(both.request({ messageId: MESSAGE }))
  assert.deepEqual([...both.notifications.values()].map(row => [row.user_id, row.metadata.kind]).sort(), [[MEMBER, 'reply'], [OUTSIDER, 'mention']])
  assert.equal(both.writes.filter(write => write.table === 'notifications').length, 1)
})

test('nobody is told of an answer to themselves, outside the room, or in a restricted message', async () => {
  const inRoom = [{ program_id: PROGRAM, papa_id: null, user_id: MEMBER }, { program_id: PROGRAM, papa_id: null, user_id: CALLER }]
  for (const [name, options, patch] of [
    ['own message', { answeredAuthor: CALLER, recipients: [recipient(CALLER)], memberships: inRoom }, {}],
    ['left the room', { answeredAuthor: OUTSIDER, recipients: [recipient(OUTSIDER)], memberships: inRoom }, {}],
    ['account switched off', { answeredAuthor: MEMBER, recipients: [{ ...recipient(MEMBER), is_active: false }], memberships: inRoom }, {}],
    ['answered message is gone', { recipients: [recipient(MEMBER)], memberships: inRoom }, {}],
    ['restricted', { answeredAuthor: MEMBER, recipients: [recipient(MEMBER)], memberships: inRoom }, { is_private: true }],
  ]) {
    const app = api(options)
    Object.assign(app.config.message, { reply_to_id: ANSWERED }, patch)
    const response = await app.mentions.POST(app.request({ messageId: MESSAGE }))
    assert.equal(response.status, 200, name)
    assert.equal(app.notifications.size, 0, name)
  }
})
