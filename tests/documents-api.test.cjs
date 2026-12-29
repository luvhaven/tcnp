const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { loadTs, ooxml, samples } = require('./helpers/documents.cjs')

const ORIGIN = 'https://tcnp.example'
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADA, BEN, ADMIN, DORMANT, HOP, OFFICER] = [1, 2, 3, 4, 5, 6].map(uuid)
const PROGRAM = uuid(50)
const OTHER_PROGRAM = uuid(52)
const ROOM = { programId: PROGRAM }
const MB = 1024 * 1024

/**
 * The real routes over an in-memory database and bucket. The database here
 * deliberately applies no row-level security, so these tests prove the routes
 * check permission themselves. RLS is tested in documents-postgres.test.cjs.
 */
function setup() {
  const state = { user: null, documents: [], files: new Map(), audit: [], hits: new Map(), after: [], storageDown: false, chunksRead: 0, members: new Set([ADA, BEN, DORMANT, HOP, OFFICER]), messages: new Map() }
  const users = [
    { id: ADA, role: 'captain', full_name: 'Ada' }, { id: BEN, role: 'tango_oscar', has_admin_access: true, full_name: 'Ben' },
    { id: ADMIN, role: 'admin', full_name: 'Admin' }, { id: DORMANT, role: 'admin', is_active: false },
    { id: HOP, role: 'alpha_oscar', full_name: 'Hope' }, { id: OFFICER, role: 'alpha_oscar', full_name: 'Ordinary' },
  ].map(user => ({ has_admin_access: false, activation_status: 'active', is_active: true, ...user }))
  const tables = { users, chat_documents: state.documents, audit_logs: state.audit }

  function from(table) {
    const filters = []
    let patch = null, remove = false
    const run = () => {
      const rows = tables[table].filter(row => filters.every(match => match(row)))
      if (patch) rows.forEach(row => Object.assign(row, patch))
      if (remove) rows.forEach(row => tables[table].splice(tables[table].indexOf(row), 1))
      return rows.map(row => ({ ...row, owner: users.find(user => user.id === row.owner_id) ?? null }))
    }
    const where = match => { filters.push(match); return query }
    const query = {
      select: () => query, order: () => query, limit: () => query,
      eq: (key, value) => where(row => row[key] === value),
      is: (key, value) => where(row => (row[key] ?? null) === value),
      not: (key, _op, value) => where(row => (row[key] ?? null) !== value),
      in: (key, values) => where(row => values.includes(row[key])),
      // Only the clean-up query uses or().
      or: text => {
        const before = text.match(/created_at\.lt\.([^)]+)\)/)[1]
        return where(row => row.deleted_at || (!row.message_id && row.created_at < before))
      },
      update: value => { patch = value; return query },
      delete: () => { remove = true; return query },
      insert: async value => { tables[table].push(value); return { error: null } },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: run(), error: null }).then(resolve, reject),
    }
    return query
  }

  const bucket = {
    download: key => ({
      asStream: async () => {
        const bytes = state.files.get(key)
        if (!bytes || state.storageDown) return { data: null, error: new Error('unavailable') }
        let at = 0
        return { error: null, data: new ReadableStream({ pull(controller) {
          if (at >= bytes.length) return controller.close()
          state.chunksRead += 1
          controller.enqueue(new Uint8Array(bytes.subarray(at, at += 64 * 1024)))
        } }) }
      },
    }),
    remove: async keys => {
      if (state.storageDown) return { error: new Error('storage down') }
      keys.forEach(key => state.files.delete(key))
      return { error: null }
    },
  }
  const admin = {
    from,
    storage: { from: name => { assert.equal(name, 'chat-documents'); return bucket } },
    rpc: async (name, args) => {
      if (name === 'rate_limit_hit') {
        const hits = (state.hits.get(args.p_key) ?? 0) + 1
        state.hits.set(args.p_key, hits)
        return { data: [{ allowed: hits <= args.p_limit, remaining: Math.max(args.p_limit - hits, 0) }] }
      }
      assert.equal(name, 'reserve_chat_document')
      const used = state.documents.filter(row => row.owner_id === args.p_owner && !row.deleted_at).reduce((sum, row) => sum + row.size_bytes, 0)
      if (used + args.p_size > 100 * MB) return { data: null, error: { hint: 'quota' } }
      const row = {
        id: randomUUID(), owner_id: args.p_owner, original_name: args.p_name, storage_key: `uploads/${args.p_owner}/${randomUUID()}`,
        mime_type: args.p_mime, size_bytes: args.p_size, status: 'pending', verified_at: null, deleted_at: null, message_id: null,
        program_id: args.p_program, papa_id: args.p_papa, team: args.p_team, created_at: new Date().toISOString(),
      }
      state.documents.push(row)
      return { data: [{ document_id: row.id, document_key: row.storage_key }], error: null }
    },
  }
  const session = {
    from,
    rpc: async (name, args) => {
      if (name === 'can_access_chat_room') return { data: (args.target_program_id === PROGRAM || args.target_program_id === OTHER_PROGRAM || args.target_team === 'swift') && state.members.has(state.user), error: null }
      if (name === 'is_programme_head') return { data: state.user === HOP && args.target_program === PROGRAM, error: null }
      assert.equal(name, 'can_access_chat_message')
      const readers = state.messages.get(args.target_message_id)
      return { data: Boolean(readers) && state.members.has(state.user) && (readers === 'everyone' || readers.includes(state.user)), error: null }
    },
    auth: { getUser: async () => ({ data: { user: state.user ? { id: state.user } : null }, error: null }) },
  }
  const stubs = {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) }, after: work => { state.after.push(work) } },
    '@/lib/supabase/server': { createClient: async () => session },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/monitoring/report-server-error': { reportServerError: () => {} },
  }
  const cache = new Map()
  const load = file => loadTs(`app/api/documents${file}/route.ts`, stubs, cache)
  const routes = { root: load(''), one: load('/[id]'), verify: load('/[id]/verify'), download: load('/[id]/download') }

  const request = (method, path = '', body, origin = ORIGIN) => new Request(`${ORIGIN}/api/documents${path}`, {
    method, headers: { ...(origin ? { origin } : {}), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  })
  const on = id => ({ params: Promise.resolve({ id }) })
  const api = {
    reserve: (files, origin, room = ROOM) => routes.root.POST(request('POST', '', { files, room }, origin)),
    verify: (id, origin) => routes.verify.POST(request('POST', `/${id}/verify`, undefined, origin), on(id)),
    download: id => routes.download.GET(request('GET', `/${id}/download`), on(id)),
    remove: (id, origin) => routes.one.DELETE(request('DELETE', `/${id}`, undefined, origin), on(id)),
    /** Reserve, store the bytes as the browser would, verify. */
    async upload(name, bytes, declared = bytes.length) {
      const reserved = await api.reserve([{ name, size: declared }])
      const [result] = (await reserved.json()).results
      if (!result.ok) return { status: 422, error: result.error }
      state.files.set(result.storageKey, bytes)
      const response = await api.verify(result.id)
      return { status: response.status, id: result.id, key: result.storageKey, ...(await response.json()) }
    },
    /** What the database does when a message carrying the document is sent, and removed. */
    send(id, readers = 'everyone') {
      const messageId = randomUUID()
      state.messages.set(messageId, readers)
      state.documents.find(row => row.id === id).message_id = messageId
      return messageId
    },
    removeMessage(messageId) {
      state.messages.delete(messageId)
      state.documents.filter(row => row.message_id === messageId).forEach(row => { row.deleted_at = new Date().toISOString() })
    },
    async flush() { for (const work of state.after.splice(0)) await work() },
  }
  return { state, api }
}

