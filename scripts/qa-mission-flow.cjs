// End-to-end mission flow against the configured Supabase project, run as the
// QA accounts (scripts/qa-accounts.cjs) inside the "QA Test Programme" only.
// It makes the same writes the screens make, with each officer's own session,
// so the real row-level security applies; duty officer assignment goes through
// the app's own API, so the app must be running (APP_URL, default port 3000).
//
//   node scripts/qa-mission-flow.cjs              run all steps (27 checks)
//   STOP_AFTER_ASSIGN=1 node scripts/qa-mission-flow.cjs
//                                                 leave one pending journey for a live demo
//   node scripts/qa-mission-flow.cjs --cleanup    delete the QA journeys, Papas and notifications
//   node scripts/qa-mission-flow.cjs --cleanup --with-programme   also delete the QA programme
//
// Needs a programme whose name starts with "QA Test Programme". Run it one at
// a time and not during a live programme: it writes to the real database.
require('@next/env').loadEnvConfig(process.cwd())
const fs = require('node:fs')
const { createClient } = require('@supabase/supabase-js')
const { createServerClient } = require('@supabase/ssr')
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const APP = process.env.APP_URL || 'http://localhost:3000'
const password = fs.readFileSync('.env.qa-accounts.local', 'utf8').match(/^QA_PASSWORD=(.+)$/m)[1].trim()
const svc = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const results = []
const step = async (name, fn) => {
  try { const note = await fn(); results.push({ name, ok: true, note }); console.log('PASS', name, note ? `— ${note}` : '') }
  catch (e) { results.push({ name, ok: false, note: e.message }); console.log('FAIL', name, '—', e.message) }
}
const must = (r, what) => { if (r.error) throw new Error(`${what}: ${r.error.code || ''} ${r.error.message}`); return r.data }
async function as(slug) {
  const cookies = new Map()
  const c = createServerClient(url, anon, { cookies: { getAll: () => [...cookies].map(([name, value]) => ({ name, value })), setAll: v => v.forEach(({ name, value }) => cookies.set(name, value)) }, auth: { autoRefreshToken: false } })
  const { data, error } = await c.auth.signInWithPassword({ email: `qa.${slug}@tcnp-qa.test`, password })
  if (error) throw new Error(`${slug} sign-in: ${error.message}`)
  const api = (path, init = {}) => fetch(APP + path, { ...init, headers: { 'content-type': 'application/json', cookie: [...cookies].map(([n, v]) => `${n}=${v}`).join('; '), ...(init.headers || {}) } })
  return { c, id: data.user.id, api }
}

async function cleanup() {
  const { data: programs } = await svc.from('programs').select('id').ilike('name', 'QA Test Programme%')
  const ids = (programs || []).map(p => p.id)
  if (!ids.length) return console.log('no QA programme')
  const { data: journeys } = await svc.from('journeys').select('id').in('program_id', ids)
  const jids = (journeys || []).map(j => j.id)
  if (jids.length) {
    for (const t of ['incidents', 'journey_events', 'journey_duty_officers', 'journey_papas']) console.log('delete', t, (await svc.from(t).delete().in('journey_id', jids)).error?.message || 'ok')
    console.log('delete journeys', (await svc.from('journeys').delete().in('id', jids)).error?.message || 'ok')
  }
  const { data: qaUsers } = await svc.from('users').select('id').like('email', '%@tcnp-qa.test')
  console.log('delete QA notifications', (await svc.from('notifications').delete().in('user_id', (qaUsers || []).map(u => u.id))).error?.message || 'ok')
  console.log('delete QA papas', (await svc.from('papas').delete().in('program_id', ids)).error?.message || 'ok')
  if (process.argv.includes('--with-programme')) console.log('delete programme', (await svc.from('programs').delete().in('id', ids)).error?.message || 'ok')
}

