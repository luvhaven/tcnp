// Two-day demo mission, run end to end as the QA accounts (scripts/qa-accounts.cjs).
//
// One programme, one Papa who flies in, lodges at the Nest, speaks at the
// Theatre on two days and flies out:
//   Day 1  Eagle Square → Nest → Theatre → back to the Nest (duty ends when he is settled)
//   Day 2  Nest → Theatre → straight to Eagle Square (duty ends when he has boarded)
//
// Every write is made with the officer's own session, so the live row-level
// security applies, and the app's own API routes are used where the screens use
// them (the app must be running: APP_URL, default http://localhost:3000).
//
//   node scripts/demo-two-day-mission.cjs            run the whole mission
//   node scripts/demo-two-day-mission.cjs --cleanup  remove everything the demo created
//
// Writes the step-by-step record to deliverables/demo-run.json. Run it once at a
// time and never during a live programme.
require('@next/env').loadEnvConfig(process.cwd())
const fs = require('node:fs')
const { createClient } = require('@supabase/supabase-js')
const { createServerClient } = require('@supabase/ssr')

const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const APP = process.env.APP_URL || 'http://localhost:3000'
const PROGRAMME = 'Demo Programme · Kingdom Leaders Summit'
const PAPA = { title: 'Rev. Dr.', full_name: 'Emmanuel Adebayo (Demo)' }
const DAY1 = '2026-11-29', DAY2 = '2026-11-30'
const at = (day, hhmm) => new Date(`${day}T${hhmm}:00+01:00`).toISOString() // Lagos time
const svc = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const password = () => fs.readFileSync('.env.qa-accounts.local', 'utf8').match(/^QA_PASSWORD=(.+)$/m)[1].trim()
const pause = (ms) => new Promise(r => setTimeout(r, ms))

// Places on the route (Lagos)
const PLACES = {
  eagle: { lat: 6.5774, lng: 3.3212, label: 'Eagle Square (MMIA arrivals)' },
  road1: { lat: 6.5243, lng: 3.3507, label: 'Ikorodu Road' },
  nest: { lat: 6.4254, lng: 3.4296, label: 'Nest (Eko Hotels & Suites)' },
  road2: { lat: 6.4489, lng: 3.3907, label: 'Third Mainland Bridge' },
  theatre: { lat: 6.4797, lng: 3.3667, label: 'Theatre (The Covenant Place, Iganmu)' },
  road3: { lat: 6.5355, lng: 3.3459, label: 'Airport Road' },
  eagleDep: { lat: 6.5800, lng: 3.3240, label: 'Eagle Square (MMIA departures)' },
}

const log = []
let phase = ''
const record = (entry) => { log.push({ phase, ...entry }); const mark = entry.ok ? 'PASS' : 'FAIL'; console.log(`${mark} [${entry.who}] ${entry.name}${entry.note ? ` — ${entry.note}` : ''}`) }
async function step(who, name, fn) {
  await pause(250) // gentle on the live database: one request at a time, with a breath between steps
  try { const note = await fn(); record({ who, name, ok: true, note: note ?? '' }) }
  catch (e) { record({ who, name, ok: false, note: e.message }) }
}
const must = (r, what) => { if (r.error) throw new Error(`${what}: ${r.error.code || ''} ${r.error.message}`); return r.data }

const sessions = {}
async function as(slug) {
  if (sessions[slug]) return sessions[slug]
  const cookies = new Map()
  const c = createServerClient(url, anon, { cookies: { getAll: () => [...cookies].map(([name, value]) => ({ name, value })), setAll: v => v.forEach(({ name, value }) => cookies.set(name, value)) }, auth: { autoRefreshToken: false } })
  const { data, error } = await c.auth.signInWithPassword({ email: `qa.${slug}@tcnp-qa.test`, password: password() })
  if (error) throw new Error(`${slug} sign-in: ${error.message}`)
  const api = async (path, init = {}) => {
    const res = await fetch(APP + path, { ...init, headers: { 'content-type': 'application/json', origin: APP, cookie: [...cookies].map(([n, v]) => `${n}=${v}`).join('; '), ...(init.headers || {}) } })
    const text = await res.text(); let body = null; try { body = JSON.parse(text) } catch { body = text }
    return { status: res.status, ok: res.ok, body }
  }
  sessions[slug] = { c, id: data.user.id, api, slug }
  return sessions[slug]
}

// Notifications the officer has received for this Papa since `since`.
async function inbox(slug, since, filter = {}) {
  const o = await as(slug)
  let q = o.c.from('notifications').select('title, message, type, metadata, created_at').gte('created_at', since).order('created_at', { ascending: false })
  if (filter.journeyId) q = q.eq('journey_id', filter.journeyId)
  return must(await q, `${slug} inbox`)
}
async function expectAlert(slug, since, journeyId, kind, label) {
  for (let i = 0; i < 6; i++) {
    const rows = await inbox(slug, since, { journeyId })
    const hit = rows.find(r => r.metadata?.kind === kind)
    if (hit) return `${label}: "${hit.title}" → ${hit.metadata?.url}`
    await pause(700)
  }
  throw new Error(`${label}: no ${kind} alert`)
}
async function expectNoAlert(slug, since, journeyId, kind, label) {
  const rows = await inbox(slug, since, { journeyId })
  if (rows.some(r => r.metadata?.kind === kind)) throw new Error(`${label} was alerted but should not be`)
  return `${label}: not alerted (correct)`
}

async function moveDO(o, place, extra = {}) {
  const r = await o.c.rpc('upsert_user_location', {
    p_user_id: o.id, p_latitude: place.lat, p_longitude: place.lng, p_accuracy: 8, p_altitude: null,
    p_heading: extra.heading ?? null, p_speed: extra.speed ?? 0, p_battery_level: 82, p_device_id: '0d3a1c52-6c4e-4d7a-9b11-de1110000001',
  })
  if (r.error) throw new Error(`location upload: ${r.error.message}`)
  return place.label
}
async function commandSeesDO(doId) {
  const command = await as('command')
  const rows = must(await command.c.rpc('get_active_user_locations'), 'locations')
  return rows.find(r => r.user_id === doId) || null
}