const quiet = t => { for (const level of ['info', 'warn']) t.mock.method(console, level, () => {}) }

test('1. a valid PDF, DOCX, XLSX and TXT upload successfully', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  for (const type of ['pdf', 'docx', 'xlsx', 'txt']) {
    const result = await api.upload(`file.${type}`, samples[type])
    assert.equal(result.status, 200, type)
    assert.equal(result.document.status, 'clean')
    assert.match(result.key, new RegExp(`^uploads/${ADA}/[0-9a-f-]{36}$`))
  }
  assert.equal(state.documents.length, 4)
  assert.deepEqual(Object.keys((await api.upload('b.pdf', samples.pdf)).document).sort(), ['id', 'mime', 'name', 'size', 'status'])
})

test('2. an .exe renamed to .pdf is refused and its file is deleted', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const result = await api.upload('invoice.pdf', samples.exe)
  assert.equal(result.status, 422)
  assert.match(result.error, /doesn't match/)
  assert.equal(state.files.size, 0)
  assert.equal(state.documents.length, 0)
  const entry = state.audit.at(-1)
  assert.equal(entry.action, 'document_rejected')
  assert.equal(entry.metadata.reason, 'content')
  assert.doesNotMatch(JSON.stringify(entry), /invoice/)
})

test('3. report.pdf.exe, .docm, .html and .svg are refused before anything is stored', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  for (const name of ['report.pdf.exe', 'report.docm', 'page.html', 'logo.svg']) {
    assert.deepEqual(await api.upload(name, samples.pdf), { status: 422, error: 'File type not allowed' }, name)
  }
  // A .docm renamed to .docx.
  const renamed = await api.upload('report.docx', ooxml('docx', { type: 'application/vnd.ms-word.document.macroEnabled.main+xml' }))
  assert.equal(renamed.status, 422)
  assert.match(renamed.error, /macros/)
  assert.equal(state.files.size, 0)
})

