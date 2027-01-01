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
    module: mod, exports: mod.exports, URL, console: { error() {} },
    require: name => name in imports ? imports[name] : require(name),
  })
  return mod.exports
}

const utils = load('lib/utils.ts')
const programMembership = load('lib/chat-program-membership.ts')
const autoMembership = load('lib/chat-auto-membership.ts')
const access = load('lib/chat-access.ts', { '@/lib/utils': utils })
const unitAccess = load('lib/unit-access.ts')
const unitRow = (userId, slug, level = 'member') => ({ user_id: userId, access_level: level, status: 'active', units: { slug, is_active: true }, 'units.slug': slug, 'units.is_active': true })
const UNITS = [{ slug: 'alpha', name: 'Alpha Oscar', is_active: true }, { slug: 'echo', name: 'Echo Oscar', is_active: true }, { slug: 'tango', name: 'Tango Oscar', is_active: true }, { slug: 'welfare', name: 'Welfare Oscar', is_active: false }]
const json = (body, init = {}) => ({ body, status: init.status ?? 200, headers: init.headers })
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PROGRAM = id(1), OTHER_PROGRAM = id(2), ARCHIVED = id(3), PAPA = id(4), OTHER_PAPA = id(5)
const CALLER = id(6), MEMBER = id(7), EXECUTIVE = id(8), CANDIDATE = id(9), HIDDEN = id(10), INACTIVE = id(11)
const user = (userId, extra = {}) => ({ id: userId, full_name: userId, role: 'tango_oscar', team: 'strength', is_active: true, activation_status: 'active', is_directory_hidden: false, is_online: false, ...extra })

function app(options = {}) {
  const config = {
    role: 'tango_oscar', allowed: true,
    programs: [{ id: PROGRAM, name: 'Current', status: 'active' }, { id: OTHER_PROGRAM, name: 'Other', status: 'planning' }, { id: ARCHIVED, name: 'Past', status: ' ARCHIVED ' }],
    papas: [{ id: PAPA, full_name: 'First Papa', program_id: PROGRAM, is_deleted: false }, { id: OTHER_PAPA, full_name: 'Other Papa', program_id: OTHER_PROGRAM, is_deleted: false }],
    memberships: [], assignments: [], users: [user(MEMBER), user(EXECUTIVE, { role: 'vice_captain' }), user(CANDIDATE), user(HIDDEN, { is_directory_hidden: true }), user(INACTIVE, { is_active: false })],
    ...options,
  }
  const calls = [], writes = [], rpcCalls = []
  function from(kind, table) {
    const query = { kind, table, filters: [], action: 'select' }
    function result(single = false) {
      calls.push(query)
      if (query.action !== 'select') {
        writes.push(query)
        return { data: null, error: config.writeError ?? null }
      }
      if (config.failTable === table) return { data: null, error: { message: 'Unavailable' } }
      // Before migration 20261031121000 the removals table does not exist.
      if (table === 'chat_room_removals' && !config.removals) return { data: null, error: { code: '42P01', message: 'relation "public.chat_room_removals" does not exist' } }
      // Before migration 20261225180000 the Music Ministers members table does not exist.
      if (table === 'chat_music_room_members' && !config.musicMembers) return { data: null, error: { code: '42P01', message: 'missing' } }
      const extraTables = { chat_music_room_members: config.musicMembers, chat_room_removals: config.removals, mission_requests: config.missionRequests, mission_responses: config.missionResponses, journeys: config.journeys, journey_duty_officers: config.journeyDutyOfficers, journey_papas: config.journeyPapas, units: config.units, unit_memberships: config.unitMemberships }
      let data = table in extraTables ? extraTables[table] ?? [] : table === 'programs' ? config.programs : table === 'papas' ? config.papas : table === 'users' ? config.users : table === 'current_title_assignments' ? config.assignments : config.memberships
      for (const [op, field, value] of query.filters) {
        data = data.filter(row => op === 'in' ? value.includes(row[field]) : op === 'neq' ? row[field] !== value : op === 'is' ? (row[field] ?? null) === value : op === 'or' ? field(row) : row[field] === value)
      }
      if (query.range) data = data.slice(query.range[0], query.range[1] + 1)
      // Embedded joins (units!inner(...)) keep the whole mock row.
      if (query.columns && query.columns !== '*' && !query.columns.includes('(')) {
        const fields = query.columns.split(',').map(field => field.trim())
        data = data.map(row => Object.fromEntries(fields.filter(field => field in row).map(field => [field, row[field]])))
      }
      return { data: single ? data[0] ?? null : data, error: null }
    }
    return {
      select(columns) { query.columns = columns; return this }, order() { return this }, limit() { return this },
      eq(field, value) { query.filters.push(['eq', field, value]); return this },
      neq(field, value) { query.filters.push(['neq', field, value]); return this },
      is(field, value) { query.filters.push(['is', field, value]); return this },
      in(field, value) { query.filters.push(['in', field, value]); return this },
      // Minimal PostgREST or(): supports the a.eq.x / a.is.null / id.in.(...) forms used by the chat helpers.
      or(expression) {
        const clauses = expression.match(/[a-z_]+\.(?:in\.\([^)]*\)|[a-z]+\.[^,]+)/g) || []
        const test = row => clauses.some(clause => {
          const [, field, op, raw] = clause.match(/^([a-z_]+)\.([a-z]+)\.(.*)$/)
          const value = raw === 'null' ? null : raw === 'false' ? false : raw === 'true' ? true : raw
          if (op === 'in') return raw.slice(1, -1).split(',').includes(row[field])
          if (op === 'is') return (row[field] ?? null) === value
          return row[field] === value
        })
        query.filters.push(['or', test]); return this
      },
      range(start, end) { query.range = [start, end]; return this },
      insert(value) { query.action = 'insert'; query.value = value; return this },
      upsert(value) { query.action = 'upsert'; query.value = value; return this },
      delete() { query.action = 'delete'; return this },
      maybeSingle: async () => result(true),
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject) },
    }
  }
  const db = {
    from: table => from('service', table),
    // Oscar rooms need migration 20261129150000; config.oscarRooms says it is applied.
    // Oscar leads need 20261229160000; config.oscarLeads says that is.
    rpc: async name => (name === 'is_chat_oscar_unit' && config.oscarRooms) || (name === 'is_oscar_lead' && config.oscarLeads) ? { data: true, error: null } : { data: null, error: { code: 'PGRST202', message: 'missing' } },
  }
  const auth = {
    from: table => from('auth', table),
    rpc: async (name, args) => { rpcCalls.push({ name, args }); return { data: config.allowed, error: config.rpcError ? { message: 'Unavailable' } : null } },
  }
  const next = { NextResponse: { json } }
  const server = load('lib/chat-server.ts', {
    'next/server': next, '@/lib/chat-access': access,
    '@/lib/supabase/server': {}, '@/lib/supabase/admin': {}, '@/lib/supabase/error-utils': {},
  })
  const imports = {
    'next/server': next, '@/lib/utils': utils, '@/lib/chat-access': access,
    '@/lib/chat-program-membership': programMembership,
    '@/lib/chat-auto-membership': autoMembership,
    '@/lib/chat-server': {
      ...server,
      getChatCaller: async () => config.callerError
        ? { error: json({ error: 'Denied' }, { status: config.callerError }) }
        : { auth, db, profile: { id: CALLER, role: config.role, has_admin_access: config.hasAdminAccess, team: 'strength' }, canManageMembers: utils.isPlatformAdministrator(config.role, config.hasAdminAccess) },
    },
    '@/lib/presence': { isOfficerOnline: user => user.is_online === true },
    '@/lib/security/rate-limit': { checkRateLimit: async () => ({ success: !config.rateLimited }) },
    '@/lib/unit-access': unitAccess,
  }
  imports['@/lib/chat-oscar-rooms'] = load('lib/chat-oscar-rooms.ts', imports)
  imports['@/lib/chat-music-room'] = load('lib/chat-music-room.ts', imports)
  const rooms = load('app/api/chat/rooms/route.ts', imports)
  const members = load('app/api/chat/room-members/route.ts', imports)
  const request = (body, query = `?programId=${PROGRAM}`) => ({ url: `https://app.test/api/chat/room-members${query}`, json: async () => body })
  return { rooms, members, request, calls, writes, rpcCalls, config }
}

