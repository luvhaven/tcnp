#!/usr/bin/env node
/**
 * Load test for the separate TEST Supabase project. Never run it against live.
 *
 * It signs in N test officers and makes the same database calls the open app
 * makes, on the same timers:
 *   - location upload every 10 s (upsert_user_location)
 *   - presence beat every 60 s, session check every 120 s,
 *     location-sharing check every 60 s
 *   - unread badge: realtime INSERT listener, a 60 s poll and a re-count after
 *     each mark-read
 *   - one chat room with everyone in it: the room's private hint feed and
 *     one read per burst of hints, a realtime listener for restricted
 *     messages only, the first 50 messages, read ticks every 20 s, the 60 s
 *     consistency check, marking received messages read, and sending
 *     messages at the chosen rate
 *   - map viewers polling get_active_user_locations every 10 s: 2 all the
 *     time, the other viewers 40% of the time
 * The chat-members request and other Vercel routes are not included: they run
 * on Vercel, not in the test project.
 *
 * Setup: put these in .env.staging.local (gitignored)
 *   STAGING_URL=https://<test-ref>.supabase.co
 *   STAGING_ANON_KEY=...
 *   STAGING_SERVICE_ROLE_KEY=...
 * Then:
 *   node scripts/load-test.mjs seed                     # creates the test officers (once)
 *   node scripts/load-test.mjs run --minutes 30 --officers 50 --messages-per-minute 15
 *
 * Options: --officers (50), --viewers (10, of which 2 watch all the time),
 * --minutes (30), --messages-per-minute (15, across the whole room),
 * --ramp-seconds (120).
 */
import { createClient } from '@supabase/supabase-js'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const LIVE_REF = 'swyvftqciilslyzfdoli'
const ENV_FILE = resolve(process.cwd(), '.env.staging.local')
const TEAM = 'strength'
const LAGOS = { lat: 6.5244, lng: 3.3792 }

// ── settings ────────────────────────────────────────────────────────────────
const [command = 'help', ...rest] = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = rest.indexOf(`--${name}`)
  return i >= 0 ? Number(rest[i + 1]) : fallback
}
const OFFICERS = opt('officers', 50)
const VIEWERS = Math.min(opt('viewers', 10), OFFICERS)
const ALWAYS_VIEWING = Math.min(2, VIEWERS)
const MINUTES = opt('minutes', 30)
const MESSAGES_PER_MINUTE = opt('messages-per-minute', 15)
const RAMP_MS = opt('ramp-seconds', 120) * 1000

function readEnv() {
  if (!existsSync(ENV_FILE)) fail(`Missing ${ENV_FILE}. See the top of this file.`)
  const env = {}
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) env[m[1]] = m[2].trim()
  }
  for (const key of ['STAGING_URL', 'STAGING_ANON_KEY', 'STAGING_SERVICE_ROLE_KEY']) {
    if (!env[key]) fail(`${key} is missing from .env.staging.local`)
  }
  const live = existsSync('.env.local') && readFileSync('.env.local', 'utf8').match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/)?.[1]?.trim()
  if (env.STAGING_URL.includes(LIVE_REF) || (live && env.STAGING_URL === live)) {
    fail('STAGING_URL is the live project. This test only runs against the test project.')
  }
  return env
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

const pad = n => String(n).padStart(2, '0')
const emailFor = i => `loadtest+${pad(i)}@example.test`
const sleep = ms => new Promise(r => setTimeout(r, ms))
const jitter = ms => ms * (0.5 + Math.random())

