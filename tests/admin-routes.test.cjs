// The admin and officer API routes: a refused or failed database call must
// never lose data, skip a check or read as "nothing there".
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModule } = require('./command-dom.cjs')

class Json { constructor(body, init) { this.body = body; this.status = init?.status ?? 200 } static json(body, init) { return new Json(body, init) } }

/** Every request, in order, answered by `answer({ table, op, filters, values })`. */
function database(answer) {
  const log = []
  const from = table => {
    const query = { table, op: 'select', filters: [], values: null }
    const chain = new Proxy({}, {
      get(_, name) {
        if (name === 'then') return (ok, fail) => Promise.resolve().then(() => { log.push(query); return answer(query) ?? { data: null, error: null } }).then(ok, fail)
        return (...args) => {
          if (['update', 'delete', 'insert'].includes(name)) { query.op = name; query.values = args[0] ?? null }
          else query.filters.push([name, ...args])
          return chain
        }
      },
    })
    return chain
  }
  return { log, from }
}

const quiet = { log() {}, warn() {}, error() {} }

function deleteRoute({ answer, authDelete = async () => ({ error: null }) }) {
  const caller = database(() => ({ data: { role: 'admin', has_admin_access: true, oscar: null }, error: null }))
  const admin = database(answer)
  const authDeletes = []
  const { DELETE } = loadModule('app/api/admin/delete-user/route.ts', {
    globals: { console: quiet },
    mocks: {
      'next/server': { NextResponse: Json },
      'next/headers': { cookies: async () => ({ get() {}, set() {} }) },
      '@supabase/ssr': { createServerClient: () => ({ from: caller.from, auth: { getUser: async () => ({ data: { user: { id: 'boss', email: 'boss@x.test' } } }) } }) },
      '@supabase/supabase-js': { createClient: () => ({ from: admin.from, auth: { admin: { deleteUser: async id => { authDeletes.push(id); return authDelete(id) } } } }) },
      '@/lib/security/rate-limit': { checkRateLimit: async () => ({ success: true }) },
    },
  })
  return { run: () => DELETE({ url: 'https://tcnp.example/api/admin/delete-user?id=target' }), log: admin.log, authDeletes }
}
const target = { email: 'ada@x.test', full_name: 'Ada', role: 'delta_oscar', has_admin_access: false, oscar: null, is_directory_hidden: false }

test('a refused profile delete loses nothing: no message, duty or title is removed first', async () => {
  const route = deleteRoute({ answer: query => {
    if (query.table === 'users' && query.op === 'select') return { data: target, error: null }
    if (query.table === 'users' && query.op === 'delete') return { data: null, error: { code: '23503', message: 'update or delete on table "users" violates foreign key constraint "meetings_host_id_fkey" on table "meetings"', details: 'Key (id)=(target) is still referenced from table "meetings".' } }
  } })
  const answer = await route.run()
  assert.equal(answer.status, 409)
  assert.match(answer.body.error, /Deactivate the officer instead/)
  assert.deepEqual(route.log.filter(query => query.op !== 'select').map(query => `${query.op} ${query.table}`), ['delete users'])
  assert.deepEqual(route.authDeletes, [])
})

for (const [why, refusal] of [
  ['still refers to them', { code: '23503', message: 'update or delete on table "users" violates foreign key constraint "chat_messages_sender_id_fkey" on table "chat_messages"', details: 'Key (id)=(target) is still referenced from table "chat_messages".' }],
  ['may not lose its sender', { code: '23502', message: 'null value in column "sender_id" of relation "chat_messages" violates not-null constraint' }],
]) test(`only the table that ${why} is cleared before trying again`, async () => {
  let tries = 0
  const route = deleteRoute({ answer: query => {
    if (query.table === 'users' && query.op === 'select') return { data: target, error: null }
    if (query.table === 'users' && query.op === 'delete' && ++tries === 1) {
      return { data: null, error: refusal }
    }
  } })
  const answer = await route.run()
  assert.equal(answer.status, 200)
  const writes = route.log.filter(query => query.op !== 'select').map(query => `${query.op} ${query.table}`)
  assert.deepEqual(writes.slice(0, 3), ['delete users', 'delete chat_messages', 'delete users'])
  assert.deepEqual(route.authDeletes, ['target'])
  const audit = route.log.find(query => query.table === 'audit_logs')
  assert.equal(audit.values.target_type, 'users')
})