test('scope parsing requires exactly one valid room and rejects orphan Papa or mixed team/program', () => {
  for (const scope of [{}, { papaId: PAPA }, { programId: 'malformed' }, { programId: PROGRAM, papaId: 4 }, { programId: PROGRAM, team: 'strength' }, { team: 'unknown' }, { team: ['strength'] }]) {
    assert.equal(access.parseChatRoomScope(scope), null)
  }
  assert.equal(access.getChatRoomId(access.parseChatRoomScope({ programId: PROGRAM })), `program:${PROGRAM}`)
  assert.equal(access.getChatRoomId(access.parseChatRoomScope({ programId: PROGRAM, papaId: PAPA })), `papa:${PAPA}`)
  assert.equal(access.getChatRoomId(access.parseChatRoomScope({ team: 'strength' })), 'team:strength')
  // Music Ministers is the one room named by a program and a team value together.
  assert.equal(access.getChatRoomId(access.parseChatRoomScope({ programId: PROGRAM, team: 'music_ministers' })), `music:${PROGRAM}`)
  for (const scope of [{ team: 'music_ministers' }, { programId: 'malformed', team: 'music_ministers' }, { programId: PROGRAM, papaId: PAPA, team: 'music_ministers' }]) assert.equal(access.parseChatRoomScope(scope), null)
  assert.equal(access.isChatTeamValue('music_ministers'), false)
  for (const scope of [{ status: 'completed' }, { status: ' Completed ' }, { status: 'archived' }, { status: ' ARCHIVED ' }, { status: 'active', is_archived: true }, { status: 'active', is_deleted: true }]) assert.equal(access.isChatProgramOpen(scope), false)
})

test('a completed programme leaves the chat list with its Papa and Music Ministers rooms, for everyone', async () => {
  for (const role of ['captain', 'tango_oscar']) {
    const ids = async status => {
      const system = app({ role, programs: [{ id: PROGRAM, name: 'Convention', status }], papas: [{ id: PAPA, full_name: 'Papa', program_id: PROGRAM, is_deleted: false }],
        assignments: [{ user_id: CALLER, program_id: PROGRAM, is_active: true }] })
      const result = await system.rooms.GET()
      assert.equal(result.status, 200)
      return plain(result.body.rooms).map(room => room.id)
    }
    const open = await ids('active'), done = await ids('completed')
    assert.ok(open.includes(`program:${PROGRAM}`), role)
    assert.deepEqual(done, open.filter(room => room.startsWith('team:')), role)
  }
  const captain = app({ role: 'captain', programs: [{ id: PROGRAM, name: 'Convention', status: 'completed' }] })
  assert.equal((await captain.members.GET(captain.request({ programId: PROGRAM }))).status, 404)
})