test('4. an oversized file is refused, and the server stops reading it early', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const big = Buffer.concat([samples.pdf, Buffer.alloc(8 * MB, 0x20)])
  assert.equal((await api.upload('big.pdf', samples.pdf, 10 * MB + 1)).error, 'File too large (max 10 MB)')
  // Declared small, sent big: reading ends soon after the declared size.
  const lied = await api.upload('big.pdf', big, 1000)
  assert.equal(lied.status, 422)
  assert.equal(lied.error, 'File too large (max 10 MB)')
  assert.ok(state.chunksRead <= 3, `read ${state.chunksRead} of ${Math.ceil(big.length / 65536)} chunks`)
  assert.equal(state.files.size, 0)
  assert.equal((await api.reserve(Array(6).fill({ name: 'a.pdf', size: 10 }))).status, 400)
})

test('5. an empty file is refused', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  assert.equal((await api.upload('empty.pdf', Buffer.alloc(0))).error, 'This file is empty')
  assert.equal((await api.upload('empty.pdf', Buffer.alloc(0), 10)).error, 'This file is empty')
  assert.equal(state.documents.length, 0)
})

test('6. nothing works signed out, with a deactivated account, or from another site', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const { id } = await api.upload('mine.pdf', samples.pdf)
  for (const [user, status] of [[null, 401], [DORMANT, 403]]) {
    state.user = user
    for (const response of [await api.reserve([{ name: 'a.pdf', size: 10 }]), await api.verify(id), await api.download(id), await api.remove(id)]) {
      assert.equal(response.status, status)
    }
  }
  state.user = ADA
  for (const origin of ['https://attacker.example', null]) {
    assert.equal((await api.reserve([{ name: 'a.pdf', size: 10 }], origin)).status, 403)
    assert.equal((await api.verify(id, origin)).status, 403)
    assert.equal((await api.remove(id, origin)).status, 403)
  }
  assert.equal(state.documents.length, 1)
})

test("7. officer B cannot download, check or withdraw officer A's document unless it was sent to them", async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const { id, key } = await api.upload('private.pdf', samples.pdf)
  const refusedFor = async user => {
    state.user = user
    for (const response of [await api.download(id), await api.verify(id), await api.remove(id)]) {
      assert.equal(response.status, 404)
      assert.doesNotMatch(await response.text(), /private/)
    }
    assert.equal(state.files.has(key), true)
  }
  // Not sent yet: nobody else, not even an admin or someone in the room.
  await refusedFor(BEN)
  await refusedFor(ADMIN)

  // Sent as a restricted message Ben is not named in.
  const restricted = api.send(id, [ADA])
  await refusedFor(BEN)
  // Sent to the room: Ben can download it, but not withdraw it.
  state.messages.set(restricted, 'everyone')
  state.user = BEN
  assert.equal((await api.download(id)).status, 200)
  assert.equal((await api.remove(id)).status, 404)
  // Removed from the room: no longer.
  state.members.delete(BEN)
  await refusedFor(BEN)
})

