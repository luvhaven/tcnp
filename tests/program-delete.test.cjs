const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const route = fs.readFileSync('app/api/programs/[id]/route.ts', 'utf8')
const client = fs.readFileSync('app/(dashboard)/programs/ProgramsClient.tsx', 'utf8')

test('a programme is deleted through the server route, its titles removed first', () => {
  assert.match(client, /fetch\(`\/api\/programs\/\$\{id\}`, \{ method: 'DELETE' \}\)/)
  assert.doesNotMatch(client, /from\('programs'\)\.delete/)
  const titles = route.indexOf(".from('title_assignments').delete().eq('program_id', id)")
  const programme = route.indexOf(".from('programs').delete(")
  assert.ok(titles > 0 && programme > titles, 'title assignments are removed before the programme')
  // The programme itself is deleted with the caller's session, so RLS still decides
  assert.match(route, /await supabase\.from\('programs'\)\.delete/)
  // ... and the route asks for the same people that policy admits, before any title goes.
  assert.match(route, /!isCommandAuthority\(profile\.role, profile\.has_admin_access\)/)
})

test('PostgreSQL: deleting a programme clashed with a permanent title until its titles go first', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE TABLE programs(id int PRIMARY KEY);
    CREATE TABLE title_assignments(id serial PRIMARY KEY, user_id int, title_id int,
      program_id int REFERENCES programs(id) ON DELETE SET NULL, is_active boolean DEFAULT true,
      UNIQUE(user_id, title_id, program_id));
    CREATE UNIQUE INDEX title_assignments_one_active_global ON title_assignments(user_id, title_id) WHERE program_id IS NULL AND is_active;
    INSERT INTO programs VALUES (1);
    INSERT INTO title_assignments(user_id, title_id, program_id) VALUES (7, 3, NULL), (7, 3, 1);`)
  await assert.rejects(db.exec('DELETE FROM programs WHERE id = 1'), error => error.code === '23505')
  await db.exec('DELETE FROM title_assignments WHERE program_id = 1; DELETE FROM programs WHERE id = 1')
  const { rows } = await db.query('SELECT user_id, title_id, program_id FROM title_assignments')
  assert.deepEqual(rows, [{ user_id: 7, title_id: 3, program_id: null }]) // the permanent title is untouched
})
