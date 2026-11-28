// QA test accounts for end-to-end testing and demos, one per role.
//
//   node scripts/qa-accounts.cjs create   -> create or refresh every account
//   node scripts/qa-accounts.cjs status   -> list them
//   node scripts/qa-accounts.cjs remove   -> delete every QA account (auth + profile)
//
// Every account uses an @tcnp-qa.test address and a "QA ·" name, belongs to no
// team (joining a team posts into a real team chat) and has email/push/SMS off.
// The shared password is written to .env.qa-accounts.local (gitignored) and is
// never printed.
require('@next/env').loadEnvConfig(process.cwd())
const fs = require('node:fs')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { createClient } = require('@supabase/supabase-js')

const DOMAIN = 'tcnp-qa.test'
const SECRET_FILE = path.join(process.cwd(), '.env.qa-accounts.local')

const ACCOUNTS = [
  ['admin', 'admin', 'Command', 'Admin'],
  ['captain', 'captain', 'Executive', 'Captain'],
  ['head-of-command', 'head_of_command', 'Command', 'Head of Command'],
  ['head-of-operations', 'head_of_operations', 'Command', 'Head of Operations'],
  ['command', 'command', 'Command', 'Command Officer'],
  ['head-alpha', 'head_alpha_oscar', 'Alpha Oscar', 'Head Alpha'],
  ['alpha', 'alpha_oscar', 'Alpha Oscar', 'Alpha Officer'],
  ['head-tango', 'head_tango_oscar', 'Tango Oscar', 'Head Tango'],
  ['tango', 'tango_oscar', 'Tango Oscar', 'Tango Officer'],
  ['head-victor', 'head_victor_oscar', 'Victor Oscar', 'Head Victor'],
  ['victor', 'victor_oscar', 'Victor Oscar', 'Victor Officer'],
  ['head-nest', 'head_noscar_nest', 'November (Nest)', 'Head Nest'],
  ['nest', 'noscar_nest', 'November (Nest)', 'Nest Officer'],
  ['head-den', 'head_noscar_den', 'November (Den)', 'Head Den'],
  ['den', 'noscar_den', 'November (Den)', 'Den Officer'],
  ['head-serial', 'head_serial_oscar', 'Serial Oscar', 'Head Serial'],
  ['serial', 'serial_oscar', 'Serial Oscar', 'Serial Officer'],
  ['head-compliance', 'head_compliance_oscar', 'Compliance Oscar', 'Head Compliance'],
  ['compliance', 'compliance_oscar', 'Compliance Oscar', 'Compliance Officer'],
  ['head-welfare', 'head_welfare_oscar', 'Welfare Oscar', 'Head Welfare'],
  ['welfare', 'welfare_oscar', 'Welfare Oscar', 'Welfare Officer'],
  ['head-training', 'head_training_oscar', 'Training Oscar', 'Head Training'],
  ['training', 'training_oscar', 'Training Oscar', 'Training Officer'],
  ['delta-1', 'delta_oscar', 'Delta Oscar', 'Delta Officer One'],
  ['delta-2', 'delta_oscar', 'Delta Oscar', 'Delta Officer Two'],
  ['viewer', 'viewer', null, 'Viewer'],
].map(([slug, role, oscar, label]) => ({ slug, role, oscar, label, email: `qa.${slug}@${DOMAIN}`, full_name: `QA · ${label}` }))

function readPassword() {
  if (!fs.existsSync(SECRET_FILE)) return null
  const match = fs.readFileSync(SECRET_FILE, 'utf8').match(/^QA_PASSWORD=(.+)$/m)
  return match ? match[1].trim() : null
}

function ensurePassword() {
  const existing = readPassword()
  if (existing) return existing
  const password = `Qa-${randomBytes(9).toString('base64url')}-7x`
  const lines = [
    '# QA test accounts (scripts/qa-accounts.cjs). Gitignored. Delete with: node scripts/qa-accounts.cjs remove',
    `QA_PASSWORD=${password}`,
    ...ACCOUNTS.map(a => `# ${a.role.padEnd(22)} ${a.email}`),
    '',
  ]
  fs.writeFileSync(SECRET_FILE, lines.join('\n'))
  return password
}

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

async function authUsersByEmail() {
  const map = new Map()
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    for (const u of data.users) if (u.email) map.set(u.email.toLowerCase(), u)
    if (data.users.length < 200) break
  }
  return map
}