test('only Captain and Vice Captain carry Executive labels while admins can keep any officer role', async () => {
  for (const role of ['captain', 'vice_captain', 'admin', 'dev_admin', 'super_admin', 'head_of_command', 'tango_oscar']) {
    const hasAdminAccess = ['head_of_command', 'tango_oscar'].includes(role)
    const system = app({ role: 'captain', users: [user(EXECUTIVE, { role, has_admin_access: hasAdminAccess })] })
    const result = await system.members.GET(system.request(null))
    assert.equal(result.body.members[0].accessType, ['captain', 'vice_captain'].includes(role) ? 'executive' : 'admin')
    assert.equal(utils.privilegedAccessLabel(role, hasAdminAccess), ['captain', 'vice_captain'].includes(role) ? 'Executive access' : 'Admin')
    assert.equal(utils.isPlatformAdministrator(role, hasAdminAccess), true)
  }
})

test('nullable status and deleted flags agree with database open-room rules', async () => {
  const system = app({ role: 'captain', programs: [{ id: PROGRAM, name: 'Open', status: null }], papas: [{ id: PAPA, full_name: 'Available Papa', program_id: PROGRAM, is_deleted: null }] })
  const response = await system.rooms.GET()
  assert.equal(response.status, 200)
  assert.ok(response.body.rooms.some(room => room.id === `program:${PROGRAM}`))
  assert.ok(response.body.rooms.some(room => room.id === `papa:${PAPA}`))
})

test('active program assignments add only the main room; failed assignment checks never grant rooms', async () => {
  const system = app({ assignments: [
    { user_id: CALLER, program_id: PROGRAM, is_active: true },
    { user_id: CALLER, program_id: OTHER_PROGRAM, is_active: false },
    { user_id: CALLER, program_id: ARCHIVED, is_active: true },
  ] })
  const response = await system.rooms.GET()
  assert.equal(response.status, 200)
  assert.deepEqual(Array.from(response.body.rooms, room => room.id), ['team:strength', `program:${PROGRAM}`])
  const failed = app({ failTable: 'current_title_assignments' })
  assert.equal((await failed.rooms.GET()).status, 503)
})

test('main-room member lists include active assigned officers but Papa lists do not inherit them', async () => {
  const system = app({ role: 'captain', assignments: [
    { user_id: MEMBER, program_id: PROGRAM, is_active: true },
    { user_id: INACTIVE, program_id: PROGRAM, is_active: true },
    { user_id: CANDIDATE, program_id: OTHER_PROGRAM, is_active: true },
  ] })
  const main = await system.members.GET(system.request(null))
  assert.equal(main.status, 200)
  assert.equal(main.body.members.find(member => member.id === MEMBER)?.accessType, 'program')
  assert.equal(main.body.members.some(member => member.id === INACTIVE), false)
  assert.equal(main.body.candidates.some(member => member.id === MEMBER), false)
  assert.equal(main.body.candidates.some(member => member.id === CANDIDATE), true)
  const papa = await system.members.GET(system.request(null, `?programId=${PROGRAM}&papaId=${PAPA}`))
  assert.equal(papa.body.members.some(member => member.id === MEMBER), false)
  assert.equal(papa.body.candidates.some(member => member.id === MEMBER), true)
})

test('inherited main-chat members are managed through program assignments; Papa invitations stay independent', async () => {
  const system = app({ role: 'captain', assignments: [{ user_id: MEMBER, program_id: PROGRAM, is_active: true }] })
  const main = { programId: PROGRAM, papaId: null, userId: MEMBER }
  // Already a member through the assignment: adding is a no-op, not a duplicate invitation.
  assert.equal((await system.members.POST(system.request(main))).status, 200)
  // Before the removals migration an automatic member cannot be removed.
  assert.equal((await system.members.DELETE(system.request(main))).status, 409)
  assert.equal(system.writes.length, 0)
  assert.equal((await system.members.POST(system.request({ ...main, papaId: PAPA }))).status, 200)
  assert.equal(system.writes.length, 1)
  assert.equal(system.writes[0].value.papa_id, PAPA)
})

test('with removals enabled, admins can remove automatic members and the removal overrides the assignment', async () => {
  const system = app({ role: 'captain', removals: [], assignments: [{ user_id: MEMBER, program_id: PROGRAM, is_active: true }] })
  const main = { programId: PROGRAM, papaId: null, userId: MEMBER }
  assert.equal((await system.members.DELETE(system.request(main))).status, 200)
  const removal = system.writes.find(write => write.table === 'chat_room_removals' && write.action === 'insert')
  assert.equal(removal.value.user_id, MEMBER)
  assert.equal(removal.value.papa_id, null)
  // Executives and admins are never removable.
  assert.equal((await system.members.DELETE(system.request({ ...main, userId: EXECUTIVE }))).status, 400)

  system.config.removals = [{ program_id: PROGRAM, papa_id: null, user_id: MEMBER }]
  const listed = await system.members.GET(system.request(null))
  assert.equal(listed.body.canRemoveAutomatic, true)
  assert.equal(listed.body.members.some(member => member.id === MEMBER), false)
  assert.equal(listed.body.candidates.some(member => member.id === MEMBER), true)
  // Removed officers are labelled and listed first so an admin can add them back.
  assert.equal(listed.body.candidates[0].id, MEMBER)
  assert.equal(listed.body.candidates[0].removed, true)
  assert.equal(listed.body.candidates.find(member => member.id === CANDIDATE)?.removed, false)

  // Adding back clears the removal and relies on the assignment again (no duplicate invitation).
  const before = system.writes.length
  assert.equal((await system.members.POST(system.request(main))).status, 200)
  const added = system.writes.slice(before)
  assert.ok(added.some(write => write.table === 'chat_room_removals' && write.action === 'delete'))
  assert.equal(added.some(write => write.table === 'chat_room_memberships'), false)
})