async function sendCallSign(o, journeyId, key, label) {
  const now = new Date().toISOString()
  const isEvent = ['blue_cocktail', 'red_cocktail', 're_order'].includes(key)
  if (!isEvent) {
    const u = await o.c.from('journeys').update({ status: key, status_updated_at: now, updated_at: now }).eq('id', journeyId).select('id')
    if (u.error || !u.data?.length) throw new Error(`status refused: ${u.error?.message || 'no row'}`)
  }
  const e = await o.c.from('journey_events').insert({ journey_id: journeyId, event_type: label, triggered_by: o.id, triggered_at: now })
  if (e.error) throw new Error(`event refused: ${e.error.message}`)
  const n = await o.api('/api/journeys/notify', { method: 'POST', body: JSON.stringify({ journey_id: journeyId, event: 'call_sign', call_sign: key }) })
  if (!n.ok) throw new Error(`alert: ${n.status} ${JSON.stringify(n.body)}`)
  return `${label} sent; ${n.body.notified} officers alerted`
}

async function pickLiveFlight() {
  // A Lagos-bound or other airline flight that is in the air right now, so the
  // tracking can be shown live. The Papa form takes the ticket number.
  const candidates = [['BA 75', 'BAW75'], ['KL 587', 'KLM587'], ['AF 148', 'AFR148'], ['EK 783', 'UAE783'], ['QR 1405', 'QTR1405'], ['TK 625', 'THY625'], ['ET 901', 'ETH901'], ['LH 568', 'DLH568'], ['VS 411', 'VIR411'], ['DL 54', 'DAL54'], ['MS 875', 'MSR875'], ['AT 555', 'RAM555']]
  for (const [ticket, callsign] of candidates) {
    const r = await fetch(`https://api.adsb.lol/v2/callsign/${callsign}`, { headers: { 'User-Agent': 'TCNP-Protocol-Flight-Watch/1.0' } }).then(x => x.json()).catch(() => null)
    const ac = r?.ac?.find(a => typeof a.lat === 'number' && a.alt_baro !== 'ground')
    if (ac) return { ticket, callsign, airline: ticket.split(' ')[0] }
    await pause(300)
  }
  // Otherwise any British Airways flight in the air.
  const os = await fetch('https://opensky-network.org/api/states/all').then(x => x.json()).catch(() => null)
  const baw = os?.states?.map(s => (s[1] || '').trim()).find(cs => /^BAW\d{1,4}$/.test(cs))
  if (baw) return { ticket: `BA ${baw.slice(3)}`, callsign: baw, airline: 'BA' }
  return { ticket: 'BA 75', callsign: 'BAW75', airline: 'BA' }
}

async function cleanup() {
  const { data: programmes } = await svc.from('programs').select('id').eq('name', PROGRAMME)
  const pids = (programmes || []).map(p => p.id)
  const { data: papas } = await svc.from('papas').select('id').ilike('full_name', '%(Demo)%')
  const papaIds = (papas || []).map(p => p.id)
  const { data: journeys } = pids.length ? await svc.from('journeys').select('id').in('program_id', pids) : { data: [] }
  const jids = (journeys || []).map(j => j.id)
  const del = async (table, col, ids) => { if (!ids.length) return; const r = await svc.from(table).delete().in(col, ids); console.log('delete', table, r.error?.message || 'ok') }
  await del('notifications', 'journey_id', jids)
  for (const t of ['incidents', 'journey_events', 'journey_cheetahs', 'journey_duty_officers', 'journey_papas']) await del(t, 'journey_id', jids)
  await del('journeys', 'id', jids)
  const { data: timelines } = pids.length ? await svc.from('alpha_arrival_timelines').select('id').in('program_id', pids) : { data: [] }
  await del('alpha_arrival_timeline_items', 'timeline_id', (timelines || []).map(t => t.id))
  await del('alpha_arrival_timelines', 'program_id', pids)
  const { data: arrangements } = pids.length ? await svc.from('seat_arrangements').select('id').in('program_id', pids) : { data: [] }
  await del('seat_assignments', 'arrangement_id', (arrangements || []).map(a => a.id))
  for (const t of ['seat_arrangements', 'papa_meal_orders', 'program_menus', 'compliance_posts', 'media_assets', 'equipment', 'tango_driver_assignments', 'papa_accommodations', 'mission_requests']) await del(t, 'program_id', pids)
  const { data: rooms } = await svc.from('nest_rooms').select('id').ilike('room_number', '%DEMO%')
  await del('nest_room_stays', 'room_id', (rooms || []).map(r => r.id))
  await del('nest_rooms', 'id', (rooms || []).map(r => r.id))
  const { data: days } = pids.length ? await svc.from('program_days').select('id').in('program_id', pids) : { data: [] }
  const { data: sess } = days?.length ? await svc.from('program_sessions').select('id').in('day_id', days.map(d => d.id)) : { data: [] }
  await del('session_speakers', 'session_id', (sess || []).map(s => s.id))
  await del('program_sessions', 'day_id', (days || []).map(d => d.id))
  await del('program_days', 'program_id', pids)
  await del('title_assignments', 'program_id', pids)
  await del('unit_programme_grants', 'program_id', pids)
  const { data: legsOwners } = papaIds.length ? await svc.from('flight_itineraries').select('id').in('papa_id', papaIds) : { data: [] }
  await del('flight_legs', 'itinerary_id', (legsOwners || []).map(i => i.id))
  await del('flight_itineraries', 'papa_id', papaIds)
  await del('papas', 'id', papaIds)
  const r1 = await svc.from('training_schedules').delete().ilike('topic', '%(Demo)%'); console.log('delete training', r1.error?.message || 'ok')
  const { data: cheetahs } = await svc.from('cheetahs').select('id').ilike('reg_no', 'DEMO-%')
  await del('cheetahs', 'id', (cheetahs || []).map(c => c.id))
  const { data: drivers } = await svc.from('tango_drivers').select('id').ilike('full_name', '%(Demo)%')
  await del('tango_driver_licences', 'driver_id', (drivers || []).map(d => d.id))
  const r2 = await svc.from('tango_drivers').delete().ilike('full_name', '%(Demo)%'); console.log('delete drivers', r2.error?.message || 'ok')
  const r3 = await svc.from('eagle_squares').delete().ilike('name', '%(Demo)%'); console.log('delete eagle squares', r3.error?.message || 'ok')
  await del('programs', 'id', pids)
  const { data: qa } = await svc.from('users').select('id').like('email', '%@tcnp-qa.test')
  await del('user_locations', 'user_id', (qa || []).map(u => u.id))
}

async function databaseIsQuiet() {
  const times = []
  for (let i = 0; i < 3; i++) { const t = Date.now(); await svc.from('programs').select('id').limit(1); times.push(Date.now() - t); await pause(300) }
  const median = times.sort((a, b) => a - b)[1]
  console.log(`database read time: ${median} ms`)
  return median < 1500
}