// ── seed ────────────────────────────────────────────────────────────────────
async function seed() {
  const env = readEnv()
  let password = env.LOADTEST_PASSWORD
  if (!password) {
    password = randomBytes(18).toString('base64url')
    appendFileSync(ENV_FILE, `LOADTEST_PASSWORD=${password}\n`)
  }
  const admin = createClient(env.STAGING_URL, env.STAGING_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const existing = new Map()
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) fail(`listUsers: ${error.message}`)
    for (const u of data.users) existing.set(u.email, u.id)
    if (data.users.length < 200) break
  }
  const ids = []
  for (let i = 1; i <= OFFICERS; i++) {
    const email = emailFor(i)
    let id = existing.get(email)
    if (!id) {
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
      if (error) fail(`createUser ${email}: ${error.message}`)
      id = data.user.id
    } else {
      await admin.auth.admin.updateUserById(id, { password })
    }
    ids.push(id)
    const { error } = await admin.from('users').upsert({
      id, email, full_name: `Load Test ${pad(i)}`, team: TEAM,
      is_active: true, activation_status: 'active', location_sharing_enabled: true,
      has_admin_access: i <= VIEWERS,
    })
    if (error) fail(`users row ${email}: ${error.message}`)
  }
  // Some history, so opening the room loads a full page.
  const { count } = await admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('team', TEAM)
  if ((count ?? 0) < 200) {
    const rows = Array.from({ length: 200 }, (_, n) => ({
      sender_id: ids[n % ids.length], content: `Earlier message ${n + 1}`, team: TEAM,
      created_at: new Date(Date.now() - (200 - n) * 60_000).toISOString(),
    }))
    const { error } = await admin.from('chat_messages').insert(rows)
    if (error) fail(`history: ${error.message}`)
  }
  console.log(`Ready: ${OFFICERS} officers in the ${TEAM} room, ${VIEWERS} with map access.`)
}

// ── measurements ────────────────────────────────────────────────────────────
const stats = new Map()
function record(name, ms, ok, error) {
  let s = stats.get(name)
  if (!s) stats.set(name, s = { times: [], errors: 0, lastError: '' })
  s.times.push(ms)
  if (!ok) { s.errors++; s.lastError = String(error?.message ?? error ?? '').slice(0, 120) }
}
async function timed(name, run) {
  const start = performance.now()
  try {
    const result = await run()
    const error = result?.error
    record(name, performance.now() - start, !error, error)
    return result
  } catch (error) {
    record(name, performance.now() - start, false, error)
    return { error }
  }
}
const pct = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0

const sent = new Map() // message id -> { at, hint: Set, chat: Set, badge: Set }
function delivered(kind, id, officer) {
  const m = sent.get(id)
  if (!m) return
  if (!m[kind].has(officer)) {
    m[kind].add(officer)
    record(`realtime ${kind}`, Date.now() - m.at, true)
  }
}

function report(final = false) {
  const lines = [...stats.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, s]) => {
    const t = [...s.times].sort((a, b) => a - b)
    return `${name.padEnd(26)} ${String(t.length).padStart(6)}  err ${String(s.errors).padStart(4)}  p50 ${pct(t, .5).toFixed(0).padStart(5)} ms  p95 ${pct(t, .95).toFixed(0).padStart(5)} ms  p99 ${pct(t, .99).toFixed(0).padStart(5)} ms${s.errors ? `  (${s.lastError})` : ''}`
  })
  const old = [...sent.values()].filter(m => Date.now() - m.at > 15_000)
  const expected = old.length * (OFFICERS - 1)
  const got = kind => old.reduce((n, m) => n + m[kind].size, 0)
  const share = kind => expected ? `${(100 * got(kind) / expected).toFixed(1)}%` : 'n/a'
  console.log(`\n── ${final ? 'FINAL' : new Date().toISOString().slice(11, 19)} ── ${old.length} messages checked; hinted ${share('hint')}, shown in chat ${share('chat')}, to badge ${share('badge')}`)
  console.log(lines.join('\n'))
  return { lines, delivery: { messages: old.length, hint: share('hint'), chat: share('chat'), badge: share('badge') } }
}