test('with removals enabled, a Papa DO joins its room and is listed as a duty member', async () => {
  const journeys = [{ id: id(50), papa_id: PAPA, program_id: PROGRAM, assigned_duty_officer_id: MEMBER, assigned_do_id: null, is_deleted: false, status: 'cocktail' }]
  const officer = app({ role: 'tango_oscar', removals: [], journeys })
  officer.config.users.push(user(CALLER))
  journeys[0].assigned_duty_officer_id = CALLER
  const rooms = await officer.rooms.GET()
  assert.ok(rooms.body.rooms.some(room => room.kind === 'papa' && room.papaId === PAPA))
  assert.equal(rooms.body.rooms.some(room => room.kind === 'papa' && room.papaId === OTHER_PAPA), false)

  journeys[0].assigned_duty_officer_id = MEMBER
  const admin = app({ role: 'captain', removals: [], journeys })
  const members = await admin.members.GET(admin.request(null, `?programId=${PROGRAM}&papaId=${PAPA}`))
  assert.equal(members.body.members.find(member => member.id === MEMBER)?.accessType, 'duty')
})

test('officers who said they are available are flagged and listed first when adding people', async () => {
  const system = app({
    role: 'captain',
    missionRequests: [{ id: id(60), program_id: PROGRAM }],
    missionResponses: [{ request_id: id(60), user_id: CANDIDATE, response: 'yes' }, { request_id: id(60), user_id: MEMBER, response: 'no' }],
  })
  const result = await system.members.GET(system.request(null))
  assert.equal(result.body.candidates[0].id, CANDIDATE)
  assert.equal(result.body.candidates[0].available, true)
  assert.equal(result.body.candidates.find(member => member.id === MEMBER)?.available, false)
})

test('large program rosters are paged and officer lookups use bounded ID batches', async () => {
  const assignedUsers = [user(CALLER), ...Array.from({ length: 1100 }, (_, i) => user(id(1000 + i)))]
  const assignments = assignedUsers.map(officer => ({ user_id: officer.id, program_id: PROGRAM, is_active: true }))
  for (const role of ['captain', 'tango_oscar']) {
    const system = app({ role, assignments, users: [...assignedUsers, user(EXECUTIVE, { role: 'captain' })] })
    const result = await system.members.GET(system.request(null))
    assert.equal(result.status, 200)
    assert.equal(result.body.members.length, 1102)
    assert.equal(result.body.members.filter(member => member.accessType === 'program').length, 1101)
    assert.equal(system.calls.filter(call => call.table === 'current_title_assignments').length, 3)
    for (const call of system.calls.filter(call => call.table === 'users')) {
      for (const [op, field, ids] of call.filters) if (op === 'in' && field === 'id') assert.ok(ids.length <= 100)
    }
  }
})

test('Executives and officers granted Admin access discover all active rooms without invitations', async () => {
  for (const role of ['captain', 'vice_captain', 'head_of_command', 'tango_oscar']) {
    const api = app({ role, hasAdminAccess: ['head_of_command', 'tango_oscar'].includes(role) })
    const result = await api.rooms.GET()
    assert.equal(result.status, 200)
    assert.equal(result.body.canManageMembers, true)
    assert.deepEqual(Array.from(result.body.rooms, row => row.id).sort(), ['team:strength', 'team:swift', 'team:wisdom', `program:${PROGRAM}`, `program:${OTHER_PROGRAM}`, `papa:${PAPA}`, `papa:${OTHER_PAPA}`].sort())
    assert.equal(api.calls.some(call => call.table === 'chat_room_memberships'), false)
    assert.match(result.headers['Cache-Control'], /private.*no-store/)
  }
})

test('program and Papa invitations grant only the exact invited room, never one another', async () => {
  for (const [memberships, expected] of [
    [[], []],
    [[{ user_id: CALLER, program_id: PROGRAM, papa_id: null }], [`program:${PROGRAM}`]],
    [[{ user_id: CALLER, program_id: PROGRAM, papa_id: PAPA }], [`papa:${PAPA}`]],
    [[{ user_id: CALLER, program_id: PROGRAM, papa_id: OTHER_PAPA }], []],
    [[{ user_id: CALLER, program_id: ARCHIVED, papa_id: null }], []],
    [[{ user_id: MEMBER, program_id: PROGRAM, papa_id: null }], []],
  ]) {
    const api = app({ memberships })
    const result = await api.rooms.GET()
    assert.equal(result.status, 200)
    assert.deepEqual(Array.from(result.body.rooms, row => row.id).sort(), ['team:strength', ...expected].sort())
    assert.equal(api.calls.some(call => /program_assignments|papa_assignments/.test(call.table)), false)
  }
  assert.equal((await app({ failTable: 'chat_room_memberships' }).rooms.GET()).status, 503)
})