test('another column of a known table holding the officer never costs them their own rows', async () => {
  const route = deleteRoute({ answer: query => {
    if (query.table === 'users' && query.op === 'select') return { data: target, error: null }
    if (query.table === 'users' && query.op === 'delete') return { data: null, error: { code: '23503', message: 'update or delete on table "users" violates foreign key constraint "chat_messages_flagged_by_fkey" on table "chat_messages"', details: 'Key (id)=(target) is still referenced from table "chat_messages".' } }
  } })
  const answer = await route.run()
  assert.equal(answer.status, 409)
  assert.deepEqual(route.log.filter(query => query.op !== 'select').map(query => `${query.op} ${query.table}`), ['delete users'], 'their messages are kept')
})

test('a link that only names the officer is emptied, not deleted', async () => {
  let tries = 0
  const route = deleteRoute({ answer: query => {
    if (query.table === 'users' && query.op === 'select') return { data: target, error: null }
    if (query.table === 'users' && query.op === 'delete' && ++tries === 1) return { data: null, error: { code: '23503', message: 'update or delete on table "users" violates foreign key constraint "title_assignments_assigned_by_fkey" on table "title_assignments"' } }
  } })
  assert.equal((await route.run()).status, 200)
  const writes = route.log.filter(query => query.op !== 'select')
  assert.deepEqual(writes.slice(0, 3).map(query => `${query.op} ${query.table}`), ['delete users', 'update title_assignments', 'delete users'])
  assert.deepEqual(writes[1].values, { assigned_by: null })
})

test('when that one table cannot be cleared the delete stops there', async () => {
  const route = deleteRoute({ answer: query => {
    if (query.table === 'users' && query.op === 'select') return { data: target, error: null }
    if (query.table === 'users' && query.op === 'delete') return { data: null, error: { code: '23503', message: 'update or delete on table "users" violates foreign key constraint "chat_messages_sender_id_fkey" on table "chat_messages"' } }
    if (query.table === 'chat_messages') return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
  } })
  const answer = await route.run()
  assert.equal(answer.status, 500)
  assert.equal(route.log.filter(query => query.op === 'delete').length, 2)
  assert.deepEqual(route.authDeletes, [])
})

test('a failed read of the officer stops the delete; it used to skip the owner and rank checks', async () => {
  const route = deleteRoute({ answer: query => (query.table === 'users' && query.op === 'select' ? { data: null, error: { code: '', message: 'fetch failed' } } : undefined) })
  const answer = await route.run()
  assert.equal(answer.status, 503)
  assert.ok(route.log.every(query => query.op === 'select'))
  assert.deepEqual(route.authDeletes, [])
})

for (const [name, action] of [['approve', 'password_reset_approved'], ['reject', 'password_reset_rejected']]) {
  test(`password reset ${name}: the audit entry carries target_type, which the table requires`, async () => {
    const request = { id: 'r1', user_id: 'ada', email: 'ada@x.test', status: 'pending', expires_at: '2999-01-01T00:00:00Z', reset_token: 'x' }
    const users = { id: 'boss', email: 'boss@x.test', role: 'super_admin', has_admin_access: true, activation_status: 'active', is_active: true, full_name: 'Boss' }
    const db = database(query => {
      if (query.table === 'users') return { data: query.filters.some(([, , id]) => id === 'ada') ? { ...users, id: 'ada', role: 'viewer', has_admin_access: false, email: 'ada@x.test' } : users, error: null }
      if (query.table === 'password_reset_requests') return { data: query.op === 'select' ? request : [{ ...request }], error: null }
    })
    const channel = { send: async () => {}, on: () => channel, subscribe: run => { run?.('SUBSCRIBED'); return channel } }
    const client = { from: db.from, channel: () => channel, removeChannel: async () => {}, auth: { getUser: async () => ({ data: { user: { id: 'boss', email: 'boss@x.test' } } }) } }
    const { POST } = loadModule(`app/api/admin/password-resets/${name}/route.ts`, {
      globals: { console: quiet },
      mocks: {
        'next/server': { NextResponse: Json },
        '@/lib/supabase/server': { createClient: async () => client },
        '@/lib/supabase/admin': { createAdminClient: () => client },
        '@/lib/security/rate-limit': { checkRateLimit: async () => ({ success: true }) },
      },
    })
    const answer = await POST({ url: 'https://tcnp.example/x', headers: new Headers(), json: async () => ({ requestId: 'r1' }) })
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    const audit = db.log.find(query => query.table === 'audit_logs')
    assert.equal(audit.values.action, action)
    assert.equal(audit.values.target_type, 'users')
    assert.equal(audit.values.target_id, 'ada')
  })
}

