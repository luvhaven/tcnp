/**
 * Try chat documents on your own computer, with nothing live involved.
 *
 *   node scripts/local-chat-test.mjs      then open http://localhost:3100
 *
 * Starts the app against a practice database that lives in memory: real
 * PostgreSQL (PGlite) with four made-up officers, running the real
 * chat-document migrations from supabase/migrations. Every value in your .env
 * files is hidden from the app while it runs, so it cannot reach the live
 * project. Press Ctrl+C to stop; everything in it is then gone.
 *
 * It holds only what the chat page needs. Other pages will look empty or show
 * errors, and new messages from other people appear after a refresh.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 3100
const APP_PORT = 3101
const ORIGIN = `http://localhost:${PORT}`
const APP_ORIGIN = `http://localhost:${APP_PORT}`
const PASSWORD = 'practice-1234'
const SECRET = randomBytes(32)
const PEOPLE = [
  { n: 1, name: 'Ada', role: 'alpha_oscar', team: 'swift', about: 'HOP of the programme: can send documents in its chat, not in Team Swift' },
  { n: 2, name: 'Dee', role: 'tango_oscar', team: 'swift', about: 'Team Swift only; cannot send documents' },
  { n: 3, name: 'Ben', role: 'alpha_oscar', team: 'wisdom', about: 'Team Wisdom and the programme chat; cannot send documents' },
  { n: 4, name: 'Admin', role: 'admin', team: 'swift', about: 'sees every chat and can send documents in all of them' },
].map(person => ({ ...person, id: `00000000-0000-4000-8000-00000000000${person.n}`, email: `${person.name.toLowerCase()}@example.com` }))
const PROGRAMME = '00000000-0000-4000-8000-0000000000aa'

// ─── Practice database ──────────────────────────────────────────────────────

const runtime = join(ROOT, '.next', 'chat-sql-qa')
if (!existsSync(join(runtime, 'node_modules', '@electric-sql', 'pglite'))) {
  console.log('Getting the practice database (first run only)...')
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const done = spawnSync(npm, ['install', '--prefix', runtime, '--no-audit', '--no-fund', '--package-lock=false', '@electric-sql/pglite@0.3.14'], { stdio: 'inherit' })
  if (done.status !== 0) { console.error('It could not be downloaded. Check your connection and run this again.'); process.exit(1) }
}
const { PGlite } = createRequire(import.meta.url)(join(runtime, 'node_modules', '@electric-sql', 'pglite'))
const db = new PGlite()

const migration = name => readFileSync(join(ROOT, 'supabase', 'migrations', name), 'utf8')
const access = migration('20261025210000_explicit_chat_room_access.sql')
const from = access.indexOf('CREATE OR REPLACE FUNCTION public.can_access_chat_message')
const messageRule = access.slice(from, access.indexOf('$$;', from) + 3)

await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth; CREATE SCHEMA storage;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  CREATE TABLE public.users(id uuid PRIMARY KEY, email text, full_name text, role text, has_admin_access boolean DEFAULT false, oscar text, photo_url text, is_active boolean DEFAULT true,
    activation_status text DEFAULT 'active', is_directory_hidden boolean DEFAULT false, team text, is_team_head boolean DEFAULT false, phone text, job_title text, bio text, date_of_birth date, gender text,
    address text, local_government_area text, state text, nearest_bus_stop_landmark text, city text, profile_completed_at timestamptz, must_change_password boolean DEFAULT false, is_online boolean, last_seen timestamptz, created_at timestamptz DEFAULT now());
  CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, action text, target_type text, target_id text, description text, metadata jsonb, changes jsonb, created_at timestamptz DEFAULT now());
  CREATE TABLE public.programs(id uuid PRIMARY KEY, name text, status text, hop_user_id uuid, created_at timestamptz DEFAULT now());
  CREATE TABLE public.papas(id uuid PRIMARY KEY, full_name text, title text, program_id uuid, is_deleted boolean DEFAULT false, is_music_minister boolean DEFAULT false, profile_photo_url text);
  CREATE TABLE public.chat_room_memberships(user_id uuid, program_id uuid, papa_id uuid);
  CREATE TABLE public.current_title_assignments(id uuid DEFAULT gen_random_uuid(), user_id uuid, program_id uuid, is_active boolean);
  CREATE TABLE public.message_reactions(id uuid DEFAULT gen_random_uuid(), message_id uuid, user_id uuid, emoji text, PRIMARY KEY (message_id, user_id, emoji));
  CREATE TABLE public.chat_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_id uuid REFERENCES public.users(id), program_id uuid, papa_id uuid, team text, content text, attachments jsonb DEFAULT '[]',
    mentions jsonb DEFAULT '[]', read_by jsonb DEFAULT '[]', is_private boolean DEFAULT false, is_archived boolean DEFAULT false, deleted_at timestamptz, deleted_by_admin boolean, flagged boolean DEFAULT false, flagged_by uuid,
    reply_to_id uuid, edited_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz);
  CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text, UNIQUE (bucket_id, name));
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

  CREATE FUNCTION public.is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.jwt() IS NULL OR auth.jwt() ->> 'role' = 'service_role' $$;
  CREATE FUNCTION public.is_active_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND u.activation_status = 'active') $$;
  CREATE FUNCTION public.is_platform_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active AND (u.has_admin_access OR u.role = 'admin')) $$;
  CREATE FUNCTION public.can_access_chat_room(target_program_id uuid DEFAULT NULL, target_papa_id uuid DEFAULT NULL, target_team text DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT public.is_active_member() AND (target_program_id IS NOT NULL OR target_team IS NOT NULL) AND (public.is_platform_admin()
      OR (target_program_id IS NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.team = target_team))
      OR (target_team IS NULL AND EXISTS (SELECT 1 FROM public.chat_room_memberships m WHERE m.user_id = auth.uid() AND m.program_id = target_program_id AND m.papa_id IS NOT DISTINCT FROM target_papa_id))) $$;
  CREATE FUNCTION public.is_programme_head(target_program uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT public.is_active_member() AND EXISTS (SELECT 1 FROM public.programs p WHERE p.id = target_program AND p.hop_user_id = auth.uid() AND p.status IN ('planning', 'active')) $$;
  CREATE FUNCTION public.can_post_chat_photo(target_team text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
  CREATE FUNCTION public.can_post_program_chat_photo(target_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
  CREATE FUNCTION public.get_chat_message_reads(message_ids uuid[]) RETURNS TABLE(message_id uuid, user_id uuid) LANGUAGE sql AS $$ SELECT NULL::uuid, NULL::uuid WHERE false $$;
  CREATE FUNCTION public.mark_chat_messages_read(message_ids uuid[]) RETURNS void LANGUAGE sql AS $$ $$;
  CREATE FUNCTION public.mark_chat_room_read(target_program_id uuid, target_papa_id uuid, target_team text) RETURNS void LANGUAGE sql AS $$ $$;
  CREATE FUNCTION public.edit_room_chat_message(message_id uuid, new_content text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    UPDATE public.chat_messages SET content = new_content, edited_at = now() WHERE id = message_id AND sender_id = auth.uid() AND deleted_at IS NULL $$;

  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
  GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
  GRANT ALL ON ALL TABLES IN SCHEMA public, storage TO service_role;
  GRANT INSERT ON public.chat_messages, storage.objects TO authenticated;
  GRANT INSERT, DELETE ON public.message_reactions TO authenticated;
  GRANT UPDATE ON public.users TO authenticated;
`)
await db.exec(messageRule)
await db.exec(migration('20261019170500_shared_rate_limits.sql'))
// The migrations being tried out, exactly as they will be applied.
await db.exec(migration('20261229130000_chat_documents.sql'))
await db.exec(migration('20261229140000_chat_document_daily_limit.sql'))
await db.exec(migration('20261229200000_chat_pins.sql'))
await db.exec(migration('20261231140000_chat_polls.sql'))
await db.exec(`
  CREATE TRIGGER chat_messages_guard_photo BEFORE INSERT ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.guard_chat_message_photo();
  ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
  CREATE POLICY chat_read ON public.chat_messages FOR SELECT TO authenticated USING (public.can_access_chat_room(program_id, papa_id, team)
    AND (public.is_platform_admin() OR NOT is_private OR sender_id = auth.uid() OR mentions ? auth.uid()::text));
  CREATE POLICY chat_post ON public.chat_messages FOR INSERT TO authenticated WITH CHECK (sender_id = auth.uid() AND public.can_access_chat_room(program_id, papa_id, team));
  INSERT INTO public.programs(id, name, status, hop_user_id) VALUES ('${PROGRAMME}', 'Practice programme', 'active', '${PEOPLE[0].id}');
  INSERT INTO public.chat_room_memberships(user_id, program_id) VALUES ('${PEOPLE[0].id}', '${PROGRAMME}'), ('${PEOPLE[2].id}', '${PROGRAMME}');
`)
for (const person of PEOPLE) {
  await db.query(`INSERT INTO public.users(id, email, full_name, role, oscar, team, phone, job_title, bio, date_of_birth, gender, address, local_government_area, state, nearest_bus_stop_landmark, city, profile_completed_at)
    VALUES ($1, $2, $3, $4, 'Alpha', $5, '08000000000', 'Officer', 'Practice account', '2000-05-05', 'prefer_not_to_say', '1 Practice Road', 'Ikeja', 'Lagos', 'Practice stop', 'Lagos', now())`,
  [person.id, person.email, `${person.name} Practice`, person.role, person.team])
}

// ─── Sign-in tokens ─────────────────────────────────────────────────────────

const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const signature = text => createHmac('sha256', SECRET).update(text).digest()
function token(claims) {
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ ...claims, exp: Math.floor(Date.now() / 1000) + 86_400 })}`
  return `${body}.${signature(body).toString('base64url')}`
}
function claimsOf(request) {
  const [head, body, sent] = (request.headers.authorization ?? '').replace(/^Bearer /, '').split('.')
  if (!sent) return null
  const given = Buffer.from(sent, 'base64url'), expected = signature(`${head}.${body}`)
  return given.length === expected.length && timingSafeEqual(given, expected) ? JSON.parse(Buffer.from(body, 'base64url')) : null
}
const account = person => ({ id: person.id, aud: 'authenticated', role: 'authenticated', email: person.email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
const session = person => ({
  access_token: token({ role: 'authenticated', sub: person.id, email: person.email, session_id: person.id }), refresh_token: person.email,
  token_type: 'bearer', expires_in: 86_400, expires_at: Math.floor(Date.now() / 1000) + 86_400, user: account(person),
})

// ─── The parts of the Supabase API that chat uses ───────────────────────────

const name = text => { if (!/^[a-z_][a-z0-9_]*$/i.test(text)) throw new ApiError(400, 'PGRST100', `Unsupported name: ${text}`); return `"${text}"` }
class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }

/** Splits on commas that are not inside brackets or quotes. */
function split(text) {
  const parts = []
  let depth = 0, quoted = false, current = ''
  for (const char of text) {
    if (char === '"') quoted = !quoted
    if (!quoted && char === '(') depth += 1
    if (!quoted && char === ')') depth -= 1
    if (!quoted && depth === 0 && char === ',') { parts.push(current); current = '' } else current += char
  }
  return current ? [...parts, current] : parts
}