test('deleted Papa rooms and archived programs are excluded even for executives', async () => {
  const api = app({ role: 'captain', papas: [{ id: PAPA, program_id: PROGRAM, is_deleted: true }, { id: OTHER_PAPA, program_id: ARCHIVED, is_deleted: false }] })
  const result = await api.rooms.GET()
  assert.equal(result.body.rooms.some(row => row.kind === 'papa' || row.programId === ARCHIVED), false)
})

test('optional archive/delete flags are projected into checks without exposing full program records', async () => {
  for (const flag of ['is_archived', 'is_deleted']) {
    const api = app({ role: 'captain', programs: [{ id: PROGRAM, name: 'Hidden', status: 'active', [flag]: true, confidential_note: 'Server only' }] })
    assert.equal((await api.rooms.GET()).body.rooms.some(room => room.programId === PROGRAM), false)
    assert.equal((await api.members.GET(api.request())).status, 404)
    assert.equal((await api.members.POST(api.request({ programId: PROGRAM, userId: MEMBER }))).status, 404)
    assert.equal(api.writes.length, 0)
  }
  const api = app({ role: 'captain', programs: [{ id: PROGRAM, name: 'Open', status: 'active', confidential_note: 'Server only' }] })
  assert.equal(JSON.stringify((await api.rooms.GET()).body).includes('Server only'), false)
})

test('room-member reads fail closed before service queries when caller lacks exact room access', async () => {
  for (const [options, query, status] of [[{ allowed: false }, `?programId=${PROGRAM}`, 403], [{ rpcError: true }, `?programId=${PROGRAM}`, 503], [{}, `?papaId=${PAPA}`, 400], [{ callerError: 401 }, `?programId=${PROGRAM}`, 401]]) {
    const api = app(options)
    assert.equal((await api.members.GET(api.request(null, query))).status, status)
    assert.equal(api.calls.length, 0)
  }
})

test('ordinary room participants see only exact members and executives, never candidate directory', async () => {
  const api = app({ memberships: [{ program_id: PROGRAM, papa_id: null, user_id: MEMBER }, { program_id: PROGRAM, papa_id: PAPA, user_id: CANDIDATE }] })
  const result = await api.members.GET(api.request())
  assert.deepEqual(Array.from(result.body.members, row => row.id).sort(), [MEMBER, EXECUTIVE].sort())
  assert.equal(result.body.candidates, undefined)
  assert.equal(result.body.canManageMembers, false)
  assert.equal(result.body.members.find(row => row.id === EXECUTIVE).accessType, 'executive')
  assert.equal(api.rpcCalls[0].name, 'can_access_chat_room')
  assert.equal(api.rpcCalls[0].args.target_papa_id, null)
})

test('executive membership management excludes hidden/inactive officers and implicit executives', async () => {
  const api = app({ role: 'vice_captain', memberships: [{ program_id: PROGRAM, papa_id: null, user_id: MEMBER }] })
  const result = await api.members.GET(api.request())
  assert.deepEqual(Array.from(result.body.members, row => row.id).sort(), [MEMBER, EXECUTIVE].sort())
  assert.deepEqual(Array.from(result.body.candidates, row => row.id), [CANDIDATE])
  const teamResult = await api.members.GET(api.request(null, '?team=strength'))
  assert.equal(teamResult.body.canManageMembers, false)
  assert.equal(teamResult.body.candidates, undefined)
})

test('only platform administrators add/remove members and scope validation precedes writes', async () => {
  for (const role of ['tango_oscar', 'command', 'head_of_program', 'head_victor']) {
    for (const action of ['POST', 'DELETE']) {
      const api = app({ role })
      assert.equal((await api.members[action](api.request({ programId: PROGRAM, userId: MEMBER }))).status, 403)
      assert.equal(api.writes.length, 0)
    }
  }
  for (const body of [{ team: 'strength', userId: MEMBER }, { papaId: PAPA, userId: MEMBER }, { programId: PROGRAM, userId: 'bad-id' }, { programId: PROGRAM, userId: EXECUTIVE }, { programId: PROGRAM, userId: HIDDEN }, { programId: PROGRAM, userId: INACTIVE }, { programId: ARCHIVED, userId: MEMBER }, { programId: PROGRAM, papaId: OTHER_PAPA, userId: MEMBER }]) {
    const api = app({ role: 'captain' })
    assert.ok((await api.members.POST(api.request(body))).status >= 400)
    assert.equal(api.writes.length, 0)
  }
})

test('membership mutations run as the caller and preserve exact program/Papa boundaries', async () => {
  for (const papaId of [null, PAPA]) {
    const api = app({ role: 'captain' })
    const body = { programId: PROGRAM, papaId, userId: MEMBER }
    assert.equal((await api.members.POST(api.request(body))).status, 200)
    assert.equal((await api.members.DELETE(api.request(body))).status, 200)
    assert.equal(api.writes.every(write => write.kind === 'auth'), true)
    assert.equal(api.writes[0].value.added_by, CALLER)
    assert.equal(api.writes[0].value.papa_id, papaId)
    assert.equal(api.writes[1].filters.some(([op, key, value]) => op === (papaId ? 'eq' : 'is') && key === 'papa_id' && value === papaId), true)
    assert.equal(api.writes[1].filters.some(([, key, value]) => key === 'program_id' && value === PROGRAM), true)
  }
  assert.equal((await app({ role: 'captain', writeError: { code: '23505' } }).members.POST(app().request({ programId: PROGRAM, userId: MEMBER }))).status, 200)
  assert.equal((await app({ role: 'captain', rateLimited: true }).members.POST(app().request({ programId: PROGRAM, userId: MEMBER }))).status, 429)
})

