const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Optional runtime: see tests/chat-access-postgres.test.cjs.
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const migration = fs.readFileSync('supabase/migrations/20261229220000_tidy_officer_names.sql', 'utf8')
const NAMES = {
  'ABIOLA OYENIRAN': 'Abiola Oyeniran', 'abiola oyeniran': 'Abiola Oyeniran', 'aBIOLA oyeNIRAN': 'Abiola Oyeniran',
  'Abiola Oyeniran': 'Abiola Oyeniran', '  OLUWATOSIN   ogunbanjo ': 'Oluwatosin Ogunbanjo',
  'ADE-OJO BIMPE': 'Ade-Ojo Bimpe', "SEAN O'BRIEN": "Sean O'Brien", "MA'ARUF bello": "Ma'aruf Bello", 'Ma’aruf Bello': 'Ma’aruf Bello',
  'Ronald McDonald': 'Ronald McDonald', 'OluwaTosin Ade': 'OluwaTosin Ade', 'JOHN A. ADE': 'John A. Ade', 'TJ Bello': 'TJ Bello', 'TJ BELLO': 'Tj Bello',
  'JOHN ADE III': 'John Ade III', 'PASTOR (MRS) ADE': 'Pastor (Mrs) Ade', 'ṢỌLÁ ẸGBẸ́': 'Ṣọlá Ẹgbẹ́', 'A': 'A', '': '',
}

test('actual PostgreSQL: names are kept in proper case however they were typed', { skip: !PGlite && 'Optional PostgreSQL runtime is not installed.' }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
    CREATE TABLE public.users(id int PRIMARY KEY, full_name text, phone text, touched int DEFAULT 0);
    CREATE FUNCTION public.count_touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.touched := OLD.touched + 1; RETURN NEW; END $$;
    CREATE TRIGGER count_touch BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.count_touch();
    INSERT INTO public.users(id, full_name) VALUES (1, 'OLUWATOSIN OGUNBANJO'), (2, 'Abiola Oyeniran'), (3, NULL);
  `)
  await db.exec(migration)
  await db.exec(migration) // repeatable

  const all = async () => (await db.query('SELECT id, full_name, touched FROM public.users ORDER BY id')).rows
  assert.deepEqual(await all(), [
    { id: 1, full_name: 'Oluwatosin Ogunbanjo', touched: 1 }, { id: 2, full_name: 'Abiola Oyeniran', touched: 0 }, { id: 3, full_name: null, touched: 0 },
  ], 'only names that needed it were touched, and only once')

  for (const [typed, kept] of Object.entries(NAMES)) {
    const { rows } = await db.query('SELECT public.tidy_person_name($1) AS once, public.tidy_person_name(public.tidy_person_name($1)) AS twice', [typed])
    assert.equal(rows[0].once, kept, typed)
    assert.equal(rows[0].twice, kept, `${typed}, tidied again`)
  }

  await db.exec(`GRANT ALL ON public.users TO authenticated; SET ROLE authenticated;
    INSERT INTO public.users(id, full_name) VALUES (4, 'new OFFICER');
    UPDATE public.users SET full_name = 'ABIOLA OYENIRAN' WHERE id = 2;
    RESET ROLE;`)
  const names = Object.fromEntries((await all()).map(row => [row.id, row.full_name]))
  assert.equal(names[4], 'New Officer', 'someone signing up')
  assert.equal(names[2], 'Abiola Oyeniran', 'someone editing their own profile')
})