async function main() {
  if (!process.argv.includes('--force') && !(await databaseIsQuiet())) {
    console.log('The live database is busy (reads over 1.5 s). Not running now; try again later or pass --force.')
    process.exitCode = 2
    return
  }
  const ids = {}
  const officerIds = {}
  for (const slug of ['admin', 'command', 'head-of-command', 'head-of-operations', 'head-alpha', 'alpha', 'head-tango', 'tango', 'head-victor', 'victor', 'head-nest', 'nest', 'head-den', 'den', 'head-serial', 'serial', 'head-compliance', 'compliance', 'head-welfare', 'welfare', 'head-training', 'training', 'delta-1', 'delta-2', 'viewer']) officerIds[slug] = (await as(slug)).id
  const admin = await as('admin'), command = await as('command'), delta = await as('delta-1')
  const theatre = must(await svc.from('theatres').select('id, name').ilike('name', '%Covenant Place%').limit(1).single(), 'theatre')
  const nest = must(await svc.from('nests').select('id, name').ilike('name', 'Eko Hotels%').limit(1).single(), 'nest')
  const flight = await pickLiveFlight()
  const runStart = new Date().toISOString()

  // ── 1. Planning ──────────────────────────────────────────────────────────
  phase = '1. Planning (Command / Admin)'
  await step('Admin', 'Creates the programme and sets it Active', async () => {
    ids.program = must(await admin.c.from('programs').insert({ name: PROGRAMME, description: 'Two-day demo: one Papa, Eagle Square → Nest → Theatre, then Theatre → Eagle Square.', theatre_id: theatre.id, start_date: DAY1, end_date: DAY2, status: 'active' }).select('id').single(), 'programme').id
    return `${PROGRAMME} at ${theatre.name}, ${DAY1} to ${DAY2}`
  })
  await step('Admin', 'Registers the Papa with his flight number', async () => {
    const now = Date.now()
    const papa = must(await admin.c.from('papas').insert({
      ...PAPA, program_id: ids.program, nationality: 'Nigerian', organization: 'Demo Ministries', position: 'Guest Speaker',
      flight_number: flight.ticket, airline: flight.airline, arrival_city: 'Lagos', arrival_country: 'Nigeria',
      flight_departure_time: new Date(now - 60 * 60 * 1000).toISOString(), flight_arrival_time: new Date(now + 3 * 60 * 60 * 1000).toISOString(),
      arrival_date: DAY1, departure_date: DAY2, entourage_count: 1, mic_preference: 'Lapel', needs_water_on_stage: true, water_temperature: 'Room temperature',
      food_preferences: 'Light meals, no pepper', speaking_schedule: [{ day: 'Day 1', time: '17:00', topic: 'Evening Service' }, { day: 'Day 2', time: '10:00', topic: 'Leadership Session' }],
    }).select('id').single(), 'papa')
    ids.papa = papa.id
    const legs = must(await svc.from('flight_itineraries').select('id, status, flight_legs(flight_number, adsb_callsign)').eq('papa_id', ids.papa), 'itinerary')
    return `flight ${flight.ticket} (broadcasts as ${flight.callsign}); flight record created automatically: ${legs.length ? legs[0].flight_legs?.map(l => l.flight_number).join(', ') : 'NONE'}`
  })
  await step('Admin', 'Builds the speaking schedule (two days, one session each)', async () => {
    const d1 = must(await admin.c.from('program_days').insert({ program_id: ids.program, date: DAY1, title: 'Day 1' }).select('id').single(), 'day 1')
    const d2 = must(await admin.c.from('program_days').insert({ program_id: ids.program, date: DAY2, title: 'Day 2' }).select('id').single(), 'day 2')
    const s1 = must(await admin.c.from('program_sessions').insert({ day_id: d1.id, title: 'Evening Service', session_type: 'evening', start_time: '17:00', end_time: '19:00', venue: theatre.name }).select('id').single(), 'session 1')
    const s2 = must(await admin.c.from('program_sessions').insert({ day_id: d2.id, title: 'Leadership Session', session_type: 'morning', start_time: '10:00', end_time: '12:00', venue: theatre.name }).select('id').single(), 'session 2')
    must(await admin.c.from('session_speakers').insert([{ session_id: s1.id, papa_id: ids.papa, topic: 'Evening Service', time_slot: '17:30', duration_minutes: 60, is_keynote: true }, { session_id: s2.id, papa_id: ids.papa, topic: 'Leadership Session', time_slot: '10:30', duration_minutes: 60, is_keynote: true }]), 'speakers')
    return 'Day 1 Evening Service 17:00, Day 2 Leadership Session 10:00'
  })
  await step('Admin', 'Assigns the officers to the programme', async () => {
    const officers = Object.entries(officerIds).filter(([slug]) => slug !== 'viewer').map(([, id]) => id)
    const r = await admin.api('/api/admin/bulk-assign-program', { method: 'POST', body: JSON.stringify({ officer_ids: officers, program_id: ids.program }) })
    if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 200)}`)
    const n = must(await svc.from('current_title_assignments').select('user_id', { count: 'exact' }).eq('program_id', ids.program).eq('is_active', true), 'assignments')
    return `${n.length} officers on the programme team`
  })

  // ── 2. Units prepare ─────────────────────────────────────────────────────
  phase = '2. Units prepare (before arrival)'
  const UNIT_TEAMS = [['alpha', 'head-alpha', 'alpha', 'Head, Alpha Oscar'], ['tango', 'head-tango', 'tango', 'Head, Tango Oscar'], ['victor', 'head-victor', 'victor', 'Head, Victor Oscar'], ['november_nest', 'head-nest', 'nest', 'Head, November (Nest)'], ['november_den', 'head-den', 'den', 'Head, November (Den)'], ['serial', 'head-serial', 'serial', 'Head, Serial Oscar'], ['compliance', 'head-compliance', 'compliance', 'Head, Compliance Oscar'], ['welfare', 'head-welfare', 'welfare', 'Head, Welfare Oscar']]
  for (const [unit, head, member, who] of UNIT_TEAMS) {
    await step(who, `Adds their officer to the programme team (${unit.replace('_', ' ')})`, async () => {
      const h = await as(head)
      const r = await h.c.rpc('unit_set_programme_grant', { unit_slug: unit, target_program: ids.program, target_user: officerIds[member], granted: true })
      if (r.error) throw new Error(r.error.message)
      const ok = await (await as(member)).c.rpc('can_work_unit_programme', { unit_slug: unit, target_program: ids.program })
      if (ok.error || ok.data !== true) throw new Error(`member still cannot work the programme (${ok.error?.message || ok.data})`)
      return 'member can now work this programme'
    })
  }
  await step('Head, Alpha Oscar', 'Adds the Eagle Square (airport)', async () => {
    ids.eagle = must(await (await as('head-alpha')).c.from('eagle_squares').insert({ name: 'Murtala Muhammed International Airport (Demo)', code: 'LOS', city: 'Lagos', country: 'Nigeria', latitude: PLACES.eagle.lat, longitude: PLACES.eagle.lng, notes: 'Arrivals hall, Terminal 1' }).select('id').single(), 'eagle square').id
    return 'MMIA Lagos (LOS)'
  })
  await step('Head, Alpha Oscar', "Starts the Papa's arrival timeline and ticks the early milestones", async () => {
    const ha = await as('head-alpha')
    const r = await ha.c.rpc('alpha_start_arrival_timeline', { target_papa: ids.papa, target_program: ids.program })
    if (r.error) throw new Error(r.error.message)
    const timeline = must(await ha.c.from('alpha_arrival_timelines').select('id').eq('program_id', ids.program).eq('papa_id', ids.papa).single(), 'timeline')
    ids.timeline = timeline.id
    must(await ha.c.from('alpha_arrival_timelines').update({ eagle_square_id: ids.eagle }).eq('id', timeline.id), 'set eagle square')
    const items = must(await ha.c.from('alpha_arrival_timeline_items').select('id, milestone_key, label').eq('timeline_id', timeline.id).order('offset_minutes'), 'items')
    ids.timelineItems = items
    const alpha = await as('alpha')
    const early = items.filter(i => i.milestone_key !== 'on_landing' && !/landing/i.test(i.label))
    for (const item of early) { const t = await alpha.c.rpc('alpha_tick_timeline_item', { target_item: item.id, is_done: true, item_note: 'Done (demo)' }); if (t.error) throw new Error(`tick ${item.label}: ${t.error.message}`) }
    return `${items.length} milestones; Alpha officer ticked ${early.length} (all but "on landing")`
  })
  await step('Head, Tango Oscar', 'Adds the Cheetah (vehicle) and driver, and books them for the programme', async () => {
    const ht = await as('head-tango')
    ids.cheetah = must(await ht.c.from('cheetahs').insert({ reg_no: 'DEMO-001-LG', registration_number: 'DEMO-001-LG', call_sign: 'Cheetah 1 (Demo)', name: 'Cheetah 1 (Demo)', make: 'Toyota', model: 'Land Cruiser Prado', color: 'Black', capacity: 6, program_id: ids.program, current_status: 'idle' }).select('id').single(), 'cheetah').id
    ids.driver = must(await ht.c.from('tango_drivers').insert({ full_name: 'Musa Ibrahim (Demo)', phone: '+2348000000101', engagement_type: 'internal', status: 'available' }).select('id').single(), 'driver').id
    must(await ht.c.from('tango_driver_licences').insert({ driver_id: ids.driver, licence_number: 'LAG-DEMO-0101', licence_class: 'C', issued_on: '2024-01-15', expires_on: '2029-01-14', verified_by: ht.id, verified_at: new Date().toISOString() }), 'licence')
    must(await ht.c.from('tango_driver_assignments').insert({ program_id: ids.program, driver_id: ids.driver, cheetah_id: ids.cheetah, role: 'primary', starts_at: at(DAY1, '08:00'), ends_at: at(DAY2, '18:00') }), 'driver assignment')
    return 'Cheetah 1 (Toyota Prado) with driver Musa Ibrahim'
  })
  await step('Head, November (Nest)', 'Books the Papa into the Nest and prepares the room', async () => {
    const hn = await as('head-nest')
    must(await hn.c.from('papa_accommodations').insert({ papa_id: ids.papa, program_id: ids.program, nest_id: nest.id, hotel_name: nest.name, location: 'Victoria Island, Lagos', room_info: 'Suite 1201', check_in: at(DAY1, '15:00'), check_out: at(DAY2, '09:00'), distance_km: 14, travel_duration_mins: 35 }), 'accommodation')
    ids.room = must(await hn.c.from('nest_rooms').insert({ nest_id: nest.id, room_number: '1201-DEMO', name: 'Suite 1201', room_type: 'suite', floor: '12', status: 'ready' }).select('id').single(), 'room').id
    ids.stay = must(await hn.c.from('nest_room_stays').insert({ room_id: ids.room, papa_id: ids.papa, program_id: ids.program, planned_check_in: at(DAY1, '15:00'), planned_check_out: at(DAY2, '09:00'), status: 'planned' }).select('id').single(), 'stay').id
    return `${nest.name}, Suite 1201, check-in ${DAY1} 15:00, check-out ${DAY2} 09:00`
  })
  await step('Head, Victor Oscar', 'Publishes Day 1 seating with the Papa in A1', async () => {
    const hv = await as('head-victor')
    const arr = must(await hv.c.from('seat_arrangements').insert({ program_id: ids.program, theatre_id: theatre.id, arrangement_date: DAY1, session_name: 'Day 1 · Evening Service', session_order: 1, layout: { rows: [{ label: 'A', seats: ['A1', 'A2', 'A3', 'A4'] }, { label: 'B', seats: ['B1', 'B2', 'B3', 'B4'] }] } }).select('id').single(), 'arrangement')
    must(await hv.c.from('seat_assignments').insert({ arrangement_id: arr.id, row_label: 'A', seat_label: 'A1', papa_id: ids.papa }), 'seat')
    return 'Row A, seat A1'
  })
  await step('Head, November (Den)', "Sets the Den menu of the day and takes the Papa's meal order", async () => {
    const hd = await as('head-den')
    const menu = must(await hd.c.from('program_menus').insert({ program_id: ids.program, menu_date: DAY1, meal_type: 'dinner', title: 'Day 1 Dinner (Den)', items: [{ name: 'Grilled fish' }, { name: 'Steamed vegetables' }, { name: 'Fruit platter' }], is_menu_of_day: true }).select('id').single(), 'menu')
    must(await (await as('den')).c.from('papa_meal_orders').insert({ program_id: ids.program, papa_id: ids.papa, menu_id: menu.id, order_date: DAY1, meal_type: 'dinner', selected_items: ['Grilled fish', 'Fruit platter'], note: 'No pepper' }), 'meal order')
    return 'menu set by the Den head; order taken by a Den officer'
  })
  await step('Head, Compliance Oscar', 'Posts the outfit of the day', async () => {
    must(await (await as('head-compliance')).c.from('compliance_posts').insert({ post_type: 'outfit_of_day', title: 'Day 1: Black suit, white shirt, orange tie', body: 'All officers on duty. Badges visible.', image_paths: [], program_id: ids.program, event_date: DAY1 }), 'post')
    return 'Day 1 outfit posted'
  })
  await step('Head, Training Oscar', 'Schedules the pre-programme briefing', async () => {
    must(await (await as('head-training')).c.from('training_schedules').insert({ topic: 'Duty officer briefing (Demo)', description: 'Route, call signs and Broken Arrow drill for the Kingdom Leaders Summit.', location: theatre.name, session_date: DAY1, start_time: '09:00', end_time: '10:00', speakers: ['Head of Operations'], resources: [] }), 'training')
    return `${DAY1} 09:00`
  })
  await step('Head of Command', 'Issues a radio (Echo equipment) to the duty officer', async () => {
    must(await (await as('head-of-command')).c.from('equipment').insert({ program_id: ids.program, name: 'Two-way radio (Demo)', type: 'radio', quantity: 1, assigned_to: delta.id, serial_number: 'RAD-DEMO-01', location: 'Command desk' }), 'equipment')
    return 'one radio to the DO'
  })

  // ── 3. Flight tracking ───────────────────────────────────────────────────
  phase = '3. Flight tracking (before landing)'
  for (const [slug, who] of [['command', 'Command'], ['admin', 'Admin'], ['head-alpha', 'Head, Alpha Oscar'], ['alpha', 'Alpha officer']]) {
    await step(who, "Opens the live flight map and finds the Papa's flight", async () => {
      const r = await (await as(slug)).api('/api/flights/watch')
      if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 160)}`)
      const f = r.body.flights.find(x => x.papaName === PAPA.full_name)
      if (!f) throw new Error(`Papa's flight not in the watch list (${r.body.flights.length} flights)`)
      if (!f.state) return `listed; aircraft not transmitting right now (source ${r.body.source})`
      return `live: ${f.state.callsign} at ${Math.round(f.state.altitudeMeters * 3.281)} ft, ${Math.round(f.state.speedMetersPerSecond * 1.944)} kt, position ${f.state.ageSeconds}s old, via ${f.source}; refresh every ${r.body.refreshAfterSeconds}s`
    })
  }
  await step('Viewer', 'Cannot open flight tracking', async () => {
    const r = await (await as('viewer')).api('/api/flights/watch')
    if (r.ok) throw new Error('viewer can track flights'); return `refused (${r.status})`
  })
  await step('Alpha officer', 'Can read the Papa record (he has a flight number)', async () => {
    const r = must(await (await as('alpha')).c.from('papas').select('flight_number').eq('id', ids.papa), 'papa')
    if (!r.length) throw new Error('Alpha cannot read the Papa'); return `flight ${r[0].flight_number}`
  })
  await step('Viewer', 'Cannot read the Papa record', async () => {
    const r = await (await as('viewer')).c.from('papas').select('id').eq('id', ids.papa)
    if (r.data?.length) throw new Error('viewer can read the Papa'); return 'hidden'
  })

  // ── 4. Day 1 journey ─────────────────────────────────────────────────────
  phase = '4. Day 1: Eagle Square → Nest → Theatre → Nest'
  let since = new Date().toISOString()
  await step('Command', 'Creates the Day 1 journey (Eagle Square → Theatre, via the Nest)', async () => {
    ids.j1 = must(await command.c.from('journeys').insert({
      papa_id: ids.papa, program_id: ids.program, assigned_cheetah_id: ids.cheetah, journey_type: 'airport_to_nest_to_theatre',
      origin: 'Eagle Square', destination: 'Theatre', assigned_eagle_square_id: ids.eagle, assigned_nest_id: nest.id, assigned_theatre_id: theatre.id,
      etd: at(DAY1, '14:00'), eta: at(DAY1, '16:45'), scheduled_departure: at(DAY1, '14:00'), start_date: DAY1, end_date: DAY1, status: 'planned',
      notes: 'Day 1: receive at Eagle Square, lodge at the Nest, Evening Service at the Theatre, return to the Nest.',
    }).select('id').single(), 'journey').id
    return 'planned'
  })
  await step('Command', 'Assigns the duty officer (DO) through the app', async () => {
    const r = await command.api('/api/journey-duty-officers', { method: 'POST', body: JSON.stringify({ journey_id: ids.j1, officers: [{ user_id: delta.id, is_lead: true }] }) })
    if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 160)}`)
    return 'QA · Delta Officer One is lead DO'
  })
  await step('Head, Tango Oscar', 'Confirms the Cheetah and driver for the journey', async () => {
    const ht = await as('head-tango')
    const existing = must(await ht.c.from('journey_cheetahs').select('id').eq('journey_id', ids.j1).eq('cheetah_id', ids.cheetah), 'journey cheetah')
    const patch = { driver_id: ids.driver, driver_name: 'Musa Ibrahim (Demo)', driver_phone: '+2348000000101', status: 'confirmed', assignment_role: 'primary' }
    if (existing.length) must(await ht.c.from('journey_cheetahs').update(patch).eq('id', existing[0].id), 'update')
    else must(await ht.c.from('journey_cheetahs').insert({ journey_id: ids.j1, cheetah_id: ids.cheetah, ...patch }), 'insert')
    return existing.length ? 'primary Cheetah row (made automatically) now has the driver' : 'Cheetah booked'
  })
  await step('DO', 'Receives the assignment alert', async () => {
    await pause(1200)
    const n = must(await delta.c.from('notifications').select('title, metadata').eq('journey_id', ids.j1), 'inbox')
    const hit = n.find(x => x.metadata?.kind === 'do_assignment')
    if (!hit) throw new Error('no assignment notification'); return `"${hit.title}"`
  })
  for (const [slug, who] of [['head-victor', 'Victor head'], ['head-nest', 'Nest head'], ['head-tango', 'Tango head']]) {
    await step(who, 'Can now see the Papa (journey names their place)', async () => {
      const r = must(await (await as(slug)).c.from('papas').select('id').eq('id', ids.papa), 'papa')
      if (!r.length) throw new Error('cannot see the Papa'); return 'visible'
    })
  }
  await step('DO', 'Accepts the duty; Command is told', async () => {
    const r = await delta.c.from('journey_duty_officers').update({ status: 'acknowledged', acknowledged_at: new Date().toISOString() }).eq('journey_id', ids.j1).eq('user_id', delta.id).select('status')
    if (r.error || !r.data?.length) throw new Error(`accept refused: ${r.error?.message || 'no row'}`)
    const n = await delta.api('/api/journeys/notify', { method: 'POST', body: JSON.stringify({ journey_id: ids.j1, event: 'acknowledged' }) })
    if (!n.ok) throw new Error(`alert ${n.status}`)
    return await expectAlert('command', since, ids.j1, 'journey_accepted', 'Command')
  })
  await step('DO', 'Turns location on at Eagle Square', async () => {
    const r = await delta.api('/api/location-sharing', { method: 'POST', body: JSON.stringify({ enabled: true, userId: delta.id }) })
    if (!r.ok || r.body.enabled !== true) throw new Error(`${r.status} ${JSON.stringify(r.body)}`)
    return await moveDO(delta, PLACES.eagle)
  })
  await step('Command', "Sees the DO's live pin on Live Tracking", async () => {
    const pin = await commandSeesDO(delta.id)
    if (!pin) throw new Error('DO not on the map'); return `pin at ${pin.latitude.toFixed(4)}, ${pin.longitude.toFixed(4)}`
  })
  for (const [slug, who] of [['head-of-operations', 'Head of Operations'], ['admin', 'Admin']]) {
    await step(who, "Sees the DO's live pin", async () => {
      const rows = must(await (await as(slug)).c.rpc('get_active_user_locations'), 'locations')
      if (!rows.some(r => r.user_id === delta.id)) throw new Error('cannot see the DO'); return 'visible'
    })
  }
  for (const [slug, who] of [['alpha', 'Alpha officer'], ['viewer', 'Viewer'], ['delta-2', 'Another DO']]) {
    await step(who, "Cannot see the DO's location (Command and Admin only)", async () => {
      const rows = must(await (await as(slug)).c.rpc('get_active_user_locations'), 'locations')
      if (rows.some(r => r.user_id === delta.id)) throw new Error('can see the DO'); return 'hidden'
    })
  }
  await step('Alpha officer', 'Ticks "on landing": Papa received at Eagle Square', async () => {
    const item = ids.timelineItems.find(i => i.milestone_key === 'on_landing' || /landing/i.test(i.label))
    if (!item) return 'no on-landing milestone in this timeline'
    const t = await (await as('alpha')).c.rpc('alpha_tick_timeline_item', { target_item: item.id, is_done: true, item_note: 'Papa received; bags tagged (demo)' })
    if (t.error) throw new Error(t.error.message); return item.label
  })
  await step('Serial officer', 'Uploads the arrival photo', async () => {
    const s = await as('serial')
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
    const path = `${ids.program}/demo-arrival-${Date.now()}.png`
    const up = await s.c.storage.from('serial-media').upload(path, png, { contentType: 'image/png' })
    if (up.error) throw new Error(`upload: ${up.error.message}`)
    must(await s.c.from('media_assets').insert({ program_id: ids.program, papa_id: ids.papa, uploaded_by: s.id, title: 'Arrival at Eagle Square', caption: 'Papa received at MMIA', category: 'arrival', media_type: 'image', storage_path: path, taken_at: new Date().toISOString() }), 'media')
    return 'raw photo in the arrival album'
  })
  since = new Date().toISOString()
  await step('DO', 'Cocktail: Papa in transit from Eagle Square', async () => sendCallSign(delta, ids.j1, 'cocktail', 'Cocktail'))
  await step('Alerts', 'Command, Alpha and the Nest are told the Papa has left Eagle Square', async () => {
    return [await expectAlert('command', since, ids.j1, 'journey_call_sign', 'Command'), await expectAlert('head-of-operations', since, ids.j1, 'journey_call_sign', 'Head of Operations'), await expectAlert('admin', since, ids.j1, 'journey_call_sign', 'Admin'), await expectAlert('head-alpha', since, ids.j1, 'journey_call_sign', 'Alpha head'), await expectAlert('alpha', since, ids.j1, 'journey_call_sign', 'Alpha officer'), await expectAlert('head-nest', since, ids.j1, 'journey_call_sign', 'Nest head'), await expectNoAlert('head-victor', since, ids.j1, 'journey_call_sign', 'Victor head')].join(' | ')
  })
  await step('DO', 'Location moves en route, then arrives at the Nest', async () => { await moveDO(delta, PLACES.road1, { speed: 14, heading: 150 }); await pause(500); return moveDO(delta, PLACES.nest) })
  await step('Head, November (Nest)', 'Checks the Papa in (Suite 1201)', async () => {
    const r = await (await as('head-nest')).c.from('nest_room_stays').update({ status: 'checked_in', actual_check_in: new Date().toISOString() }).eq('id', ids.stay).select('status')
    if (r.error || !r.data?.length) throw new Error(`check-in refused: ${r.error?.message || 'no row'}`); return 'checked in'
  })
  since = new Date().toISOString()
  await step('DO', 'First Course: Papa leaves the Nest for the Theatre', async () => sendCallSign(delta, ids.j1, 'first_course', 'First Course'))
  await step('Alerts', 'Victor and the Nest are told the Papa is on his way', async () => [await expectAlert('head-victor', since, ids.j1, 'journey_call_sign', 'Victor head'), await expectAlert('head-nest', since, ids.j1, 'journey_call_sign', 'Nest head'), await expectAlert('victor', since, ids.j1, 'journey_call_sign', 'Victor officer on the programme')].join(' | '))
  await step('DO', 'Blue Cocktail: mild traffic on the bridge', async () => { await moveDO(delta, PLACES.road2, { speed: 6, heading: 300 }); return sendCallSign(delta, ids.j1, 'blue_cocktail', 'Blue Cocktail') })
  await step('Alerts', 'Traffic reports go to Command only, not to the units', async () => [await expectAlert('command', since, ids.j1, 'journey_call_sign', 'Command'), await expectNoAlert('head-alpha', since, ids.j1, 'journey_call_sign', 'Alpha head')].join(' | '))
  since = new Date().toISOString()
  await step('DO', 'Chapman: arrived at the Theatre gate', async () => { await moveDO(delta, PLACES.theatre); return sendCallSign(delta, ids.j1, 'chapman', 'Chapman') })
  await step('Alerts', 'Victor is told the Papa is at the gate', async () => expectAlert('head-victor', since, ids.j1, 'journey_call_sign', 'Victor head'))
  await step('Command', 'Sees the Day 1 timeline so far', async () => {
    const ev = must(await command.c.from('journey_events').select('event_type').eq('journey_id', ids.j1).order('triggered_at'), 'events')
    return ev.map(e => e.event_type).join(' → ')
  })
  await step('Head, Welfare Oscar', 'Sounds "Food is Ready" for the programme team', async () => {
    const r = await (await as('head-welfare')).api('/api/welfare/food-ready', { method: 'POST', body: JSON.stringify({ program_id: ids.program, note: 'Dinner is served at the Den (demo).' }) })
    if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 160)}`)
    return `sent to the programme team (${r.body.sent ?? r.body.count ?? 'ok'})`
  })
  since = new Date().toISOString()
  await step('DO', 'After the session: starts the return escort to the Nest', async () => {
    const r = await delta.c.rpc('start_do_return', { target_journey_id: ids.j1, return_destination: 'nest' })
    if (r.error) throw new Error(r.error.message)
    const n = await delta.api('/api/journeys/notify', { method: 'POST', body: JSON.stringify({ journey_id: ids.j1, event: 'return_started' }) })
    if (!n.ok) throw new Error(`alert ${n.status}`)
    return `status Dessert; ${n.body.notified} officers alerted`
  })
  await step('Alerts', 'The Nest is told the Papa is on his way back', async () => expectAlert('head-nest', since, ids.j1, 'journey_return', 'Nest head'))
  await step('DO', 'Arrives back at the Nest', async () => { await moveDO(delta, PLACES.road2, { speed: 12 }); await pause(500); return moveDO(delta, PLACES.nest) })
  since = new Date().toISOString()
  await step('DO', 'Confirms "Papa is settled at the Nest": Day 1 duty complete', async () => {
    const r = await delta.c.rpc('complete_do_journey', { target_journey_id: ids.j1, completion_reason: 'nest_settled' })
    if (r.error) throw new Error(r.error.message)
    const n = await delta.api('/api/journeys/notify', { method: 'POST', body: JSON.stringify({ journey_id: ids.j1, event: 'completed' }) })
    if (!n.ok) throw new Error(`alert ${n.status}`)
    const j = must(await svc.from('journeys').select('status, do_completion_reason').eq('id', ids.j1).single(), 'journey')
    return `${j.status} (${j.do_completion_reason}); ${n.body.notified} officers alerted`
  })
  await step('Alerts', 'Command and the Nest are told Day 1 is complete', async () => [await expectAlert('command', since, ids.j1, 'journey_completed', 'Command'), await expectAlert('head-nest', since, ids.j1, 'journey_completed', 'Nest head')].join(' | '))
  await step('DO', 'Turns location off and leaves', async () => {
    const r = await delta.api('/api/location-sharing', { method: 'POST', body: JSON.stringify({ enabled: false, userId: delta.id }) })
    if (!r.ok) throw new Error(`${r.status}`)
    await pause(800)
    if (await commandSeesDO(delta.id)) throw new Error('DO still on the map'); return 'pin removed from Live Tracking'
  })
  await step('Command', 'Day 1 timeline ends with the completion entry', async () => {
    const ev = must(await command.c.from('journey_events').select('event_type, description').eq('journey_id', ids.j1).order('triggered_at'), 'events')
    const last = ev[ev.length - 1]
    if (last?.event_type !== 'checkpoint_update') throw new Error('no completion entry')
    return ev.map(e => e.event_type).join(' → ')
  })

  // ── 5. Day 2 journey ─────────────────────────────────────────────────────
  phase = '5. Day 2: Nest → Theatre → Eagle Square'
  since = new Date().toISOString()
  await step('Command', 'Creates the Day 2 journey (Nest → Theatre, then Eagle Square)', async () => {
    ids.j2 = must(await command.c.from('journeys').insert({
      papa_id: ids.papa, program_id: ids.program, assigned_cheetah_id: ids.cheetah, journey_type: 'airport_to_nest_to_theatre',
      origin: 'Nest', destination: 'Theatre', assigned_eagle_square_id: ids.eagle, assigned_nest_id: nest.id, assigned_theatre_id: theatre.id,
      etd: at(DAY2, '09:15'), eta: at(DAY2, '09:50'), scheduled_departure: at(DAY2, '09:15'), start_date: DAY2, end_date: DAY2, status: 'planned',
      notes: 'Day 2: pick up at the Nest, Leadership Session, straight to Eagle Square for departure.',
    }).select('id').single(), 'journey').id
    return 'planned'
  })
  await step('Command', 'Assigns the same DO', async () => {
    const r = await command.api('/api/journey-duty-officers', { method: 'POST', body: JSON.stringify({ journey_id: ids.j2, officers: [{ user_id: delta.id, is_lead: true }] }) })
    if (!r.ok) throw new Error(`${r.status}`); return 'lead DO assigned'
  })
  await step('Head, Tango Oscar', 'Confirms the Cheetah and driver', async () => {
    const ht = await as('head-tango')
    const existing = must(await ht.c.from('journey_cheetahs').select('id').eq('journey_id', ids.j2).eq('cheetah_id', ids.cheetah), 'journey cheetah')
    const patch = { driver_id: ids.driver, driver_name: 'Musa Ibrahim (Demo)', driver_phone: '+2348000000101', status: 'confirmed', assignment_role: 'primary' }
    if (existing.length) must(await ht.c.from('journey_cheetahs').update(patch).eq('id', existing[0].id), 'update')
    else must(await ht.c.from('journey_cheetahs').insert({ journey_id: ids.j2, cheetah_id: ids.cheetah, ...patch }), 'insert')
    return 'Cheetah 1 with driver Musa Ibrahim'
  })
  await step('DO', 'Accepts the Day 2 duty and turns location on at the Nest', async () => {
    const r = await delta.c.from('journey_duty_officers').update({ status: 'acknowledged', acknowledged_at: new Date().toISOString() }).eq('journey_id', ids.j2).eq('user_id', delta.id).select('status')
    if (r.error || !r.data?.length) throw new Error('accept refused')
    await delta.api('/api/journeys/notify', { method: 'POST', body: JSON.stringify({ journey_id: ids.j2, event: 'acknowledged' }) })
    const l = await delta.api('/api/location-sharing', { method: 'POST', body: JSON.stringify({ enabled: true, userId: delta.id }) })
    if (!l.ok) throw new Error('location')
    await moveDO(delta, PLACES.nest)
    const pin = await commandSeesDO(delta.id)
    if (!pin) throw new Error('Command cannot see the DO'); return 'accepted; Command sees the DO at the Nest'
  })
  await step('Head, November (Nest)', 'Checks the Papa out of the Nest', async () => {
    const r = await (await as('head-nest')).c.from('nest_room_stays').update({ status: 'checked_out', actual_check_out: new Date().toISOString() }).eq('id', ids.stay).select('status')
    if (r.error || !r.data?.length) throw new Error(`check-out refused: ${r.error?.message || 'no row'}`); return 'checked out'
  })
  since = new Date().toISOString()
  await step('DO', 'First Course: leaves the Nest for the Theatre', async () => sendCallSign(delta, ids.j2, 'first_course', 'First Course'))
  await step('Alerts', 'Command, Victor and the Nest are told', async () => [await expectAlert('command', since, ids.j2, 'journey_call_sign', 'Command'), await expectAlert('head-victor', since, ids.j2, 'journey_call_sign', 'Victor head'), await expectAlert('head-nest', since, ids.j2, 'journey_call_sign', 'Nest head')].join(' | '))
  await step('DO', 'Cocktail: in transit', async () => { await moveDO(delta, PLACES.road2, { speed: 15, heading: 320 }); return sendCallSign(delta, ids.j2, 'cocktail', 'Cocktail') })
  await step('DO', 'Chapman: at the Theatre gate', async () => { await moveDO(delta, PLACES.theatre); return sendCallSign(delta, ids.j2, 'chapman', 'Chapman') })
  since = new Date().toISOString()
  await step('DO', 'After the session: escort straight to Eagle Square', async () => {
    const r = await delta.c.rpc('start_do_return', { target_journey_id: ids.j2, return_destination: 'eagle_square' })
    if (r.error) throw new Error(r.error.message)
    const n = await delta.api('/api/journeys/notify', { method: 'POST', body: JSON.stringify({ journey_id: ids.j2, event: 'return_started' }) })
    if (!n.ok) throw new Error(`alert ${n.status}`)
    return `${n.body.notified} officers alerted`
  })
  await step('Alerts', 'Alpha is told the Papa is coming for departure', async () => [await expectAlert('head-alpha', since, ids.j2, 'journey_return', 'Alpha head'), await expectAlert('alpha', since, ids.j2, 'journey_return', 'Alpha officer on the programme'), await expectAlert('command', since, ids.j2, 'journey_return', 'Command')].join(' | '))
  await step('Command', 'Follows the DO to Eagle Square on Live Tracking', async () => {
    await moveDO(delta, PLACES.road3, { speed: 16, heading: 10 }); await pause(500); await moveDO(delta, PLACES.eagleDep)
    const pin = await commandSeesDO(delta.id)
    if (!pin) throw new Error('DO not visible'); return `DO at ${pin.latitude.toFixed(4)}, ${pin.longitude.toFixed(4)} (departures)`
  })
  await step('DO', 'Cannot close the duty with "settled at the Nest" (he is flying out)', async () => {
    const r = await delta.c.rpc('complete_do_journey', { target_journey_id: ids.j2, completion_reason: 'nest_settled' })
    if (!r.error) throw new Error('wrong checkpoint accepted'); return `refused: "${r.error.message}"`
  })
  since = new Date().toISOString()
  await step('DO', 'Confirms "Papa has boarded his flight and his sessions are over": duty complete', async () => {
    const r = await delta.c.rpc('complete_do_journey', { target_journey_id: ids.j2, completion_reason: 'flight_departed' })
    if (r.error) throw new Error(r.error.message)
    const n = await delta.api('/api/journeys/notify', { method: 'POST', body: JSON.stringify({ journey_id: ids.j2, event: 'completed' }) })
    if (!n.ok) throw new Error(`alert ${n.status}`)
    return `${n.body.notified} officers alerted`
  })
  await step('Alerts', 'Command and Alpha are told the Papa has departed', async () => [await expectAlert('command', since, ids.j2, 'journey_completed', 'Command'), await expectAlert('head-alpha', since, ids.j2, 'journey_completed', 'Alpha head')].join(' | '))
  await step('DO', 'Turns location off', async () => {
    await delta.api('/api/location-sharing', { method: 'POST', body: JSON.stringify({ enabled: false, userId: delta.id }) })
    await pause(800)
    if (await commandSeesDO(delta.id)) throw new Error('still on the map'); return 'off the map'
  })
  await step('DO', 'A completed duty cannot be reopened', async () => {
    await delta.c.from('journeys').update({ status: 'chapman' }).eq('id', ids.j2)
    const j = must(await svc.from('journeys').select('status').eq('id', ids.j2).single(), 'journey')
    if (j.status !== 'completed') throw new Error('reopened'); return 'refused'
  })

  // ── 6. Close ─────────────────────────────────────────────────────────────
  phase = '6. Mission accomplished'
  await step('Admin', 'Marks the programme Completed', async () => {
    must(await admin.c.from('programs').update({ status: 'completed' }).eq('id', ids.program), 'programme')
    return 'Completed'
  })
  await step('Command', 'Both journeys are completed; no journey is open', async () => {
    const js = must(await command.c.from('journeys').select('status, do_completion_reason, origin').eq('program_id', ids.program).order('created_at'), 'journeys')
    if (js.some(j => j.status !== 'completed')) throw new Error(JSON.stringify(js))
    return js.map(j => `${j.origin}: ${j.status} (${j.do_completion_reason})`).join('; ')
  })
  await step('Viewer', 'Got no journey alerts at any point', async () => {
    const n = must(await (await as('viewer')).c.from('notifications').select('id').gte('created_at', runStart).in('journey_id', [ids.j1, ids.j2]), 'inbox')
    if (n.length) throw new Error(`${n.length} alerts`); return 'none'
  })

  const passed = log.filter(e => e.ok).length
  console.log(`\n${passed}/${log.length} steps passed`)
  fs.mkdirSync('deliverables', { recursive: true })
  fs.writeFileSync('deliverables/demo-run.json', JSON.stringify({ ranAt: runStart, programme: PROGRAMME, papa: PAPA, flight, ids, steps: log }, null, 2))
  if (passed !== log.length) process.exitCode = 1
}

;(process.argv.includes('--cleanup') ? cleanup() : main()).catch(e => { console.error(e); process.exit(1) })