test('participation names a source that failed, and stays quiet about one that does not exist yet', async () => {
  const failing = { journeys: { code: '57014', message: 'statement timeout' }, unit_programme_grants: { code: '42P01', message: 'missing' } }
  const db = database(query => {
    if (query.table === 'users') {
      return query.filters.some(([name]) => name === 'maybeSingle' || name === 'single')
        ? { data: { role: 'admin', has_admin_access: true, activation_status: 'active', is_active: true }, error: null }
        : { data: [], error: null }
    }
    if (query.filters.some(([, column]) => column === 'is_test')) return { data: [], error: null }
    if (query.table === 'programs') return { data: [{ id: 'p1', name: 'WOFBEC', status: 'active', start_date: '2027-01-02', end_date: '2027-01-05' }], error: null }
    return failing[query.table] ? { data: null, error: failing[query.table] } : { data: [], error: null }
  })
  const client = { from: db.from, auth: { getUser: async () => ({ data: { user: { id: 'boss' } } }) } }
  const { GET } = loadModule('app/api/officers/participation/route.ts', {
    globals: { console: quiet },
    mocks: {
      'next/server': { NextResponse: Json },
      '@/lib/supabase/server': { createClient: async () => client },
      '@/lib/supabase/admin': { createAdminClient: () => client },
    },
  })
  const answer = await GET({ url: 'https://tcnp.example/api/officers/participation' })
  assert.equal(answer.status, 200, JSON.stringify(answer.body))
  assert.deepEqual(answer.body.incomplete, ['duty officer work'])
})

test('an unanswered sign-in check is told apart from being signed out', () => {
  const { authUnanswered } = loadModule('components/officers/auth-unanswered.ts')
  assert.equal(authUnanswered(null, { name: 'AuthSessionMissingError', status: 400 }), false)
  assert.equal(authUnanswered(null, { name: 'AuthApiError', status: 403 }), false, 'an expired session is an answer')
  assert.equal(authUnanswered(null, { name: 'AuthRetryableFetchError', status: 0 }), true)
  assert.equal(authUnanswered(null, { name: 'AuthRetryableFetchError', status: 503 }), true)
  assert.equal(authUnanswered({ id: 'a' }, null), false)
})

test('Officers and Approvals offer another try when the access read fails, and still turn away a real no', async () => {
  for (const [file, props] of [['officers', 'OfficersClient'], ['approvals', 'ApprovalsClient']]) {
    const open = async caller => {
      const db = database(query => (query.table === 'users' && query.filters.some(([name]) => name === 'maybeSingle') ? caller : { data: [], error: null }))
      const { default: Page } = loadModule(`app/(dashboard)/${file}/page.tsx`, {
        globals: { console: quiet },
        mocks: {
          'next/navigation': { redirect: to => { throw new Error(`redirect ${to}`) } },
          '@/lib/supabase/server': { createClient: async () => ({ from: db.from, auth: { getUser: async () => ({ data: { user: { id: 'me', email: 'me@x.test' } }, error: null }) } }) },
          '@/lib/supabase/admin': { createAdminClient: () => ({ from: db.from }) },
          '@/components/officers/AccessUnconfirmed': { AccessUnconfirmed: function AccessUnconfirmed() { return null } },
          '@/components/officers/OfficerParticipationPage': { OfficerParticipationPage: () => null },
          [`./${props}`]: { __esModule: true, default: () => null },
        },
      })
      return Page({}).then(node => node.type.name, error => error.message)
    }
    assert.equal(await open({ data: null, error: { message: 'fetch failed' } }), 'AccessUnconfirmed', file)
    assert.equal(await open({ data: { role: 'viewer', has_admin_access: false, activation_status: 'active', is_active: true }, error: null }), 'redirect /dashboard', file)
  }
})