function columns(select, table = 't') {
  return split((select || '*').replace(/\s+/g, '')).map(item => {
    if (item === '*') return `${table}.*`
    // alias:column(fields): the officer a column points to.
    const embed = item.match(/^(\w+):(\w+)\((.+)\)$/)
    if (embed) return `(SELECT row_to_json(e) FROM (SELECT ${columns(embed[3], 'u')} FROM public.users u WHERE u.id = ${table}.${name(embed[2])}) e) AS ${name(embed[1])}`
    if (!/^\w+$/.test(item)) throw new ApiError(400, 'PGRST200', `Not in the practice database: ${item}`)
    return `${table}.${name(item)}`
  }).join(', ')
}

const OPERATORS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'LIKE', ilike: 'ILIKE', cs: '@>' }
function condition(column, expression) {
  if (expression.startsWith('not.')) return `NOT (${condition(column, expression.slice(4))})`
  const dot = expression.indexOf('.'), operator = expression.slice(0, dot), value = expression.slice(dot + 1)
  if (operator === 'is' && /^(null|true|false)$/.test(value)) return `t.${name(column)} IS ${value.toUpperCase()}`
  // A quoted literal takes the column's own type, as in the real service.
  const bind = item => `'${item.replaceAll("'", "''")}'`
  if (operator === 'in') {
    const list = split(value.slice(1, -1)).map(item => bind(item.replace(/^"|"$/g, '')))
    return list.length ? `t.${name(column)} IN (${list})` : 'false'
  }
  if (!OPERATORS[operator]) throw new ApiError(400, 'PGRST100', `Unsupported filter: ${operator}`)
  return `t.${name(column)} ${OPERATORS[operator]} ${bind(/like/.test(operator) ? value.replaceAll('*', '%') : value)}`
}
function group(kind, text) {
  return `(${split(text.slice(1, -1)).map(item => {
    const nested = item.match(/^(and|or)(\(.*\))$/)
    if (nested) return group(nested[1], nested[2])
    const dot = item.indexOf('.')
    return condition(item.slice(0, dot), item.slice(dot + 1))
  }).join(kind === 'or' ? ' OR ' : ' AND ')})`
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])
async function table(tx, method, target, params, body, prefer) {
  const { rows: found } = await tx.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1", [target])
  if (!found.length) throw new ApiError(404, 'PGRST205', `Could not find the table 'public.${target}'`)
  const values = [], filters = []
  for (const [key, value] of params) {
    if (key === 'or' || key === 'and') filters.push(group(key, value))
    else if (!RESERVED.has(key)) filters.push(condition(key, value))
  }
  const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : ''
  const select = columns(params.get('select'))
  const read = async sql => (await tx.query(`SELECT coalesce(json_agg(q), '[]'::json) AS rows FROM (${sql}) q`, values)).rows[0].rows
  if (method === 'GET' || method === 'HEAD') {
    const order = (params.get('order') ?? '').split(',').filter(Boolean).map(item => {
      const [column, ...rest] = item.split('.')
      return `t.${name(column)}${rest.includes('desc') ? ' DESC' : ''}${rest.includes('nullslast') ? ' NULLS LAST' : rest.includes('nullsfirst') ? ' NULLS FIRST' : ''}`
    })
    const page = ['limit', 'offset'].map(key => (/^\d+$/.test(params.get(key) ?? '') ? ` ${key.toUpperCase()} ${params.get(key)}` : '')).join('')
    return read(`SELECT ${select} FROM public.${name(target)} t${where}${order.length ? ` ORDER BY ${order}` : ''}${page}`)
  }
  let change
  if (method === 'DELETE') change = `DELETE FROM public.${name(target)} t${where} RETURNING t.*`
  else {
    const rows = Array.isArray(body) ? body : [body]
    const keys = [...new Set(rows.flatMap(row => Object.keys(row)))]
    values.push(JSON.stringify(method === 'PATCH' ? rows[0] : rows))
    const input = `$${values.length}::text::json`
    if (method === 'PATCH') change = `UPDATE public.${name(target)} t SET ${keys.map(key => `${name(key)} = n.${name(key)}`)} FROM (SELECT * FROM json_populate_record(NULL::public.${name(target)}, ${input})) n${where} RETURNING t.*`
    else {
      change = `INSERT INTO public.${name(target)} (${keys.map(name)}) SELECT ${keys.map(name)} FROM json_populate_recordset(NULL::public.${name(target)}, ${input})`
      if (/resolution=/.test(prefer)) {
        const conflict = (params.get('on_conflict') ?? 'id').split(',').map(name)
        change += ` ON CONFLICT (${conflict}) DO ${/ignore/.test(prefer) ? 'NOTHING' : `UPDATE SET ${keys.map(key => `${name(key)} = EXCLUDED.${name(key)}`)}`}`
      }
      change += ' RETURNING *'
    }
  }
  // Like the real service, rows are only read back when they are asked for.
  if (!/return=representation/.test(prefer)) { await tx.query(change.replace(/ RETURNING \S+$/, ''), values); return null }
  const { rows } = await tx.query(`WITH t AS (${change}) SELECT coalesce(json_agg(q), '[]'::json) AS rows FROM (SELECT ${select} FROM t) q`, values)
  return rows[0].rows
}