test('documents can only be uploaded for a chat the officer can open', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADMIN
  assert.equal((await api.reserve([{ name: 'a.pdf', size: 10 }])).status, 403)
  state.user = ADA
  assert.equal((await api.reserve([{ name: 'a.pdf', size: 10 }], ORIGIN, { programId: uuid(51) })).status, 403)
  assert.equal((await api.reserve([{ name: 'a.pdf', size: 10 }], ORIGIN, {})).status, 403)
  assert.equal((await api.reserve([{ name: 'a.pdf', size: 10 }], ORIGIN, null)).status, 400)
  assert.equal(state.documents.length, 0)
})

test('only admins, HOPs and executives can send documents; everyone in the chat can open them', async t => {
  quiet(t)
  const { state, api } = setup()
  const file = [{ name: 'a.pdf', size: 10 }]
  const attempt = async (user, room) => { state.user = user; return (await api.reserve(file, ORIGIN, room)).status }

  // An ordinary officer, in a chat they are in.
  state.user = OFFICER
  const refused = await api.reserve(file)
  assert.equal(refused.status, 403)
  assert.equal((await refused.json()).error, 'Only admins, HOPs and executives can send documents')
  assert.equal(await attempt(OFFICER, { team: 'swift' }), 403)
  assert.equal(state.documents.length, 0)

  // A programme's HOP: that programme's chats (its Papa rooms too), and no others.
  assert.equal(await attempt(HOP, ROOM), 200)
  assert.equal(await attempt(HOP, { programId: PROGRAM, papaId: uuid(60) }), 200)
  assert.equal(await attempt(HOP, { programId: OTHER_PROGRAM }), 403)
  assert.equal(await attempt(HOP, { team: 'swift' }), 403)
  // Executives, and officers given admin access, in any chat they can open.
  for (const user of [ADA, BEN]) for (const room of [ROOM, { programId: OTHER_PROGRAM }, { team: 'swift' }]) assert.equal(await attempt(user, room), 200)

  state.user = HOP
  const { id } = await api.upload('plan.pdf', samples.pdf)
  api.send(id)
  state.user = OFFICER
  assert.equal((await api.download(id)).status, 200)
})

test('which accounts may send documents in every chat', () => {
  const { canSendDocumentsAnywhere } = loadTs('lib/documents/rules.ts')
  for (const role of ['super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_operations', 'hop']) assert.equal(canSendDocumentsAnywhere({ role }), true, role)
  for (const role of ['head_of_command', 'command', 'hod', 'alpha_oscar', 'head_alpha_oscar', 'prof', null]) assert.equal(canSendDocumentsAnywhere({ role }), false, String(role))
  assert.equal(canSendDocumentsAnywhere({ role: 'alpha_oscar', has_admin_access: true }), true)
  assert.equal(canSendDocumentsAnywhere(null), false)
})

test('8. a name like ../../etc/passwd.pdf is stored safely and shown clean', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const { key, document } = await api.upload('../../etc/passwd.pdf', samples.pdf)
  assert.equal(document.name, 'passwd.pdf')
  assert.doesNotMatch(key, /passwd|\.\./)
})

test('9. downloads are attachments with nosniff and the verified type', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const { id } = await api.upload('notes.txt', samples.txt)
  const response = await api.download(id)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-disposition'), /^attachment; filename="notes\.txt"/)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), samples.txt)
})