const plain = value => JSON.parse(JSON.stringify(value))

test('Oscar room scopes: oscar:<unit> is valid, Echo and malformed values are not', () => {
  assert.equal(access.getChatRoomId(access.parseChatRoomScope({ team: 'oscar:alpha' })), 'oscar:alpha')
  assert.equal(access.getChatRoomId(access.parseChatRoomScope({ team: 'oscar:november_den' })), 'oscar:november_den')
  for (const team of ['oscar:echo', 'oscar:', 'oscar:Alpha', 'oscar:a:b', 'oscar:../x']) assert.equal(access.parseChatRoomScope({ team }), null, team)
  assert.equal(access.parseChatRoomScope({ team: 'oscar:alpha', programId: PROGRAM }), null)
})

test('officers see only their own Oscar rooms; executives and admins see every active Oscar except Echo', async () => {
  const unitMemberships = [unitRow(CALLER, 'tango')]
  const officer = app({ oscarRooms: true, units: UNITS, unitMemberships })
  const mine = (await officer.rooms.GET()).body.rooms.filter(room => room.kind === 'oscar')
  assert.deepEqual(plain(mine.map(room => [room.id, room.label, room.team])), [['oscar:tango', 'Tango Oscar', 'oscar:tango']])
  const captain = app({ role: 'captain', oscarRooms: true, units: UNITS, unitMemberships })
  // The caller's own Oscar first, then the rest; Echo and inactive units never.
  assert.deepEqual((await captain.rooms.GET()).body.rooms.filter(room => room.kind === 'oscar').map(room => room.id).join(), 'oscar:tango,oscar:alpha')
  const before = app({ role: 'captain', units: UNITS, unitMemberships })
  assert.equal((await before.rooms.GET()).body.rooms.some(room => room.kind === 'oscar'), false, 'hidden until the migration is applied')
})

test('Oscar members: its members and heads plus every executive; admins only in their own Oscar', async () => {
  const ADMIN_IN = id(20), ADMIN_OUT = id(21), HEAD = id(22), TANGO = id(23)
  const users = [user(MEMBER, { role: 'alpha_oscar' }), user(HEAD, { role: 'head_alpha_oscar' }), user(EXECUTIVE, { role: 'vice_captain' }), user(ADMIN_IN, { role: 'admin' }), user(ADMIN_OUT, { role: 'admin' }), user(TANGO), user(HIDDEN, { is_directory_hidden: true })]
  const unitMemberships = [unitRow(MEMBER, 'alpha'), unitRow(HEAD, 'alpha', 'head'), unitRow(ADMIN_IN, 'alpha'), unitRow(ADMIN_OUT, 'tango'), unitRow(TANGO, 'tango'), unitRow(HIDDEN, 'alpha')]
  for (const role of ['alpha_oscar', 'captain']) {
    const system = app({ role, oscarRooms: true, units: UNITS, unitMemberships, users })
    const result = await system.members.GET(system.request(null, '?team=oscar%3Aalpha'))
    assert.equal(result.status, 200)
    const listed = plain(result.body.members.map(member => [member.id, member.accessType]))
    // Executives, then heads, then everyone else.
    assert.deepEqual(listed.slice(0, 2), [[EXECUTIVE, 'executive'], [HEAD, 'head']], role)
    assert.deepEqual(listed.slice(2).sort(), [[ADMIN_IN, 'admin'], [MEMBER, 'oscar']].sort(), role)
    assert.equal(result.body.canManageMembers, false)
    assert.equal(result.body.candidates, undefined)
    assert.deepEqual(plain(system.rpcCalls[0]), { name: 'can_access_chat_room', args: { target_program_id: null, target_papa_id: null, target_team: 'oscar:alpha' } })
  }
})

// ── Music Ministers: one room for all the music ministers of a program ──
const TOLU = id(40), BOLA = id(41)
const musicPapas = () => [
  { id: PAPA, full_name: 'First Papa', program_id: PROGRAM, is_deleted: false, is_music_minister: false },
  { id: TOLU, full_name: 'Tolu', program_id: PROGRAM, is_deleted: false, is_music_minister: true },
  { id: BOLA, full_name: 'Bola', program_id: PROGRAM, is_deleted: false, is_music_minister: true },
  { id: OTHER_PAPA, full_name: 'Other Papa', program_id: OTHER_PROGRAM, is_deleted: false, is_music_minister: false },
]
const duty = (papaId, officer, extra = {}) => ({ id: id(60), papa_id: papaId, program_id: PROGRAM, assigned_duty_officer_id: officer, assigned_do_id: null, is_deleted: false, status: 'planned', ...extra })
const roomIds = async system => (await system.rooms.GET()).body.rooms.map(room => room.id).filter(room => !room.startsWith('team:'))
const MUSIC = `music:${PROGRAM}`, MUSIC_QUERY = `?programId=${PROGRAM}&team=music_ministers`

