const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const ORIGINAL = 'supabase/migrations/20261213120000_platform_controls_and_test_mode.sql'
const FIX = 'supabase/migrations/20261214100000_platform_controls_where_clauses.sql'

/**
 * Supabase's API refuses an UPDATE or DELETE with no WHERE clause (the
 * safeupdate guard), even inside a function. Neither the SQL editor nor the
 * test database loads that guard, so this reads the SQL instead.
 */
function statementsWithoutWhere(sql) {
  return sql.replace(/--.*$/gm, '').split(';')
    .map(statement => statement.match(/(?:^|\n)\s*(?:UPDATE|DELETE FROM)\s+public\.[\s\S]*$/)?.[0].trim())
    .filter(statement => statement && !/\bWHERE\b/i.test(statement))
}

const body = (sql, name) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return sql.slice(start, sql.indexOf('\n$$;', start) + 4)
}

test('the detector finds the three statements that broke the Super Admin switches', () => {
  const found = statementsWithoutWhere(read(ORIGINAL))
  assert.equal(found.length, 3)
  assert.match(found[0], /^UPDATE public\.platform_controls SET\s+officer_notifications_enabled/)
  assert.match(found[1], /^UPDATE public\.platform_controls\s+SET test_mode/)
  assert.match(found[2], /^DELETE FROM public\.test_participants$/)
})

test('the fix leaves no UPDATE or DELETE without a WHERE clause', () => {
  assert.deepEqual(statementsWithoutWhere(read(FIX)), [])
})

test('the fix restates the three functions with only the WHERE clauses added', () => {
  const before = read(ORIGINAL), after = read(FIX)
  assert.equal(body(after, 'set_officer_notifications').replace('now()\n  WHERE singleton;', 'now();'), body(before, 'set_officer_notifications'))
  assert.equal(body(after, 'set_test_mode').replace('now()\n  WHERE singleton;', 'now();'), body(before, 'set_test_mode'))
  assert.equal(body(after, 'clear_test_data').replace('DELETE FROM public.test_participants WHERE true;', 'DELETE FROM public.test_participants;'), body(before, 'clear_test_data'))
  assert.equal((after.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 3)
  assert.doesNotMatch(after, /DROP |ALTER TABLE|CREATE POLICY|CREATE TRIGGER/)
})

test('the settings card says what went wrong when a switch is refused', () => {
  const card = read('components/platform/PlatformControls.tsx')
  assert.match(card, /notifyError\(error, 'The notification switch could not be changed'\)/)
  assert.match(card, /notifyError\(error, 'Test mode could not be changed'\)/)
})
