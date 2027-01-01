// 20270101210000: a Cheetah can carry a Papa of its own programme, and is shown
// with his or her last name wherever one is chosen.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

// Optional runtime: npm install --prefix <dir> @electric-sql/pglite, then set CHAT_POSTGRES_RUNTIME to it.
let PGlite = null
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || require('node:path').resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch { /* skipped below */ }

const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/cheetah-name.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: mod, exports: mod.exports })
const { papaLastName, cheetahName, withPapaNames } = mod.exports
const migration = fs.readFileSync('supabase/migrations/20270101210000_cheetah_papa.sql', 'utf8')

test('a Papa is named by the last word, with Jnr kept beside the surname', () => {
  const cases = { 'Ada Obi': 'Obi', ' Tunde  Ade Bello ': 'Bello', 'Sam Eze Jnr': 'Eze Jnr', 'Sam Eze Jr.': 'Eze Jr.', Zed: 'Zed', 'Zed Jnr': 'Jnr', '': '' }
  for (const [name, last] of Object.entries(cases)) assert.equal(papaLastName(name), last, name)
  assert.equal(papaLastName(null), '')
})

test('a Cheetah shows its Papa beside the call sign, and only the call sign without one', () => {
  assert.equal(cheetahName({ call_sign: 'CHEETAH-005', papa_name: 'Ada Obi' }), 'CHEETAH-005 (Obi)')
  assert.equal(cheetahName({ call_sign: 'CHEETAH-005', papa_name: null }), 'CHEETAH-005')
  assert.equal(cheetahName({ call_sign: null, registration_number: 'ABC 1' }), 'ABC 1')
  assert.equal(cheetahName(undefined), 'Cheetah')
  assert.equal(cheetahName({ call_sign: 'CHEETAH-007', music_ministers_program_id: 'p1' }), 'CHEETAH-007 (Music Ministers)')
  const named = withPapaNames([{ id: 'a', papa_id: 'p' }, { id: 'b', papa_id: 'gone' }, { id: 'c' }], [{ id: 'p', full_name: 'Ada Obi' }])
  assert.deepEqual([...named].map(cheetah => cheetah.papa_name), ['Ada Obi', null, null])
})

test('the migration adds two optional columns and touches no access rule', () => {
  const sql = migration.replace(/--.*$/gm, '')
  assert.match(sql, /SET LOCAL lock_timeout = '3s'/)
  assert.match(sql, /ADD COLUMN IF NOT EXISTS papa_id uuid REFERENCES public\.papas\(id\) ON DELETE SET NULL,/)
  assert.match(sql, /ADD COLUMN IF NOT EXISTS music_ministers_program_id uuid;/)
  assert.equal(sql.match(/REFERENCES/g).length, 1, 'a second link to programs would break every programs(name) read')
  assert.doesNotMatch(sql, /\b(POLICY|GRANT|DELETE FROM|NOT NULL|UPDATE public)\b/)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.cheetah_papa_on_programme\(\) FROM PUBLIC, anon, authenticated/)
})

test('actual PostgreSQL: the Papa is one on the Cheetah\'s programme, and is cleared when it moves', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed; see the note in this test.' }, async t => {
  const db = new PGlite()
  t.after(async () => db.close())
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const [P1, P2, ADA, BEN, CAR] = [1, 2, 11, 12, 21].map(id)
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon;
    CREATE TABLE public.programs(id uuid PRIMARY KEY);
    CREATE TABLE public.papas(id uuid PRIMARY KEY, full_name text, program_id uuid);
    CREATE TABLE public.cheetahs(id uuid PRIMARY KEY, call_sign text, program_id uuid REFERENCES public.programs(id) ON DELETE SET NULL);
    INSERT INTO public.programs VALUES ('${P1}'), ('${P2}');
    INSERT INTO public.papas VALUES ('${ADA}', 'Ada Obi', '${P1}'), ('${BEN}', 'Ben Eze', '${P2}');
    INSERT INTO public.cheetahs VALUES ('${CAR}', 'CHEETAH-001', '${P1}');
    -- Officers such as Tango cannot read every Papa; the rule must work for them.
    ALTER TABLE public.papas ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE ON public.cheetahs TO authenticated;
  `)
  await db.exec(migration)
  await db.exec(migration)
  const papa = async () => (await db.query('SELECT papa_id FROM public.cheetahs WHERE id = $1', [CAR])).rows[0].papa_id
  const officer = async (sql, values) => { await db.exec('SET ROLE authenticated'); try { return await db.query(sql, values) } finally { await db.exec('RESET ROLE') } }
  const set = (papaId, programId) => officer('UPDATE public.cheetahs SET papa_id = $1, program_id = $2 WHERE id = $3', [papaId, programId, CAR])

  assert.equal(await papa(), null, 'cars already on record start without one')
  await set(ADA, P1)
  assert.equal(await papa(), ADA)
  await officer('UPDATE public.cheetahs SET call_sign = $1 WHERE id = $2', ['CHEETAH-002', CAR])
  assert.equal(await papa(), ADA, 'other edits keep the Papa')

  await assert.rejects(set(BEN, P1), error => error.hint === 'tango_driver_guard' && /not on this Cheetah's programme/.test(error.message))
  await assert.rejects(officer('INSERT INTO public.cheetahs(id, papa_id) VALUES ($1, $2)', [id(22), ADA]), /not on this Cheetah's programme/)

  await officer('UPDATE public.cheetahs SET program_id = $1 WHERE id = $2', [P2, CAR])
  assert.equal(await papa(), null, 'put on another programme, as the picker does')
  await set(ADA, P1); await set(BEN, P2)
  assert.equal(await papa(), BEN, 'both changed together')

  const music = async () => (await db.query('SELECT music_ministers_program_id AS at FROM public.cheetahs WHERE id = $1', [CAR])).rows[0].at
  const share = (at, programId) => officer('UPDATE public.cheetahs SET papa_id = NULL, music_ministers_program_id = $1, program_id = $2 WHERE id = $3', [at, programId, CAR])
  await assert.rejects(officer('UPDATE public.cheetahs SET music_ministers_program_id = $1 WHERE id = $2', [P2, CAR]), /cheetahs_papa_or_music_ministers/, 'one Papa or all the music ministers, not both')
  await share(P2, P2)
  assert.deepEqual([await papa(), await music()], [null, P2])
  await share(P1, P1)
  assert.equal(await music(), P1, 'moved, and chosen again in the same save')
  await officer('UPDATE public.cheetahs SET program_id = $1 WHERE id = $2', [P2, CAR])
  assert.equal(await music(), null, 'put on another programme, as the picker does')
  await share(P2, P2)
  await db.query('DELETE FROM public.programs WHERE id = $1', [P2])
  assert.deepEqual([await papa(), await music()], [null, null], 'its programme was deleted')
  await set(ADA, P1)
  await db.query('DELETE FROM public.papas WHERE id = $1', [ADA])
  assert.equal(await papa(), null, 'its Papa was deleted')
})
