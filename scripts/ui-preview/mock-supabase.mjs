// A stand-in for Supabase on 127.0.0.1, holding invented data in memory.
// Nothing here talks to the network. Restart it, or GET /__reset, for fresh data.
import http from 'node:http'
import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { pathToFileURL } from 'node:url'
import { buildFixtures, VIEWS } from './fixtures.mjs'
import { MOCK_PORT, MOCK_URL, PERSONAS, authUser, decodeToken, makeSession, officerId } from './personas.mjs'
import { createPostgrest, QueryError } from './postgrest.mjs'
import { access, createRpcs } from './rpcs.mjs'
import { loadSchema } from './schema.mjs'

const schema = loadSchema()
const rpcs = createRpcs()
let T = buildFixtures()
// People who are online, and pins on the map, stay fresh while the mock runs.
let stamp = Date.now()
setInterval(() => {
  const moved = Date.now() - stamp, later = iso => new Date(Date.parse(iso) + moved).toISOString()
  stamp = Date.now()
  for (const row of T.users) if (row.is_online && row.last_seen) row.last_seen = later(row.last_seen)
  for (const row of T.user_locations) row.updated_at = later(row.updated_at)
}, 20_000).unref()
const gaps = new Map()
function note(kind, detail) {
  const key = `${kind}: ${detail}`
  if (!gaps.has(key)) console.log(`[gap] ${key}`)
  gaps.set(key, (gaps.get(key) ?? 0) + 1)
}

// Rows a signed-in officer may read. Only the rules that change what a page shows.
const FULL_PAPA_UNITS = ['alpha', 'tango', 'victor', 'november_nest', 'november_den']
const OWN_ONLY = { training_lesson_progress: 'user_id', training_course_assignments: 'user_id', training_evaluations: 'user_id', notifications: 'user_id' }
const EMPTY_KEEPS = new Set(['units', 'official_titles'])
const SERVICE_KEEPS = new Set(['units', 'official_titles', 'users', 'unit_memberships'])
let serviceMode = 'normal'
function readable(table, ctx) {
  if (!(table in T) && !VIEWS[table]) { note('unknown-table', table); return [] }
  let rows = VIEWS[table] ? VIEWS[table](T) : T[table]
  // The app's own server routes use the service key, which carries no persona.
  if (!ctx.userId) return serviceMode === 'empty' && !SERVICE_KEEPS.has(table) ? [] : rows
  if (ctx.mode === 'empty' && !EMPTY_KEEPS.has(table)) {
    return table === 'users' ? rows.filter(row => row.id === ctx.userId) : table === 'unit_memberships' ? rows.filter(row => row.user_id === ctx.userId) : []
  }
  const who = access(T, ctx)
  if (table === 'papas' && !who.admin && !FULL_PAPA_UNITS.some(slug => who.slugs.has(slug))) return []
  if (/^audit_logs/.test(table) && !who.admin) return []
  if (table === 'finance_documents' && !who.admin) return []
  if (table === 'welfare_cases' && !who.admin && !who.slugs.has('welfare')) return []
  if (table === 'users' && !who.admin) return rows.filter(row => row.activation_status === 'active')
  if (OWN_ONLY[table] && !(who.admin && table !== 'notifications' && table !== 'training_lesson_progress')) rows = rows.filter(row => row[OWN_ONLY[table]] === ctx.userId)
  return rows
}
const store = {
  rows: readable,
  table: name => { if (!T[name]) { note('unknown-table', name); T[name] = [] } return T[name] },
  blank: (name, row) => ({ ...Object.fromEntries([...(schema[name]?.columns ?? [])].map(column => [column, null])), ...row }),
}
const db = createPostgrest({ schema, store, note })