test('the music ministers of a program share one room under it, and have no rooms of their own', async () => {
  const captain = app({ role: 'captain', papas: musicPapas(), musicMembers: [], removals: [] })
  assert.deepEqual(plain(await roomIds(captain)), [`program:${PROGRAM}`, MUSIC, `papa:${PAPA}`, `program:${OTHER_PROGRAM}`, `papa:${OTHER_PAPA}`])
  const room = (await captain.rooms.GET()).body.rooms.find(room => room.kind === 'music')
  assert.deepEqual(plain(room), { programId: PROGRAM, papaId: null, team: 'music_ministers', id: MUSIC, kind: 'music', label: 'Music Ministers', programName: 'Current' })
  // The last music minister removed: so is the room.
  const none = app({ role: 'captain', papas: musicPapas().map(papa => ({ ...papa, is_deleted: papa.is_music_minister })), musicMembers: [], removals: [] })
  assert.equal((await roomIds(none)).includes(MUSIC), false)
  // Before the migration nothing changes: everyone still has his own room.
  const before = app({ role: 'captain', papas: musicPapas(), removals: [] })
  assert.deepEqual(plain((await roomIds(before)).slice(0, 4)), [`program:${PROGRAM}`, `papa:${PAPA}`, `papa:${TOLU}`, `papa:${BOLA}`])
})

test('the Music Ministers room is joined by the duty officers of any of them, whoever else is in the program', async () => {
  const see = (journeys, extra = {}) => roomIds(app({ papas: musicPapas(), musicMembers: [], removals: [], journeys, ...extra }))
  assert.deepEqual(plain(await see([duty(BOLA, CALLER)])), [MUSIC])
  assert.deepEqual(plain(await see([duty(PAPA, CALLER)], { journeyPapas: [{ journey_id: id(60), papa_id: TOLU }] })), [MUSIC, `papa:${PAPA}`], 'riding with another Papa counts')
  assert.deepEqual(plain(await see([duty(PAPA, CALLER)])), [`papa:${PAPA}`])
  assert.deepEqual(plain(await see([duty(BOLA, CALLER, { status: 'cancelled' })])), [])
  assert.deepEqual(plain(await see([], { assignments: [{ program_id: PROGRAM, user_id: CALLER, is_active: true }] })), [`program:${PROGRAM}`])
  // An administrator's choice wins, either way, for that program only.
  const choice = allowed => [{ program_id: PROGRAM, user_id: CALLER, allowed }]
  assert.deepEqual(plain(await see([duty(BOLA, CALLER)], { musicMembers: choice(false) })), [])
  assert.deepEqual(plain(await see([], { musicMembers: choice(true) })), [MUSIC])
  assert.deepEqual(plain(await see([], { musicMembers: [{ program_id: OTHER_PROGRAM, user_id: CALLER, allowed: true }] })), [], 'no music ministers there, no room')
})

test('Music Ministers members: duty officers, those added, the executives, and nobody removed', async () => {
  const options = { role: 'captain', papas: musicPapas(), removals: [], journeys: [duty(TOLU, MEMBER), { ...duty(BOLA, INACTIVE), id: id(61) }], musicMembers: [{ program_id: PROGRAM, user_id: CANDIDATE, allowed: true }] }
  const list = async extra => { const system = app({ ...options, ...extra }); const { status, body } = await system.members.GET(system.request(null, MUSIC_QUERY)); assert.equal(status, 200); return { system, body, levels: Object.fromEntries(body.members.map(member => [member.id, member.accessType])) } }
  const { system, body, levels } = await list({})
  assert.deepEqual(plain(system.rpcCalls[0].args), { target_program_id: PROGRAM, target_papa_id: null, target_team: 'music_ministers' })
  assert.deepEqual(Object.keys(levels).sort(), [MEMBER, EXECUTIVE, CANDIDATE].sort(), 'not the whole of Team Strength')
  assert.equal(levels[MEMBER], 'duty'); assert.equal(levels[EXECUTIVE], 'executive')
  assert.equal(body.canManageMembers, true); assert.equal(body.canRemoveAutomatic, true)
  const removed = await list({ musicMembers: [{ program_id: PROGRAM, user_id: MEMBER, allowed: false }] })
  assert.deepEqual(Object.keys(removed.levels), [EXECUTIVE])
  assert.ok(removed.body.candidates.some(officer => officer.id === MEMBER), 'who can be added back')
  const officer = await list({ role: 'tango_oscar' })
  assert.equal(officer.body.canManageMembers, false); assert.equal(officer.body.candidates, undefined)
  assert.deepEqual(Object.keys(officer.levels).sort(), [MEMBER, EXECUTIVE, CANDIDATE].sort())
})