test('a document cannot be sent or downloaded until it is checked and found free of viruses', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const [reserved] = (await (await api.reserve([{ name: 'a.pdf', size: samples.pdf.length }])).json()).results
  state.files.set(reserved.storageKey, samples.pdf)
  assert.equal((await api.download(reserved.id)).status, 404)

  let verdict = null
  t.mock.method(globalThis, 'fetch', async () => { if (!verdict) throw new Error('offline'); return Response.json({ status: verdict }) })
  Object.assign(process.env, { DOCUMENT_SCAN_MODE: 'required', DOCUMENT_SCAN_URL: 'https://scanner.example/scan', DOCUMENT_SCAN_TOKEN: 'token' })
  t.after(() => { for (const name of ['MODE', 'URL', 'TOKEN']) delete process.env[`DOCUMENT_SCAN_${name}`] })

  // The scanner is down: refused for now, and still not checked.
  const waiting = await api.verify(reserved.id)
  assert.equal(waiting.status, 503)
  assert.match((await waiting.json()).error, /virus check isn't available/)
  assert.equal(state.documents[0].verified_at, null)
  assert.equal((await api.download(reserved.id)).status, 404)

  verdict = 'clean'
  assert.equal((await (await api.verify(reserved.id)).json()).document.status, 'clean')
  assert.equal((await api.download(reserved.id)).status, 200)

  verdict = 'infected'
  const infected = await api.upload('b.pdf', samples.pdf)
  assert.equal(infected.status, 422)
  assert.match(infected.error, /virus check/)
  assert.equal(state.documents.length, 1)
  assert.equal(state.files.size, 1)
  assert.equal(state.audit.at(-1).metadata.reason, 'infected')
})

test('10. deleting the message removes the record and the stored file, and a storage failure is finished later', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  // Withdrawn before sending: gone at once.
  const first = await api.upload('one.pdf', samples.pdf)
  assert.equal((await api.remove(first.id)).status, 200)
  assert.equal(state.files.size, 0)
  assert.equal(state.documents.length, 0)

  const second = await api.upload('two.pdf', samples.pdf)
  const messageId = api.send(second.id)
  // Once sent it goes only with its message.
  assert.equal((await api.remove(second.id)).status, 404)
  api.removeMessage(messageId)
  assert.equal((await api.download(second.id)).status, 404)
  state.storageDown = true
  await api.flush()
  // Still on record, so the file is not orphaned.
  assert.equal(state.documents.length, 1)
  assert.equal(state.files.size, 1)
  state.storageDown = false
  await api.reserve([{ name: 'later.pdf', size: 10 }])
  await api.flush()
  assert.deepEqual(state.documents.map(row => row.original_name), ['later.pdf'])
  assert.equal(state.files.size, 0)
  assert.equal(state.audit.at(-1).action, 'document_deleted')
})

test('uploads that were never sent are cleaned up after an hour, sent ones are left alone', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  const sent = await api.upload('sent.pdf', samples.pdf)
  api.send(sent.id)
  const forgotten = await api.upload('forgotten.pdf', samples.pdf)
  const recent = await api.upload('recent.pdf', samples.pdf)
  for (const id of [sent.id, forgotten.id]) state.documents.find(row => row.id === id).created_at = new Date(Date.now() - 61 * 60_000).toISOString()
  await api.flush()
  assert.deepEqual(state.documents.map(row => row.id).sort(), [sent.id, recent.id].sort())
  assert.deepEqual([...state.files.keys()].sort(), [sent.key, recent.key].sort())
})

test('11. the 21st upload in an hour is refused, for that officer only', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  for (let batch = 0; batch < 4; batch += 1) {
    const { results } = await (await api.reserve(Array(5).fill({ name: 'a.pdf', size: 10 }))).json()
    assert.ok(results.every(result => result.ok))
  }
  const blocked = await api.reserve([{ name: 'a.pdf', size: 10 }])
  assert.equal(blocked.status, 429)
  assert.match((await blocked.json()).error, /Too many uploads/)
  assert.equal(state.documents.length, 20)
  state.user = BEN
  assert.equal((await api.reserve([{ name: 'a.pdf', size: 10 }])).status, 200)
})

test('the 100 MB daily limit is reported plainly', async t => {
  quiet(t)
  const { state, api } = setup()
  state.user = ADA
  for (let batch = 0; batch < 2; batch += 1) await api.reserve(Array(5).fill({ name: 'a.pdf', size: 10 * MB }))
  const { results } = await (await api.reserve([{ name: 'a.pdf', size: 1 }])).json()
  assert.match(results[0].error, /100 MB/)
})