function context(req) {
  const claims = decodeToken(req.headers.authorization)
  return claims ? { persona: claims.preview_persona, userId: claims.sub, mode: claims.preview_mode } : { persona: null, userId: null, mode: 'normal' }
}
const profileOf = persona => T.users.find(row => row.id === officerId(PERSONAS[persona].n))

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*', 'access-control-max-age': '600' }
function send(res, status, body, headers = {}) {
  const text = body === undefined ? '' : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...CORS, ...headers })
  res.end(res.req.method === 'HEAD' ? undefined : text)
}
const fail = (res, status, code, message) => send(res, status, { code, message, details: null, hint: null })
async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks)
  try { return raw.length ? JSON.parse(raw.toString()) : null } catch { return raw }
}
function sendRows(req, res, rows, { total = rows.length, offset = 0, status = 200 } = {}) {
  if (/vnd\.pgrst\.object/.test(req.headers.accept ?? '')) {
    if (rows.length !== 1) return send(res, 406, { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object', details: `The result contains ${rows.length} rows`, hint: null })
    return send(res, status, rows[0])
  }
  const range = `${rows.length ? `${offset}-${offset + rows.length - 1}` : '*'}/${/count=/.test(req.headers.prefer ?? '') ? total : '*'}`
  send(res, status, rows, { 'content-range': range })
}

function rest(req, res, url, ctx, body) {
  const path = url.pathname.slice('/rest/v1/'.length)
  const params = url.searchParams
  if (path.startsWith('rpc/')) {
    const name = path.slice(4), args = req.method === 'POST' ? body ?? {} : Object.fromEntries(params)
    if (ctx.mode === 'error') return fail(res, 500, 'XX000', 'Preview error mode')
    if (!rpcs[name]) { note('unknown-rpc', name); return send(res, 200, null) }
    const who = access(T, ctx)
    let result = rpcs[name](ctx.mode === 'empty' ? emptyTables(ctx) : T, args, who)
    if (/vnd\.pgrst\.object/.test(req.headers.accept ?? '') && Array.isArray(result)) return sendRows(req, res, result)
    if (Array.isArray(result) && params.has('limit')) result = result.slice(0, Number(params.get('limit')))
    return result === undefined || result === null ? send(res, 200, 'null') : send(res, 200, result)
  }
  const table = path
  // Error mode keeps the officer's own account, so the page shell still opens.
  const own = ctx.userId && ((table === 'users' && params.get('id') === `eq.${ctx.userId}`) || (table === 'unit_memberships' && params.get('user_id') === `eq.${ctx.userId}`))
  if ((ctx.mode === 'error' && !own) || (!ctx.userId && serviceMode === 'error' && !SERVICE_KEEPS.has(table))) return fail(res, 500, 'XX000', 'Preview error mode')
  if (req.method === 'GET' || req.method === 'HEAD') {
    // Keeps a known app crash out of the pictures: TrainingOperations and the training page share the
    // query key "training-schedules", but the former leaves out `speakers`. UI_PREVIEW_STRICT=1 shows it.
    if (table === 'training_schedules' && !process.env.UI_PREVIEW_STRICT && !/\*|speakers/.test(params.get('select') ?? '*')) params.set('select', `${params.get('select')},speakers`)
    const { rows, total, offset } = db.read(table, params, ctx)
    return sendRows(req, res, rows, { total, offset })
  }
  const prefer = req.headers.prefer ?? ''
  let changed
  if (req.method === 'POST') changed = db.insert(table, body, params, ctx, /merge-duplicates/.test(prefer) ? 'merge' : /ignore-duplicates/.test(prefer) ? 'ignore' : undefined)
  else {
    const targets = db.match(table, params, ctx)
    if (req.method === 'PATCH') changed = targets.map(row => Object.assign(row, body))
    else { const gone = new Set(targets); T[table] = store.table(table).filter(row => !gone.has(row)); changed = targets }
  }
  if (!/return=representation/.test(prefer)) return send(res, req.method === 'POST' ? 201 : 204)
  sendRows(req, res, db.shape(table, changed, params.get('select'), ctx), { status: req.method === 'POST' ? 201 : 200 })
}
function emptyTables(ctx) {
  return new Proxy(T, { get: (target, name) => typeof name === 'string' && name in target ? readable(name, ctx) : target[name] })
}

function auth(req, res, url, ctx, body) {
  const path = url.pathname.slice('/auth/v1'.length)
  if (path === '/user') {
    if (!ctx.persona) return send(res, 401, { code: 401, error_code: 'no_authorization', msg: 'This endpoint requires a valid Bearer token' })
    return send(res, 200, authUser(ctx.persona, profileOf(ctx.persona)))
  }
  if (path === '/token') {
    if (url.searchParams.get('grant_type') === 'refresh_token') {
      const [, persona, mode] = String(body?.refresh_token).split(':')
      if (PERSONAS[persona]) return send(res, 200, makeSession(persona, mode, profileOf(persona)))
    } else {
      const persona = Object.keys(PERSONAS).find(key => profileOf(key)?.email === String(body?.email).toLowerCase() || `${key}@example.test` === body?.email)
      if (persona) return send(res, 200, makeSession(persona, 'normal', profileOf(persona)))
    }
    return send(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
  }
  if (path === '/logout') return send(res, 204)
  if (path === '/settings') return send(res, 200, { external: { email: true }, disable_signup: false, mailer_autoconfirm: true })
  if (path === '/health') return send(res, 200, { name: 'GoTrue', version: 'preview' })
  if (path.startsWith('/.well-known/jwks')) return send(res, 200, { keys: [] })
  if (path.startsWith('/admin/users')) {
    const id = path.split('/')[3], one = row => ({ id: row.id, email: row.email, created_at: row.created_at, last_sign_in_at: row.last_seen, app_metadata: {}, user_metadata: { full_name: row.full_name } })
    if (id) { const row = T.users.find(u => u.id === id); return row ? send(res, 200, one(row)) : send(res, 404, { msg: 'User not found' }) }
    return send(res, 200, { users: T.users.map(one), aud: 'authenticated' })
  }
  note('unknown-auth', path)
  send(res, 200, {})
}

// Pictures: a drawn portrait for people, a soft gradient for everything else.
function placeholder(name) {
  const seed = createHash('md5').update(name).digest(), hue = seed[0] * 360 / 256, hue2 = (hue + 40 + seed[1] % 60) % 360
  const skin = ['#8d5a3b', '#6f4329', '#a8704a', '#5b3621', '#c08a5e'][seed[2] % 5], hair = ['#1c1412', '#2a1b16', '#3a2a22'][seed[3] % 3], cloth = `hsl(${hue2} 38% 34%)`
  const person = /officer|papa|profile|avatar|driver|portrait|minister/i.test(name)
  const sky = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="hsl(${hue} 32% ${person ? 78 : 62}%)"/><stop offset="1" stop-color="hsl(${hue2} 34% ${person ? 62 : 34}%)"/></linearGradient></defs>`
  return person
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">${sky}<rect width="400" height="400" fill="url(#g)"/><path d="M40 400c8-86 74-122 160-122s152 36 160 122z" fill="${cloth}"/><rect x="168" y="222" width="64" height="76" rx="30" fill="${skin}"/><ellipse cx="200" cy="168" rx="72" ry="86" fill="${skin}"/><path d="M124 164c-8-74 32-106 76-106s84 32 76 106c-10-34-28-52-76-52s-66 18-76 52z" fill="${hair}"/></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">${sky}<rect width="1200" height="800" fill="url(#g)"/><circle cx="${300 + seed[4] * 2}" cy="250" r="90" fill="#fff" opacity=".35"/><path d="M0 620l260-190 220 160 260-240 460 320v130H0z" fill="#000" opacity=".22"/></svg>`
}
function storage(req, res, url, body) {
  const path = decodeURIComponent(url.pathname.slice('/storage/v1'.length))
  if (req.method === 'POST' && path.startsWith('/object/sign/')) {
    const target = path.slice('/object/sign/'.length)
    if (Array.isArray(body?.paths)) return send(res, 200, body.paths.map(file => ({ path: file, signedURL: `/object/sign/${target}/${file}?token=preview`, error: null })))
    return send(res, 200, { signedURL: `/object/sign/${target}?token=preview` })
  }
  if (req.method === 'POST' && path.startsWith('/object/list/')) return send(res, 200, [])
  if ((req.method === 'GET' || req.method === 'HEAD') && /^\/(object|render)\//.test(path)) return send(res, 200, placeholder(path), { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=3600' })
  if (req.method === 'POST' || req.method === 'PUT') return send(res, 200, { Key: path.replace('/object/', ''), Id: 'preview', path })
  if (req.method === 'DELETE') return send(res, 200, [])
  send(res, 200, [])
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, MOCK_URL)
  try {
    if (req.method === 'OPTIONS') return send(res, 204)
    if (url.pathname === '/__health') return send(res, 200, { ok: true, pid: process.pid, tables: Object.keys(T).length, personas: Object.keys(PERSONAS) })
    if (url.pathname === '/__gaps') { const list = [...gaps].map(([gap, times]) => ({ gap, times })); if (url.searchParams.has('clear')) gaps.clear(); return send(res, 200, list) }
    if (url.pathname === '/__service-mode') { serviceMode = url.searchParams.get('set') ?? serviceMode; return send(res, 200, { serviceMode }) }
    if (url.pathname === '/__reset') { T = buildFixtures(); stamp = Date.now(); gaps.clear(); return send(res, 200, { ok: true }) }
    const body = ['GET', 'HEAD'].includes(req.method) ? null : await readBody(req), ctx = context(req)
    if (url.pathname.startsWith('/rest/v1/')) return rest(req, res, url, ctx, body)
    if (url.pathname.startsWith('/auth/v1/')) return auth(req, res, url, ctx, body)
    if (url.pathname.startsWith('/storage/v1/')) return storage(req, res, url, body)
    if (url.pathname.startsWith('/realtime/v1/api/')) return send(res, 202, {})
    note('unknown-path', `${req.method} ${url.pathname}`)
    send(res, 404, { message: 'Not part of the preview' })
  } catch (error) {
    if (error instanceof QueryError) return fail(res, error.status, error.code, error.message)
    console.error(`[mock] ${req.method} ${url.pathname}${url.search}\n`, error)
    note('mock-crash', `${req.method} ${url.pathname}: ${error.message}`)
    if (!res.headersSent) fail(res, 500, 'XX000', `Preview mock failed: ${error.message}`)
  }
})

// Realtime: joins are accepted and heartbeats answered; no changes are ever pushed.
server.on('upgrade', (req, socket) => {
  socket.on('error', () => socket.destroy())
  if (!req.url.startsWith('/realtime/v1/websocket')) return socket.destroy()
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  const write = (data, opcode = 1) => {
    const payload = Buffer.from(data), size = payload.length
    const head = size < 126 ? Buffer.from([0x80 | opcode, size]) : size < 65536 ? Buffer.from([0x80 | opcode, 126, size >> 8, size & 255]) : null
    if (head && !socket.destroyed) socket.write(Buffer.concat([head, payload]))
  }
  let pending = Buffer.alloc(0), text = []
  socket.on('data', chunk => {
    pending = Buffer.concat([pending, chunk])
    while (pending.length >= 2) {
      const fin = pending[0] & 0x80, opcode = pending[0] & 15, masked = pending[1] & 0x80
      let size = pending[1] & 127, at = 2
      if (size === 126) { if (pending.length < 4) return; size = pending.readUInt16BE(2); at = 4 } else if (size === 127) { if (pending.length < 10) return; size = Number(pending.readBigUInt64BE(2)); at = 10 }
      const end = at + (masked ? 4 : 0) + size
      if (pending.length < end) return
      const mask = pending.subarray(at, at + 4), data = Buffer.from(pending.subarray(end - size, end))
      if (masked) for (let i = 0; i < size; i++) data[i] ^= mask[i % 4]
      pending = pending.subarray(end)
      if (opcode === 8) { write(data.subarray(0, 2), 8); socket.end(); return }
      if (opcode === 9) { write(data, 10); continue }
      if (opcode > 2) continue
      text.push(data)
      if (!fin) continue
      const message = Buffer.concat(text).toString(); text = []
      reply(message, write)
    }
  })
})
function reply(raw, write) {
  let message
  try { message = JSON.parse(raw) } catch { return }
  const list = Array.isArray(message)
  const [join, ref, topic, event, payload] = list ? message : [message.join_ref, message.ref, message.topic, message.event, message.payload]
  const answer = (type, body, number = ref) => write(JSON.stringify(list ? [join, number, topic, type, body] : { topic, event: type, payload: body, ref: number, join_ref: join }))
  if (event === 'phx_join') {
    const changes = (payload?.config?.postgres_changes ?? []).map((change, id) => ({ id: id + 1, ...change }))
    answer('phx_reply', { status: 'ok', response: { postgres_changes: changes } })
    if (changes.length) answer('system', { channel: topic, extension: 'postgres_changes', message: 'Subscribed to PostgreSQL', status: 'ok' }, null)
    if (payload?.config?.presence) answer('presence_state', {}, null)
  } else if (ref != null) answer('phx_reply', { status: 'ok', response: {} })
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(MOCK_PORT, '127.0.0.1', () => console.log(`Mock Supabase on ${MOCK_URL} (pid ${process.pid})`))
  server.on('error', error => { console.error(error.message); process.exit(1) })
}