test('adding and removing Music Ministers members writes that room only', async () => {
  const act = async (method, userId, extra = {}) => {
    const system = app({ role: 'captain', papas: musicPapas(), removals: [], musicMembers: [], journeys: [duty(TOLU, MEMBER)], ...extra })
    const response = await system.members[method](system.request({ programId: PROGRAM, team: 'music_ministers', userId }))
    return { status: response.status, writes: system.writes }
  }
  for (const [method, allowed] of [['POST', true], ['DELETE', false]]) {
    const { status, writes } = await act(method, CANDIDATE)
    assert.equal(status, 200); assert.equal(writes.length, 1)
    assert.deepEqual([writes[0].table, writes[0].action, writes[0].value.program_id, writes[0].value.user_id, writes[0].value.allowed, writes[0].value.changed_by], ['chat_music_room_members', 'upsert', PROGRAM, CANDIDATE, allowed, CALLER])
  }
  // A duty officer added back is in because of the duty, not for good.
  const back = await act('POST', MEMBER)
  assert.deepEqual([back.writes.length, back.writes[0].action], [1, 'delete'])
  assert.deepEqual(plain(back.writes[0].filters), [['eq', 'program_id', PROGRAM], ['eq', 'user_id', MEMBER]])
  const refused = await act('POST', CANDIDATE, { role: 'tango_oscar' })
  assert.equal(refused.status, 403); assert.equal(refused.writes.length, 0)
  const empty = await act('POST', CANDIDATE, { papas: musicPapas().filter(papa => !papa.is_music_minister) })
  assert.equal(empty.status, 404); assert.equal(empty.writes.length, 0)
})

// ── Every Oscar's Team Lead and Sub-Team Leads are in every room ──
test('a Team Lead or Sub-Team Lead sees every room, less those they were removed from', async () => {
  const base = { oscarRooms: true, oscarLeads: true, units: UNITS, papas: musicPapas(), musicMembers: [], removals: [] }
  const list = async extra => (await app({ ...base, ...extra }).rooms.GET()).body
  const everything = (await list({ role: 'captain', unitMemberships: [unitRow(CALLER, 'tango')] })).rooms.map(room => room.id)
  for (const level of ['head', 'sub_lead']) {
    const body = await list({ unitMemberships: [unitRow(CALLER, 'tango', level)] })
    assert.deepEqual(plain(body.rooms.map(room => room.id)), plain(everything), level)
    assert.equal(body.canManageMembers, false, 'in the rooms, not in charge of them')
  }
  const own = [`team:strength`, 'oscar:tango']
  assert.deepEqual(plain((await list({ unitMemberships: [unitRow(CALLER, 'tango')] })).rooms.map(room => room.id)), own, 'a member is not')
  assert.deepEqual(plain((await list({ unitMemberships: [unitRow(CALLER, 'echo', 'head')] })).rooms.map(room => room.id)), ['team:strength'], 'nor is an Echo head')
  assert.deepEqual(plain((await list({ oscarLeads: false, unitMemberships: [unitRow(CALLER, 'tango', 'head')] })).rooms.map(room => room.id)), own, 'nothing the database would refuse')
  const removals = [{ user_id: CALLER, program_id: PROGRAM, papa_id: null }, { user_id: CALLER, program_id: OTHER_PROGRAM, papa_id: OTHER_PAPA }]
  const left = await list({ unitMemberships: [unitRow(CALLER, 'tango', 'head')], removals, musicMembers: [{ program_id: PROGRAM, user_id: CALLER, allowed: false }] })
  assert.deepEqual(plain(left.rooms.filter(room => room.programId).map(room => room.id)), [`papa:${PAPA}`, `program:${OTHER_PROGRAM}`])
})

test('leads are listed in every room and an admin can take them out and put them back', async () => {
  const LEAD = id(30), SUB = id(31)
  const options = { role: 'captain', oscarRooms: true, oscarLeads: true, units: UNITS, papas: musicPapas(), musicMembers: [], removals: [],
    users: [user(MEMBER, { role: 'alpha_oscar', team: 'wisdom' }), user(LEAD, { role: 'head_tango_oscar' }), user(SUB, { team: null })],
    unitMemberships: [unitRow(MEMBER, 'alpha'), unitRow(LEAD, 'tango', 'head'), unitRow(SUB, 'alpha', 'sub_lead')] }
  const types = async (query, extra = {}) => { const system = app({ ...options, ...extra }); const { status, body } = await system.members.GET(system.request(null, query)); assert.equal(status, 200); return Object.fromEntries(body.members.map(member => [member.id, member.accessType])) }
  for (const query of [`?programId=${PROGRAM}`, `?programId=${PROGRAM}&papaId=${PAPA}`, MUSIC_QUERY]) assert.deepEqual(await types(query), { [LEAD]: 'lead', [SUB]: 'lead' }, query)
  assert.deepEqual(await types('?team=wisdom'), { [MEMBER]: 'team', [LEAD]: 'lead', [SUB]: 'lead' })
  assert.deepEqual(await types('?team=oscar%3Aalpha'), { [MEMBER]: 'oscar', [SUB]: 'oscar', [LEAD]: 'lead' })
  assert.deepEqual(await types(`?programId=${PROGRAM}`, { removals: [{ user_id: LEAD, program_id: PROGRAM, papa_id: null }] }), { [SUB]: 'lead' })
  const act = async (method, body) => { const system = app(options); const { status } = await system.members[method](system.request({ programId: PROGRAM, userId: LEAD, ...body })); assert.equal(status, 200); return system.writes.map(write => [write.table, write.action]) }
  for (const papaId of [undefined, PAPA]) {
    assert.ok((await act('DELETE', { papaId })).some(([table, action]) => table === 'chat_room_removals' && action !== 'delete'))
    const back = await act('POST', { papaId })
    assert.ok(back.some(([table, action]) => table === 'chat_room_removals' && action === 'delete'))
    assert.ok(!back.some(([table, action]) => table === 'chat_room_memberships' && action !== 'delete'), 'no invitation outlives their role')
  }
  assert.deepEqual(await act('POST', { team: 'music_ministers' }), [['chat_music_room_members', 'delete']])
})