async function call(tx, fn, args) {
  const { rows: [found] } = await tx.query(`SELECT p.proretset, p.prorettype::regtype::text AS returns, p.proargnames AS names, ARRAY(SELECT format_type(a, NULL) FROM unnest(p.proargtypes) a) AS types
    FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.proname = $1`, [fn])
  if (!found) throw new ApiError(404, 'PGRST202', `Could not find the function public.${fn}`)
  const values = []
  const list = Object.entries(args ?? {}).map(([key, value]) => {
    const type = found.types[found.names?.indexOf(key) ?? -1]
    if (!type) throw new ApiError(404, 'PGRST202', `Could not find ${fn}(${key})`)
    values.push(value === null ? null : /json/.test(type) ? JSON.stringify(value) : Array.isArray(value) ? `{${value.map(item => JSON.stringify(String(item)))}}` : String(value))
    return `${name(key)} => $${values.length}::text::${type}`
  })
  const sql = `public.${name(fn)}(${list})`
  if (found.returns === 'void') { await tx.query(`SELECT ${sql}`, values); return null }
  if (found.proretset) return (await tx.query(`SELECT coalesce(json_agg(q), '[]'::json) AS value FROM ${sql} q`, values)).rows[0].value
  return (await tx.query(`SELECT to_json(${sql}) AS value`, values)).rows[0].value
}

