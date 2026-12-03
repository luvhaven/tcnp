const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const MIGRATION = 'supabase/migrations/20261203170000_prune_cron_run_history.sql'

test('the run log clean-up is scheduled once an hour, replacing any earlier copy of the job', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8').replace(/--.*$/gm, '')
  assert.match(sql, /cron\.unschedule\(jobid\) FROM cron\.job WHERE jobname = 'tcnp-prune-cron-run-history'/)
  assert.match(sql, /cron\.schedule\('tcnp-prune-cron-run-history', '23 \* \* \* \*', 'SELECT public\.prune_cron_run_history\(\)'\)/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.prune_cron_run_history\(\) FROM PUBLIC, anon, authenticated/)
})

test('run records older than 7 days are removed in batches; recent ones stay', { skip: !PGlite && 'PGlite runtime not installed' }, async () => {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA cron;
    CREATE TABLE cron.job_run_details(runid bigserial PRIMARY KEY, jobid bigint, status text, start_time timestamptz, end_time timestamptz);`)
  const migration = fs.readFileSync(MIGRATION, 'utf8')
  await db.exec(migration)
  await db.exec(migration) // safe to re-run

  await db.exec(`
    INSERT INTO cron.job_run_details(jobid, status, start_time, end_time)
      SELECT 1, 'succeeded', now() - interval '9 days', now() - interval '9 days' FROM generate_series(1, 10050);
    INSERT INTO cron.job_run_details(jobid, status, start_time, end_time) VALUES
      (2, 'failed', now() - interval '8 days', NULL),          -- never finished, old: removed
      (3, 'succeeded', now() - interval '6 days', now() - interval '6 days'),
      (4, 'running', now() - interval '1 minute', NULL),
      (5, 'succeeded', now() - interval '8 days', now() - interval '6 days 23 hours');`)
  const prune = async () => (await db.query('SELECT public.prune_cron_run_history() AS removed')).rows[0].removed
  const left = async () => (await db.query('SELECT jobid FROM cron.job_run_details ORDER BY runid')).rows.map(row => Number(row.jobid))

  assert.equal(await prune(), 10000, 'one run removes at most 10,000 records')
  assert.equal(await prune(), 51, 'the next run removes the rest, including the old unfinished run')
  assert.deepEqual(await left(), [3, 4, 5])
  assert.equal(await prune(), 0)

  const { rows } = await db.query(`SELECT has_function_privilege('authenticated', 'public.prune_cron_run_history()', 'EXECUTE') AS officer,
    has_function_privilege('anon', 'public.prune_cron_run_history()', 'EXECUTE') AS visitor,
    has_function_privilege('service_role', 'public.prune_cron_run_history()', 'EXECUTE') AS service`)
  assert.deepEqual(rows[0], { officer: false, visitor: false, service: true })
  await db.close()
})
