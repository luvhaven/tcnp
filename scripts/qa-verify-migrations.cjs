// Checks, with the QA accounts, whether the two migrations from the 2026-11-28
// audit are in effect on the configured Supabase project. Touches QA rows only
// and puts back anything it manages to change.
//   node scripts/qa-verify-migrations.cjs
require('@next/env').loadEnvConfig(process.cwd())
const fs = require('node:fs')
const { createClient } = require('@supabase/supabase-js')
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const password = fs.readFileSync('.env.qa-accounts.local', 'utf8').match(/^QA_PASSWORD=(.+)$/m)[1].trim()
const svc = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const as = async slug => { const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } }); const r = await c.auth.signInWithPassword({ email: `qa.${slug}@tcnp-qa.test`, password }); if (r.error) throw new Error(`${slug}: ${r.error.message}`); return [c, r.data.user.id] }
let failed = 0
const report = (ok, name, note = '') => { if (!ok) failed++; console.log(ok ? 'APPLIED    ' : 'NOT APPLIED', name, note ? `— ${note}` : '') }
;(async () => {
  // Training roles exist in the enum
  const probe = await svc.from('users').select('id', { head: true, count: 'exact' }).eq('role', 'head_training_oscar')
  report(!probe.error, 'Training Oscar roles', probe.error ? 'the database rejects head_training_oscar' : '')

  // 1. An officer cannot hide their own profile
  { const [c, id] = await as('viewer')
    await c.from('users').update({ is_directory_hidden: true }).eq('id', id)
    const now = (await svc.from('users').select('is_directory_hidden').eq('id', id).single()).data.is_directory_hidden
    if (now) await svc.from('users').update({ is_directory_hidden: false }).eq('id', id)
    report(!now, 'Officers cannot hide their own profile') }

  // 2. Head of Command cannot write another officer's row
  { const target = (await svc.from('users').select('id,phone').eq('email', 'qa.viewer@tcnp-qa.test').single()).data
    const [c] = await as('head-of-command')
    await c.from('users').update({ phone: '+2340000000000' }).eq('id', target.id)
    const now = (await svc.from('users').select('phone').eq('id', target.id).single()).data.phone
    if (now !== target.phone) await svc.from('users').update({ phone: target.phone }).eq('id', target.id)
    report(now === target.phone, 'Head of Command cannot rewrite other officers')
    const [admin] = await as('admin')
    const own = await admin.from('users').update({ phone: target.phone }).eq('id', target.id).select('id')
    report(!own.error && own.data?.length === 1, 'Platform admins can still edit officers', own.error?.message || '') }

  // 3. Live locations: a Viewer sees none of other officers' pins; Command still sees them
  { const [v, vid] = await as('viewer'); const [cmd] = await as('command')
    const seen = await v.from('user_locations').select('user_id').neq('user_id', vid)
    const lead = await cmd.from('user_locations').select('user_id', { count: 'exact', head: true })
    report((seen.data || []).length === 0, 'Live locations closed to ordinary officers', `Viewer sees ${(seen.data || []).length} other officers' rows; Command sees ${lead.count ?? 'none'}`) }

  // 4. Journey timeline policy (present when a Command officer can read events they did not send)
  { const [cmd, cid] = await as('command')
    const others = await cmd.from('journey_events').select('id', { count: 'exact', head: true }).neq('triggered_by', cid)
    const total = (await svc.from('journey_events').select('id', { count: 'exact', head: true })).count
    if (total === 0) console.log('UNKNOWN    ', 'Command reads the full journey timeline', '— no journey events exist to read; this one cannot be shown until a journey has events')
    else report((others.count ?? 0) > 0, 'Command reads the full journey timeline', `${others.count} events by other officers visible`) }

  console.log(failed ? `\n${failed} check(s) show a migration is not in effect.` : '\nBoth migrations are in effect.')
  process.exitCode = failed ? 1 : 0
})().catch(e => { console.error(e.message || e); process.exit(1) })