/** Runs as the caller, with the database's own rules applied. */
const as = (claims, work) => db.transaction(async tx => {
  await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims ?? { role: 'anon' })])
  await tx.exec(`SET LOCAL ROLE ${{ service_role: 'service_role', authenticated: 'authenticated' }[claims?.role] ?? 'anon'}`)
  return work(tx)
})

const files = new Map()

async function api(request, response) {
  const url = new URL(request.url, ORIGIN)
  const claims = claimsOf(request)
  const send = (status, body, headers = {}) => { response.writeHead(status, { 'Content-Type': 'application/json', ...headers }); response.end(body === undefined ? '' : JSON.stringify(body)) }
  const object = url.pathname.match(/^\/storage\/v1\/object\/(?:authenticated\/)?([a-z-]+)(?:\/(.+))?$/)
  const bucket = object && (await db.query('SELECT * FROM storage.buckets WHERE id = $1', [object[1]])).rows[0]
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    // As the real storage does: stop reading once a file is too big.
    if (bucket && request.method === 'POST' && size > Number(bucket.file_size_limit)) { send(413, { message: 'The object exceeded the maximum allowed size' }, { Connection: 'close' }); return }
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks)
  const json = () => { try { return JSON.parse(raw.toString() || 'null') } catch { throw new ApiError(400, 'PGRST102', 'Invalid JSON') } }

  if (url.pathname === '/auth/v1/token') {
    const body = json()
    const person = PEOPLE.find(item => item.email === (body?.email ?? body?.refresh_token)?.toLowerCase())
    if (!person || (url.searchParams.get('grant_type') === 'password' && body.password !== PASSWORD)) return send(400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
    return send(200, session(person))
  }
  if (url.pathname === '/auth/v1/user') {
    const person = PEOPLE.find(item => item.id === claims?.sub)
    return person ? send(200, account(person)) : send(401, { code: 'bad_jwt', msg: 'Sign in again' })
  }
  if (url.pathname === '/auth/v1/logout') return send(204)

  if (object) {
    const key = object[2] && decodeURIComponent(object[2]), stored = `${object[1]}/${key}`
    if (!bucket) return send(404, { message: 'Bucket not found' })
    if (request.method === 'GET') {
      if (claims?.role !== 'service_role' || !files.has(stored)) return send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      return response.end(files.get(stored))
    }
    if (request.method === 'DELETE') {
      if (claims?.role !== 'service_role') return send(403, { message: 'Not allowed' })
      for (const item of json().prefixes) { files.delete(`${object[1]}/${item}`); await db.query('DELETE FROM storage.objects WHERE bucket_id = $1 AND name = $2', [object[1], item]) }
      return send(200, [])
    }
    if (!bucket.allowed_mime_types.includes(request.headers['content-type'])) return send(415, { message: 'mime type not supported' })
    await as(claims, tx => tx.query('INSERT INTO storage.objects(bucket_id, name) VALUES ($1, $2)', [object[1], key]))
    files.set(stored, raw)
    return send(200, { Key: stored })
  }

  if (url.pathname.startsWith('/rest/v1/')) {
    const target = url.pathname.slice('/rest/v1/'.length)
    const prefer = request.headers.prefer ?? ''
    const result = await as(claims, tx => (target.startsWith('rpc/')
      ? call(tx, target.slice(4), request.method === 'POST' ? json() : Object.fromEntries(url.searchParams))
      : table(tx, request.method, target, url.searchParams, raw.length ? json() : null, prefer)))
    if (result === null && !target.startsWith('rpc/')) return send(request.method === 'POST' ? 201 : 204)
    const range = Array.isArray(result) ? { 'Content-Range': `${result.length ? `0-${result.length - 1}` : '*'}/${/count=/.test(prefer) ? result.length : '*'}` } : {}
    if (/vnd\.pgrst\.object/.test(request.headers.accept ?? '') && Array.isArray(result)) {
      return result.length === 1 ? send(200, result[0]) : send(406, { code: 'PGRST116', details: `The result contains ${result.length} rows`, hint: null, message: 'Cannot coerce the result to a single JSON object' })
    }
    return send(request.method === 'POST' && !target.startsWith('rpc/') ? 201 : 200, result, range)
  }
  return send(404, { message: 'Not part of the practice database' })
}

