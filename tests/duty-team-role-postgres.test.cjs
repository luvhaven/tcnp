const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `62000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const read = file => fs.readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
const BEFORE = '20261213160000_admin_grant_can_assign_duty_officers.sql'
const FIX = '20261222140000_duty_team_needs_a_role.sql'
const DEFINES = 'CREATE OR REPLACE FUNCTION public.replace_journey_duty_officers('

const LEADERS = ['super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_operations', 'head_of_command', 'command', 'hod', 'hop']
const LABELS = ['Command', 'Head, Command', 'Command Centre', 'Captain', 'Vice Captain', 'command']

test('PostgreSQL: an Oscar label cannot change a duty team; a role or the admin grant can', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
    CREATE TABLE users(id uuid PRIMARY KEY, role text, oscar text, has_admin_access boolean DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE journeys(id uuid PRIMARY KEY, assigned_duty_officer_id uuid, assigned_do_id uuid);
    CREATE TABLE journey_duty_officers(journey_id uuid, user_id uuid, is_lead boolean, status text, acknowledged_at timestamptz);
    INSERT INTO users(id, role, oscar) VALUES('${id(1)}','delta_oscar','Delta'),('${id(2)}','delta_oscar','Delta'),('${id(3)}','viewer','Command');
    INSERT INTO journeys(id) VALUES('${id(10)}');`)
  await db.exec(read(BEFORE))

  const reset = () => db.exec(`DELETE FROM journey_duty_officers WHERE true;
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}',true,'acknowledged',now());
    UPDATE journeys SET assigned_duty_officer_id='${id(1)}', assigned_do_id='${id(1)}' WHERE true;`)
  const be = (role, oscar, extra = '') => db.exec(`UPDATE users SET role='${role}', oscar=${oscar ? `'${oscar}'` : 'NULL'}, has_admin_access=false, is_active=true, activation_status='active' WHERE id='${id(3)}';
    ${extra ? `UPDATE users SET ${extra} WHERE id='${id(3)}';` : ''} SELECT set_config('test.user','${id(3)}',false)`)
  const takeOver = () => db.exec(`SELECT replace_journey_duty_officers('${id(10)}','[{"user_id":"${id(3)}","is_lead":true}]')`)
  const lead = async () => {
    const team = (await db.query('SELECT user_id, status FROM journey_duty_officers WHERE is_lead')).rows
    const journey = (await db.query('SELECT assigned_duty_officer_id AS a, assigned_do_id AS b FROM journeys')).rows[0]
    assert.equal(team.length, 1)
    assert.deepEqual([journey.a, journey.b], [team[0].user_id, team[0].user_id])
    return team[0].user_id
  }
  const refused = async why => {
    await assert.rejects(takeOver(), error => error.code === '42501', why)
    assert.equal(await lead(), id(1), `${why}: the team is untouched`)
  }

  await t.test('before: the label alone was enough', async () => {
    await reset(); await be('viewer', 'Command'); await takeOver()
    assert.equal(await lead(), id(3))
  })

  await db.exec(read(FIX))
  await db.exec(read(FIX)) // applying twice is harmless
  await reset()

  await t.test('no label is enough, for an ordinary officer or one on DO duty', async () => {
    for (const role of ['viewer', 'delta_oscar']) for (const label of LABELS) { await be(role, label); await refused(`${role}, ${label}`) }
  })

  await t.test('every leadership role and the admin grant still work, whatever the label', async () => {
    for (const role of LEADERS) { await reset(); await be(role, null); await takeOver(); assert.equal(await lead(), id(3), role) }
    await reset(); await be('viewer', 'Delta', 'has_admin_access=true'); await takeOver()
    assert.equal(await lead(), id(3))
    await reset()
  })

  await t.test('an inactive, unapproved or signed-out caller is refused', async () => {
    await be('command', 'Command', 'is_active=false'); await refused('inactive')
    await be('command', 'Command', `activation_status='pending'`); await refused('not approved')
    await be('viewer', 'Delta', 'has_admin_access=true, is_active=false'); await refused('inactive admin grant')
    await db.exec(`SELECT set_config('test.user','',false)`); await refused('signed out')
  })
})

// This rule was removed once (20261019160000) and came back when the function
// was next restated, so the newest definition is always checked.
test('the newest definition of replace_journey_duty_officers never reads the Oscar label', () => {
  const newest = fs.readdirSync('supabase/migrations').filter(file => file.endsWith('.sql')).sort().filter(file => read(file).includes(DEFINES)).at(-1)
  assert.ok(newest >= FIX)
  const sql = read(newest), start = sql.lastIndexOf(DEFINES)
  assert.doesNotMatch(sql.slice(start, sql.indexOf('\n$$;', start)), /oscar/i)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.replace_journey_duty_officers\(uuid, jsonb\) FROM PUBLIC, anon;/)
})