async function create() {
  const password = ensurePassword()
  const existing = await authUsersByEmail()
  const skipped = []
  for (const account of ACCOUNTS) {
    // A role the live enum does not have yet (an unapplied migration) is
    // reported and skipped instead of leaving a half-made account behind.
    const probe = await admin.from('users').select('id', { head: true, count: 'exact' }).eq('role', account.role)
    if (probe.error && probe.status === 400) { skipped.push(account); console.log('SKIP ', account.role.padEnd(22), 'role missing from the live database'); continue }
    let id = existing.get(account.email)?.id
    if (id) {
      const { error } = await admin.auth.admin.updateUserById(id, { password, ban_duration: 'none' })
      if (error) throw new Error(`${account.email}: ${error.message}`)
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: account.email, password, email_confirm: true,
        user_metadata: { full_name: account.full_name, role: account.role, qa_account: true },
      })
      if (error) throw new Error(`${account.email}: ${error.message}`)
      id = data.user.id
    }
    const { error } = await admin.from('users').upsert({
      id, email: account.email, full_name: account.full_name, role: account.role, oscar: account.oscar,
      phone: null, team: null, is_team_head: false, has_admin_access: false,
      activation_status: 'active', is_active: true,
      notification_preferences: { email: false, push: false, sms: false },
    })
    if (error) throw new Error(`${account.email} profile: ${error.message}`)
    console.log('ready', account.role.padEnd(22), account.email)
  }
  console.log(`\n${ACCOUNTS.length - skipped.length} accounts ready. Password is in ${path.basename(SECRET_FILE)}.`)
  if (skipped.length) { console.log(`Skipped ${skipped.length}: ${skipped.map(a => a.role).join(', ')}`); process.exitCode = 2 }
}

async function status() {
  const { data, error } = await admin.from('users').select('email,role,oscar,activation_status,is_active').like('email', `%@${DOMAIN}`).order('email')
  if (error) throw error
  for (const u of data) console.log(u.role.padEnd(22), u.activation_status.padEnd(9), u.email)
  const ids = (await admin.from('users').select('id').like('email', `%@${DOMAIN}`)).data.map(r => r.id)
  const { data: memberships } = await admin.from('unit_memberships').select('user_id,access_level,status,units(slug)').in('user_id', ids)
  console.log('\nunit memberships:', (memberships || []).map(m => `${m.units?.slug}:${m.access_level}:${m.status}`).sort().join(', '))
}

async function remove() {
  const existing = await authUsersByEmail()
  const qaAuth = [...existing].filter(([email]) => email.endsWith(`@${DOMAIN}`)).map(([email, user]) => ({ email, id: user.id }))
  const { data: profiles, error } = await admin.from('users').select('id,email').like('email', `%@${DOMAIN}`)
  if (error) throw error
  const ids = [...new Set([...qaAuth.map(u => u.id), ...profiles.map(u => u.id)])]
  if (!ids.length) return console.log('No QA accounts to remove.')

  // Rows that belong to the QA accounts themselves, cleared first so the
  // profile delete is not refused. The same tables the app's own delete-user
  // route clears, plus the accounts' unit memberships and sign-up decisions.
  // Audit log entries are records of what was done and are left alone.
  const owned = [
    ['signup_decisions', 'user_id'], ['signup_decisions', 'decided_by'], ['unit_memberships', 'user_id'],
    ['journey_duty_officers', 'user_id'], ['title_assignments', 'user_id'], ['noscar_assignments', 'user_id'],
    ['user_locations', 'user_id'], ['push_subscriptions', 'user_id'], ['message_reactions', 'user_id'],
    ['notifications', 'user_id'], ['chat_messages', 'sender_id'], ['mission_responses', 'user_id'],
    ['password_reset_requests', 'user_id'],
  ]
  for (const [table, column] of owned) {
    const { error: e, count } = await admin.from(table).delete({ count: 'exact' }).in(column, ids)
    if (e) console.log(`  note: ${table}.${column}: ${e.message}`)
    else if (count) console.log(`  cleared ${count} from ${table}.${column}`)
  }
  await admin.from('users').update({ created_by: null }).in('created_by', ids)

  let failed = 0
  for (const id of ids) {
    const email = profiles.find(u => u.id === id)?.email || qaAuth.find(u => u.id === id)?.email || id
    const profile = await admin.from('users').delete().eq('id', id)
    if (profile.error) { failed++; console.log(`FAILED ${email} profile: ${profile.error.message}`); continue }
    const auth = await admin.auth.admin.deleteUser(id)
    if (auth.error && !/not found|does not exist/i.test(auth.error.message)) { failed++; console.log(`FAILED ${email} sign-in record: ${auth.error.message}`); continue }
    console.log('removed', email)
  }
  console.log(failed ? `
${failed} account(s) could not be removed.` : `
${ids.length} QA accounts removed.`)
  if (failed) process.exitCode = 1
}

const command = process.argv[2]
const run = { create, status, remove }[command]
if (!run) { console.log('usage: node scripts/qa-accounts.cjs create|status|remove'); process.exit(1) }
run().catch(error => { console.error(error.message || error); process.exit(1) })