function apiFailed(response, error) {
  if (response.headersSent) return response.destroy()
  const code = error.code ?? 'XX000'
  const status = error.status ?? (code === '42501' ? 403 : /^23(503|505)$/.test(code) ? 409 : 400)
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ code, message: error.message, details: error.detail ?? null, hint: error.hint ?? null }))
}

// ─── One address for both, so the app's own security rules stay on ──────────

const isApi = path => /^\/(rest|auth|storage|realtime)\/v1\//.test(path)
const front = createServer((request, response) => {
  if (isApi(request.url)) return void api(request, response).catch(error => apiFailed(response, error))
  // The app knows itself by its own port. Only this address is translated, so
  // its check that refuses requests from other sites still does.
  const headers = { ...request.headers, host: `localhost:${APP_PORT}` }
  if (headers.origin === ORIGIN) headers.origin = APP_ORIGIN
  const onward = httpRequest({ host: 'localhost', port: APP_PORT, path: request.url, method: request.method, headers }, answer => {
    if (answer.headers.location) answer.headers.location = answer.headers.location.replace(APP_ORIGIN, ORIGIN)
    response.writeHead(answer.statusCode, answer.headers)
    answer.pipe(response)
  })
  onward.on('error', () => { if (!response.headersSent) response.writeHead(503, { 'Content-Type': 'text/plain', 'Retry-After': '2' }); response.end('The app is still starting. Refresh in a few seconds.') })
  response.on('close', () => onward.destroy())
  request.pipe(onward)
})
front.on('upgrade', (request, socket, head) => {
  socket.on('error', () => {})
  if (isApi(request.url)) return socket.destroy() // No live updates here.
  const onward = connect(APP_PORT, 'localhost', () => {
    const headers = []
    for (let index = 0; index < request.rawHeaders.length; index += 2) headers.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1].replace(`localhost:${PORT}`, `localhost:${APP_PORT}`)}`)
    onward.write(`${request.method} ${request.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`)
    onward.write(head)
    socket.pipe(onward).pipe(socket)
  })
  onward.on('error', () => socket.destroy())
})
front.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Something is already using port ${PORT}. Stop it and run this again.` : error.message)
  process.exit(1)
})
await new Promise(resolve => front.listen(PORT, 'localhost', resolve))