// ── one simulated officer ───────────────────────────────────────────────────
function officer(env, i, userId, client, endAt) {
  const timers = []
  const every = (ms, fn) => {
    const t = setTimeout(function tick() { if (Date.now() < endAt) { fn(); timers.push(setTimeout(tick, ms)) } }, Math.random() * ms)
    timers.push(t)
  }
  const deviceId = `loadtest-${pad(i)}`
  let lat = LAGOS.lat + (Math.random() - 0.5) * 0.1
  let lng = LAGOS.lng + (Math.random() - 0.5) * 0.1
  let messageIds = []
  let toMark = []
  let pendingUnread = false

  // Location every 10 s while moving.
  every(10_000, () => {
    lat += (Math.random() - 0.5) * 0.001; lng += (Math.random() - 0.5) * 0.001
    void timed('location upload', () => client.rpc('upsert_user_location', {
      p_user_id: userId, p_latitude: lat, p_longitude: lng, p_accuracy: 12, p_altitude: null,
      p_heading: Math.random() * 360, p_speed: Math.random() * 10, p_battery_level: 80, p_device_id: deviceId,
    }))
  })
  every(60_000, () => void timed('presence beat', () => client.from('users').update({ last_seen: new Date().toISOString(), is_online: true }).eq('id', userId)))
  every(120_000, () => void timed('session check', () => client.from('users').select('id, is_active, activation_status').eq('id', userId).maybeSingle()))
  every(60_000, () => void timed('sharing check', () => client.rpc('location_sharing_is_enabled', { target_user_id: userId })))
  const unread = () => timed('unread count', () => client.rpc('get_unread_message_count', { user_uuid: userId }))
  void unread()
  every(60_000, () => void unread())

  // A channel that fails to join shows up as an error line in the report.
  const joining = name => (status, error) => {
    if (status === 'SUBSCRIBED') record(`join ${name}`, 0, true)
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') record(`join ${name}`, 0, false, error ?? status)
  }
  // A message is on screen in the room once, whichever way it arrived.
  const shown = new Set()
  const own = new Set()
  const show = (id, senderId) => {
    if (!id || shown.has(id)) return
    shown.add(id)
    messageIds = [...messageIds.slice(-199), id]
    if (senderId === userId) return
    delivered('chat', id, i)
    toMark.push(id)
  }

  // Badge: new messages from others. The open room shares this listener, so
  // a message whose hint was missed still appears.
  client.channel(`chat-unread-${userId}-${randomUUID()}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `sender_id=neq.${userId}` },
      payload => {
        delivered('badge', payload.new?.id, i)
        if (payload.new?.team === TEAM) show(payload.new.id, payload.new.sender_id)
      })
    .subscribe(joining('badge listener'))

  // Chat room.
  const SELECT = '*, users:sender_id(full_name, oscar, role)'
  const room = q => q.eq('team', TEAM).is('program_id', null).is('papa_id', null)
  void timed('chat open (50 msgs)', () => room(client.from('chat_messages').select(SELECT))
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(50))
    .then(({ data }) => { messageIds = (data ?? []).map(m => m.id).reverse() })
  // The room's hint feed: an id and the kind of change. The message itself
  // is read through the API, one request per burst of hints. "realtime hint"
  // is send -> hint; "realtime chat" is send -> the message is on screen.
  const hinted = new Set()
  let hintTimer = null
  const readHinted = () => {
    hintTimer = null
    const ids = [...hinted]
    hinted.clear()
    void timed('hint read', () => room(client.from('chat_messages').select('*')).in('id', ids))
      .then(({ data }) => { for (const row of data ?? []) show(row.id, row.sender_id) })
  }
  client.channel(`chat-feed:team:${TEAM}`, { config: { private: true } })
    .on('broadcast', { event: 'message' }, ({ payload }) => {
      const id = payload?.message_id
      if (payload?.op !== 'INSERT' || !id) return
      if (!own.has(id)) delivered('hint', id, i)
      if (shown.has(id)) return
      hinted.add(id)
      hintTimer ??= setTimeout(readHinted, 50)
    })
    .subscribe(joining('room feed'))
  // Restricted messages are not hinted; the room listens for those alone.
  client.channel(`chat-data-${TEAM}-${randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter: 'is_private=eq.true' }, payload => {
      if (payload.eventType === 'INSERT' && payload.new?.team === TEAM) show(payload.new.id, payload.new.sender_id)
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_room_memberships', filter: `user_id=eq.${userId}` }, () => {})
    .subscribe(joining('room listener'))
  every(20_000, () => {
    const ids = messageIds.slice(-100)
    if (ids.length) void timed('read ticks', () => client.rpc('get_chat_message_reads', { message_ids: ids }))
  })
  every(60_000, () => {
    const ids = messageIds.slice(-100)
    if (ids.length) void timed('consistency check', () => room(client.from('chat_messages').select('id')).in('id', ids).or('is_archived.is.null,is_archived.eq.false'))
  })
  // Reading what arrives: one mark-read call per few seconds, then a re-count.
  every(4_000, () => {
    if (!toMark.length) return
    const batch = toMark.splice(0, 100)
    void timed('mark read', () => client.rpc('mark_chat_messages_read', { message_ids: batch })).then(() => {
      if (pendingUnread) return
      pendingUnread = true
      setTimeout(() => { pendingUnread = false; void unread() }, 800)
    })
  })
  // Sending: the room's rate shared across everyone.
  const perOfficerGapMs = MESSAGES_PER_MINUTE > 0 ? (60_000 * OFFICERS) / MESSAGES_PER_MINUTE : 0
  if (perOfficerGapMs) {
    const sendOne = () => {
      if (Date.now() >= endAt) return
      const id = randomUUID()
      sent.set(id, { at: Date.now(), hint: new Set(), chat: new Set(), badge: new Set() })
      own.add(id)
      shown.add(id) // the sender sees their own message straight away
      void timed('chat send', () => client.from('chat_messages').insert({
        id, sender_id: userId, content: `Load test ${new Date().toISOString()}`, mentions: [], is_private: false,
        program_id: null, papa_id: null, team: TEAM, reply_to_id: null,
      }).select(SELECT).single()).then(({ error }) => { if (error) sent.delete(id) })
      timers.push(setTimeout(sendOne, jitter(perOfficerGapMs)))
    }
    timers.push(setTimeout(sendOne, Math.random() * perOfficerGapMs))
  }

  // Map: viewers 1-2 all the time; the rest 4 minutes on, 6 off.
  if (i <= VIEWERS) {
    const always = i <= ALWAYS_VIEWING
    const phase = Math.random() * 600_000
    every(10_000, () => {
      const watching = always || ((Date.now() + phase) % 600_000) < 240_000
      if (watching) void timed('map poll', () => client.rpc('get_active_user_locations'))
    })
  }

  return async () => {
    timers.forEach(clearTimeout)
    clearTimeout(hintTimer)
    await client.from('users').update({ is_online: false }).eq('id', userId)
    await client.removeAllChannels()
  }
}

// ── run ─────────────────────────────────────────────────────────────────────
async function run() {
  const env = readEnv()
  if (!env.LOADTEST_PASSWORD) fail('Run "seed" first.')
  // Every phone keeps its own connection open. Node closes idle connections
  // after 4 s, so when 80 officers read the same new message at once most of
  // them paid for a fresh connection first (measured: 0.5 s instead of 0.2 s
  // for 80 trivial requests). Keep them open so the times are the server's.
  const dispatcherKey = Symbol.for('undici.globalDispatcher.1')
  await fetch(`${env.STAGING_URL}/auth/v1/health`).catch(() => {})
  const Dispatcher = globalThis[dispatcherKey]?.constructor
  if (Dispatcher) globalThis[dispatcherKey] = new Dispatcher({ keepAliveTimeout: 60_000, keepAliveMaxTimeout: 600_000 })
  else console.warn('Connections are not kept open: burst reads will look slower than they are.')
  const endAt = Date.now() + RAMP_MS + MINUTES * 60_000
  console.log(`${OFFICERS} officers over ${RAMP_MS / 1000}s, then ${MINUTES} min; ${MESSAGES_PER_MINUTE} messages/min; ${VIEWERS} map viewers (${ALWAYS_VIEWING} always).`)
  const stops = []
  for (let i = 1; i <= OFFICERS; i++) {
    const client = createClient(env.STAGING_URL, env.STAGING_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: true },
      realtime: { params: { eventsPerSecond: 50 } },
    })
    let session
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      const { data, error } = await timed('sign in', () => client.auth.signInWithPassword({ email: emailFor(i), password: env.LOADTEST_PASSWORD }))
      if (error) { console.warn(`sign in ${i}: ${error.message}`); await sleep(5_000 * (attempt + 1)) } else session = data.session
    }
    if (!session) { console.warn(`officer ${i} could not sign in; skipped`); continue }
    stops.push(officer(env, i, session.user.id, client, endAt))
    await sleep(RAMP_MS / OFFICERS)
  }
  const ticker = setInterval(() => report(), 60_000)
  const finish = async () => {
    clearInterval(ticker)
    const { lines, delivery } = report(true)
    const out = resolve(process.cwd(), `load-test-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`)
    writeFileSync(out, [`${OFFICERS} officers, ${MINUTES} min, ${MESSAGES_PER_MINUTE} msg/min, ${VIEWERS} viewers`, JSON.stringify(delivery), ...lines].join('\n'))
    console.log(`\nSaved ${out}`)
    await Promise.allSettled(stops.map(stop => stop()))
    process.exit(0)
  }
  process.on('SIGINT', finish)
  await sleep(Math.max(0, endAt - Date.now()) + 5_000)
  await finish()
}

if (command === 'seed') await seed()
else if (command === 'run') await run()
else console.log('Usage: node scripts/load-test.mjs seed | run [--minutes 30 --officers 50 --messages-per-minute 15 --viewers 10]')
