const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load() {
  const toasts = [], reports = []
  const run = (file, imports) => {
    const mod = { exports: {} }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
      module: mod, exports: mod.exports, console, navigator: { onLine: true }, process: { env: { NODE_ENV: 'production' } },
      require: name => { if (!(name in imports)) throw new Error(`unexpected import ${name}`); return imports[name] },
    })
    return mod.exports
  }
  const notify = run('lib/notify.ts', {
    sonner: { toast: { error: message => toasts.push(message) } },
    '@/lib/monitoring/report-error': { reportError: (...args) => reports.push(args) },
  })
  return { ...notify, ...run('lib/save-check.ts', { '@/lib/notify': notify }), toasts, reports }
}
const { databaseRefusal, friendlyErrorMessage, FRIENDLY_MESSAGES } = load()

test('a refusal written for officers is shown as written and is not reported as a fault', () => {
  const { notifyError, toasts, reports } = load()
  notifyError({ code: '23514', message: 'This journey is already closed' }, 'Could not save')
  notifyError({ code: '42501', message: 'Accept this duty before changing its status' }, 'Could not save')
  notifyError({ code: '23505', message: 'Already checked in' }, 'Could not save')
  assert.deepEqual(toasts, ['This journey is already closed.', 'Accept this duty before changing its status.', 'Already checked in.'])
  assert.equal(reports.length, 0)
  assert.equal(databaseRefusal({ code: '23514', message: 'The Papa must belong to this program' }).message, 'The Papa must belong to this programme.')
})

test('what Postgres itself says is never shown', () => {
  for (const [code, message, shown] of [
    ['42501', 'permission denied for table officers', FRIENDLY_MESSAGES.permission],
    ['42501', 'new row violates row-level security policy for table "journeys"', FRIENDLY_MESSAGES.permission],
    ['23505', 'duplicate key value violates unique constraint "users_email_key"', FRIENDLY_MESSAGES.duplicate],
    ['23514', 'new row for relation "journeys" violates check constraint "journeys_status_check"', 'Fallback'],
    ['P0002', 'query returned no rows', 'Fallback'],
    ['42P01', 'Relation "secret" does not exist', 'Fallback'],
    ['P0001', 'Unauthorized', FRIENDLY_MESSAGES.permission],
    ['P0001', 'Authentication required', FRIENDLY_MESSAGES['session-expired']],
    ['P0001', 'Permanent platform owner someone@example.com must exist before applying this migration', 'Fallback'],
    ['22023', 'Invalid device token request', 'Fallback'],
    ['42501', 'Invalid message metadata', FRIENDLY_MESSAGES.permission],
  ]) assert.equal(friendlyErrorMessage({ code, message }, 'Fallback'), shown, message)
})

test('every refusal in the migrations is either fit for an officer or reworded', () => {
  let checked = 0
  for (const file of fs.readdirSync('supabase/migrations')) {
    const sql = fs.readFileSync(`supabase/migrations/${file}`, 'utf8')
    for (const [, text, rest] of sql.matchAll(/raise\s+exception\s+(?:using\s+)?'((?:[^']|'')*)'([^;]*);/gi)) {
      const code = (/errcode\s*=\s*'(\w+)'/i.exec(rest) || [])[1] || 'P0001'
      const refusal = databaseRefusal({ code, message: text.replace(/''/g, "'") })
      checked += 1
      if (!refusal) continue
      assert.doesNotMatch(refusal.message, /\.sql|@|metadata|immutable|identity|migration|\bid\b|\barray\b|\bprograms?\b/i, `${file}: ${text}`)
    }
  }
  assert.ok(checked > 300, `only ${checked} found`)
})

test('mustSave: a save that changed nothing is an error, not "Saved"', async () => {
  const { mustSave, NOTHING_SAVED, isUserFacingError } = load()
  assert.deepEqual(Array.from(await mustSave(Promise.resolve({ data: [{ id: '1' }], error: null }))), [{ id: '1' }])
  assert.deepEqual(Array.from(await mustSave(Promise.resolve({ data: { id: '1' }, error: null }))), [{ id: '1' }])
  await assert.rejects(mustSave(Promise.resolve({ data: [], error: null })), error => isUserFacingError(error) && error.message === NOTHING_SAVED)
  await assert.rejects(mustSave(Promise.resolve({ data: [], error: null }), 'This Nest was removed.'), /This Nest was removed\./)
  await assert.rejects(mustSave(Promise.resolve({ data: null, error: { code: '23514', message: 'This duty is already closed' } })), error => isUserFacingError(error) && error.message === 'This duty is already closed.')
  const raw = { code: 'XX000', message: 'boom' }
  await assert.rejects(mustSave(Promise.resolve({ data: null, error: raw })), error => error === raw)
  // Forgetting .select('id') must not look like a missing record.
  await assert.rejects(mustSave(Promise.resolve({ data: null, error: null })), error => !isUserFacingError(error) && /select/.test(error.message))
})
