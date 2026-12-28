const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
let PGlite
// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
for (const runtime of [process.env.CHAT_POSTGRES_RUNTIME, path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'), '@electric-sql/pglite']) {
  if (PGlite || !runtime) continue
  try { ({ PGlite } = require(runtime)) } catch { /* skipped below */ }
}

test('actual PostgreSQL: old Oscar codes become unit names and nobody changes unit', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const definition = (file, name) => fs.readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
    .match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\b[\\s\\S]*?\\n\\$(?:function)?\\$;`))[0]
  const rule = definition('20261115120000_november_den_unit_foundation.sql', 'legacy_matches_november_den') + definition('20261116170000_unit_access_single_rule.sql', 'legacy_matches_unit')
  await db.exec(`${rule}
    CREATE TABLE public.users (id text PRIMARY KEY, role text, oscar text);
    INSERT INTO public.users VALUES
      ('a', 'command', 'OSCAR-EF-COMMAND'), ('b', 'tango_oscar', 'OSCAR-EF-TANGO-OSCAR'), ('c', 'tango_oscar', 'OSCAR-GHI-TANGO_OSCAR'),
      ('viewer', 'viewer', 'OSCAR-EF-COMMAND'), ('initials', 'command', 'OSCAR-COMMAND-VIEWER'), ('other', 'tango_oscar', 'OSCAR-EF-COMMAND'),
      ('plain', 'command', 'Command'), ('den', 'viewer', 'November (Den)'), ('none', 'viewer', NULL);`)
  const units = async () => (await db.query(`SELECT u.id, s.slug FROM public.users u
    CROSS JOIN unnest(ARRAY['alpha','command','compliance','echo','november_den','november_nest','serial','tango','training','victor','welfare']) s(slug)
    WHERE public.legacy_matches_unit(s.slug, u.role, u.oscar) ORDER BY 1, 2`)).rows
  const before = await units()
  assert.ok(before.some(row => row.id === 'a' && row.slug === 'command') && before.some(row => row.id === 'b' && row.slug === 'tango'))
  const migration = fs.readFileSync('supabase/migrations/20261228090000_oscar_codes_to_unit_labels.sql', 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  assert.deepEqual(Object.fromEntries((await db.query('SELECT id, oscar FROM public.users')).rows.map(row => [row.id, row.oscar])), {
    a: 'Command', b: 'Tango Oscar', c: 'Tango Oscar',
    viewer: 'OSCAR-EF-COMMAND', initials: 'OSCAR-COMMAND-VIEWER', other: 'OSCAR-EF-COMMAND',
    plain: 'Command', den: 'November (Den)', none: null,
  })
  assert.deepEqual(await units(), before)
})