// Next.js never overrides a variable that is already set, even to nothing, so
// blanking every name in the .env files keeps the live values out.
const env = { ...process.env }
for (const file of readdirSync(ROOT).filter(item => item.startsWith('.env'))) {
  for (const [, key] of readFileSync(join(ROOT, file), 'utf8').matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)) env[key] = ''
}
Object.assign(env, {
  NEXT_PUBLIC_SUPABASE_URL: ORIGIN, NEXT_PUBLIC_SUPABASE_ANON_KEY: token({ role: 'anon' }),
  SUPABASE_SERVICE_ROLE_KEY: token({ role: 'service_role' }), NEXT_PUBLIC_APP_URL: ORIGIN, DOCUMENT_SCAN_MODE: 'off', NEXT_TELEMETRY_DISABLED: '1',
})
const app = spawn(process.execPath, [join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--webpack', '-p', String(APP_PORT), '-H', 'localhost'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'] })
let ready = false
app.stdout.on('data', chunk => {
  if (ready || !/Ready in/i.test(String(chunk))) { if (ready) process.stdout.write(chunk); return }
  ready = true
  console.log(`
  Practice mode is ready. Nothing here touches the live app.

  Open       ${ORIGIN}
  Password   ${PASSWORD}  (for everyone)
${PEOPLE.map(person => `  ${person.email.padEnd(20)} ${person.about}`).join('\n')}

  The first page takes a little while to open. Press Ctrl+C to stop.
`)
})
app.on('exit', code => { if (!ready) console.error('The app did not start. If "npm run dev" is running in another window, stop it first.'); process.exit(code ?? 0) })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { app.kill(); process.exit(0) })
