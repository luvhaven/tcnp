const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

let PGlite
try {
  ;({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite')))
} catch {}

const MIGRATION = 'supabase/migrations/20261213130000_clear_stale_online_flags.sql'
const uuid = n => '40000000-0000-4000-8000-' + String(n).padStart(12, '0')

test('the daily job clears only online flags that have gone stale', { skip: !PGlite && 'PostgreSQL runtime unavailable' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())

  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.users (id uuid PRIMARY KEY, is_online boolean DEFAULT false, last_seen timestamptz);
    INSERT INTO public.users (id, is_online, last_seen) VALUES
      ('${uuid(1)}', true, now() - interval '30 seconds'),   -- really online
      ('${uuid(2)}', true, now() - interval '9 minutes'),    -- a slow heartbeat, still inside the margin
      ('${uuid(3)}', true, now() - interval '11 minutes'),   -- closed the app without signing out
      ('${uuid(4)}', true, now() - interval '200 days'),     -- stuck for months
      ('${uuid(5)}', true, NULL),                            -- flag set, never seen
      ('${uuid(6)}', false, now() - interval '2 days');      -- signed out properly
  `)
  const sql = fs.readFileSync(MIGRATION, 'utf8')
  // Twice: the migration says it is safe to re-run. There is no pg_cron here, so the schedule step is skipped.
  await db.exec(sql)
  await db.exec(sql)

  const before = await db.query(`SELECT id, last_seen FROM public.users ORDER BY id`)
  const cleared = await db.query(`SELECT public.clear_stale_online_flags() AS n`)
  assert.equal(cleared.rows[0].n, 3)

  const after = await db.query(`SELECT id, is_online, last_seen FROM public.users ORDER BY id`)
  assert.deepEqual(after.rows.map(row => row.is_online), [true, true, false, false, false, false])
  assert.deepEqual(after.rows.map(row => String(row.last_seen)), before.rows.map(row => String(row.last_seen)), 'last_seen is left alone')

  const again = await db.query(`SELECT public.clear_stale_online_flags() AS n`)
  assert.equal(again.rows[0].n, 0, 'a second run finds nothing to clear')

  await t.test('officers cannot run it themselves', async () => {
    await db.exec(`SET ROLE authenticated`)
    await assert.rejects(db.query(`SELECT public.clear_stale_online_flags()`), /permission denied/)
    await db.exec(`RESET ROLE`)
  })
})

test('the stale-flag job is scheduled once a day and keeps the margin wider than the app’s online window', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8')
  assert.match(sql, /cron\.schedule\('tcnp-clear-stale-online-flags', '17 3 \* \* \*', 'SELECT public\.clear_stale_online_flags\(\)'\)/)
  assert.match(sql, /cron\.unschedule\(jobid\) FROM cron\.job WHERE jobname = 'tcnp-clear-stale-online-flags'/)
  const minutes = Number(sql.match(/last_seen < now\(\) - interval '(\d+) minutes'/)[1])
  const windowMs = Number(fs.readFileSync('lib/presence.ts', 'utf8').match(/OFFICER_ONLINE_WINDOW_MS = ([\d_]+)/)[1].replace(/_/g, ''))
  assert.ok(minutes * 60_000 > windowMs, 'never clear an officer the app would still show as online')
})