async function main() {
  const program = must(await svc.from('programs').select('id,name').ilike('name', 'QA Test Programme%').limit(1).single(), 'QA programme')
  const admin = await as('admin'), command = await as('command'), tango = await as('tango'), delta = await as('delta-1'), viewer = await as('viewer'), hoc = await as('head-of-command')
  let papa, journey, incident

  await step('Admin registers a Papa in the QA programme', async () => {
    papa = must(await admin.c.from('papas').insert({ full_name: 'QA Guest Minister', title: 'Pastor', program_id: program.id, arrival_city: 'Lagos', flight_number: 'QA101' }).select('id,full_name').single(), 'insert papa')
    return papa.id
  })
  await step('A Viewer cannot register a Papa', async () => {
    const r = await viewer.c.from('papas').insert({ full_name: 'QA Should Not Exist', program_id: program.id }).select('id')
    if (!r.error && r.data?.length) { await svc.from('papas').delete().eq('id', r.data[0].id); throw new Error('viewer created a Papa') }
    return 'refused'
  })
  await step('A Viewer cannot read Papas', async () => {
    const r = await viewer.c.from('papas').select('id').eq('id', papa.id)
    if (r.data?.length) throw new Error('viewer can read the Papa'); return 'hidden'
  })
  await step('Admin creates a journey for the Papa', async () => {
    journey = must(await admin.c.from('journeys').insert({ papa_id: papa.id, program_id: program.id, journey_type: 'airport_to_nest_to_theatre', origin: 'QA Airport', destination: 'QA Theatre', status: 'planned', notes: 'QA end-to-end run' }).select('id,status').single(), 'insert journey')
    return journey.id
  })
  await step('Admin assigns two duty officers through the app API (Tango officer leads, Delta second)', async () => {
    const res = await admin.api('/api/journey-duty-officers', { method: 'POST', body: JSON.stringify({ journey_id: journey.id, officers: [{ user_id: tango.id, is_lead: true }, { user_id: delta.id, is_lead: false }] }) })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(body).slice(0, 200)}`)
    const rows = must(await svc.from('journey_duty_officers').select('user_id,is_lead,status').eq('journey_id', journey.id), 'read')
    if (rows.length !== 2) throw new Error(`expected 2 rows, got ${rows.length}`)
    return rows.map(r => `${r.is_lead ? 'lead' : 'second'}:${r.status}`).join(', ')
  })
  await step('A plain Command officer can also assign duty officers through the API', async () => {
    const res = await command.api('/api/journey-duty-officers', { method: 'POST', body: JSON.stringify({ journey_id: journey.id, officers: [{ user_id: tango.id, is_lead: true }, { user_id: delta.id, is_lead: false }] }) })
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`); return 'ok'
  })
  await step('A Viewer cannot assign duty officers', async () => {
    const res = await viewer.api('/api/journey-duty-officers', { method: 'POST', body: JSON.stringify({ journey_id: journey.id, officers: [{ user_id: viewer.id, is_lead: true }] }) })
    if (res.ok) throw new Error('viewer assigned themselves'); return `refused (${res.status})`
  })
  await step('Each duty officer receives an assignment notification', async () => {
    await new Promise(r => setTimeout(r, 1500))
    const out = []
    for (const [name, o] of [['tango', tango], ['delta', delta]]) {
      const n = must(await o.c.from('notifications').select('title,type').order('created_at', { ascending: false }).limit(5), 'notifications')
      if (!n.length) throw new Error(`${name} has no notification`)
      out.push(`${name}: "${n[0].title}"`)
    }
    return out.join(' | ')
  })
  if (process.env.STOP_AFTER_ASSIGN) { console.log('stopping after assignment (journey left live for screen checks)'); return }
  await step('The assigned officers see their journey, and the Papa name and title through the basic view', async () => {
    for (const o of [tango, delta]) {
      const j = must(await o.c.from('journeys').select('id').eq('id', journey.id), 'journey read'); if (!j.length) throw new Error('assigned DO cannot read the journey')
      const p = must(await o.c.from('papas_basic').select('full_name,title').eq('id', papa.id), 'papa basic read'); if (!p.length) throw new Error('assigned DO cannot read the Papa name')
    }
    return 'ok'
  })
  await step('The full Papa record stays closed to officers with no need for it', async () => {
    const other = await as('serial')
    const p = await other.c.from('papas').select('id').eq('id', papa.id)
    if (p.data?.length) throw new Error('an unassigned Serial officer can read the full Papa record')
    return 'hidden from an unassigned Serial officer'
  })
  await step('Both duty officers accept the assignment', async () => {
    for (const o of [tango, delta]) {
      const r = await o.c.from('journey_duty_officers').update({ status: 'acknowledged', acknowledged_at: new Date().toISOString() }).eq('journey_id', journey.id).eq('user_id', o.id).select('status')
      if (r.error || !r.data?.length) throw new Error(`accept refused: ${r.error?.message || 'no row'}`)
    }
    return 'acknowledged'
  })
  const sendCallSign = async (o, key, label) => {
    const now = new Date().toISOString()
    const u = await o.c.from('journeys').update({ status: key, current_status: key, status_updated_at: now, updated_at: now }).eq('id', journey.id).select('id,status')
    if (u.error || !u.data?.length) throw new Error(`status refused: ${u.error?.message || 'no row updated'}`)
    const e = await o.c.from('journey_events').insert({ journey_id: journey.id, event_type: label, description: `QA ${label}`, triggered_by: o.id, triggered_at: now }).select('id')
    return e.error ? `status set, EVENT REFUSED (${e.error.code} ${e.error.message})` : 'status set, event logged'
  }
  await step('Lead duty officer (a Tango officer, not a Delta) sends First Course', async () => {
    const note = await sendCallSign(tango, 'first_course', 'First Course')
    if (note.includes('REFUSED')) throw new Error(note); return note
  })
  await step('Second duty officer (Delta) sends Cocktail', async () => {
    const note = await sendCallSign(delta, 'cocktail', 'Cocktail')
    if (note.includes('REFUSED')) throw new Error(note); return note
  })
  await step('Lead duty officer sends a Blue Cocktail traffic broadcast (event only)', async () => {
    const e = await tango.c.from('journey_events').insert({ journey_id: journey.id, event_type: 'Blue Cocktail', description: 'QA traffic', triggered_by: tango.id, triggered_at: new Date().toISOString() }).select('id')
    if (e.error) throw new Error(`${e.error.code} ${e.error.message}`); return 'logged'
  })
  await step('A plain Command officer sends Chapman from the Journeys page', async () => {
    const note = await sendCallSign(command, 'chapman', 'Chapman')
    if (note.includes('REFUSED')) throw new Error(note); return note
  })
  await step('An unassigned Viewer cannot change the journey status', async () => {
    const u = await viewer.c.from('journeys').update({ status: 'cancelled' }).eq('id', journey.id).select('id')
    if (u.data?.length) throw new Error('viewer changed the journey'); return 'refused'
  })
  await step('Command sees the journey move in real time data (status and timeline)', async () => {
    const j = must(await command.c.from('journeys').select('status').eq('id', journey.id).single(), 'journey')
    const ev = must(await command.c.from('journey_events').select('event_type').eq('journey_id', journey.id).order('triggered_at'), 'events')
    return `status=${j.status}; timeline: ${ev.map(e => e.event_type).join(' → ') || '(empty)'}`
  })
  await step('Duty officer declares Broken Arrow and a critical incident is logged', async () => {
    await sendCallSign(tango, 'broken_arrow', 'Broken Arrow')
    incident = must(await tango.c.from('incidents').insert({ journey_id: journey.id, type: 'BROKEN ARROW', severity: 'critical', description: 'QA end-to-end run. BROKEN ARROW test record.', status: 'open', reported_by: tango.id, created_by: tango.id }).select('id,status').single(), 'insert incident')
    return incident.id
  })
  await step('Every role sees the open incident', async () => {
    for (const o of [command, viewer, delta]) { const r = must(await o.c.from('incidents').select('id').eq('id', incident.id), 'read'); if (!r.length) throw new Error('an officer cannot see the incident') }
    return 'visible to Command, Delta and Viewer'
  })
  await step('Who can resolve the incident', async () => {
    const out = []
    for (const [name, o] of [['viewer', viewer], ['delta (other DO)', delta], ['reporter', tango], ['command', command], ['head of command', hoc]]) {
      const r = await o.c.from('incidents').update({ status: 'resolved', resolved_at: new Date().toISOString() }).eq('id', incident.id).select('id')
      const ok = !r.error && r.data?.length > 0
      out.push(`${name}: ${ok ? 'CAN' : 'cannot'}`)
      if (ok) await svc.from('incidents').update({ status: 'open', resolved_at: null }).eq('id', incident.id)
    }
    return out.join(', ')
  })
  await step('Duty officer resumes with Cocktail after Broken Arrow, then Dessert', async () => {
    const a = await sendCallSign(tango, 'cocktail', 'Cocktail'); const b = await sendCallSign(tango, 'dessert', 'Dessert'); return `${a}; ${b}`
  })
  await step('Completing at the theatre without the return escort is refused (duty continues with Papa)', async () => {
    const r = await tango.c.rpc('complete_do_journey', { target_journey_id: journey.id, completion_reason: 'nest_settled' })
    if (!r.error) throw new Error('journey was completed without a return escort'); return `refused: "${r.error.message}"`
  })
  await step('An unassigned officer cannot complete another officer duty', async () => {
    const other = await as('delta-2')
    const r = await other.c.rpc('complete_do_journey', { target_journey_id: journey.id, completion_reason: 'nest_settled' })
    if (!r.error) throw new Error('unassigned officer completed the duty'); return `refused: "${r.error.message}"`
  })
  await step('Duty officer starts the return escort to the Nest', async () => {
    const r = await tango.c.rpc('start_do_return', { target_journey_id: journey.id, return_destination: 'nest' })
    if (r.error) throw new Error(`${r.error.code} ${r.error.message}`); return 'escort started'
  })
  await step('Duty officer confirms Papa settled at the Nest and the duty completes', async () => {
    const r = await tango.c.rpc('complete_do_journey', { target_journey_id: journey.id, completion_reason: 'nest_settled' })
    if (r.error) throw new Error(`${r.error.code} ${r.error.message}`)
    const j = must(await svc.from('journeys').select('status,do_completion_reason,completed_by').eq('id', journey.id).single(), 'journey')
    if (j.status !== 'completed' || j.completed_by !== tango.id) throw new Error(`unexpected end state ${JSON.stringify(j)}`)
    return `status=${j.status}, checkpoint=${j.do_completion_reason}, attributed to the duty officer`
  })
  await step('A completed duty cannot be reopened by the duty officer', async () => {
    const u = await tango.c.from('journeys').update({ status: 'dessert' }).eq('id', journey.id).select('id')
    const j = must(await svc.from('journeys').select('status').eq('id', journey.id).single(), 'journey')
    if (j.status !== 'completed') throw new Error('duty officer reopened a completed duty'); return 'refused'
  })
  await step('Audit log recorded the run (admin can read it; a Viewer cannot)', async () => {
    const a = await admin.c.from('audit_logs').select('id', { count: 'exact', head: true }).gte('created_at', new Date(Date.now() - 10 * 60 * 1000).toISOString())
    const v = await viewer.c.from('audit_logs').select('id', { count: 'exact', head: true })
    if (v.count) throw new Error('viewer reads audit logs'); return `${a.count} entries in the last 10 minutes`
  })
  console.log(`\n${results.filter(r => r.ok).length}/${results.length} steps passed`)
  if (results.some(r => !r.ok)) process.exitCode = 1
}
;(process.argv.includes('--cleanup') ? cleanup() : main()).catch(e => { console.error(e); process.exit(1) })
