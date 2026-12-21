const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

function load(file) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module: mod, exports: mod.exports, require })
  return mod.exports
}
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const signs = load('lib/constants/call-signs.ts')
const route = load('lib/journey-type.ts')
const duty = load('lib/duty-workflow.ts')
const DEFAULT = 'airport_to_nest_to_theatre'

/** Every "Next:" prompt from the first sign until the final checkpoint. */
function prompts(origin, destination, type = DEFAULT) {
  const out = [signs.firstCallSignFor(origin, destination)]
  for (let i = 0; i < 6 && out[out.length - 1] !== 'complete'; i++) out.push(signs.nextCallSignFor(out[out.length - 1], origin, type, destination))
  return out
}

test('a transfer that ends at the Nest or Eagle Square is never prompted for Theatre call signs', () => {
  assert.deepEqual(prompts('Eagle Square', 'Nest'), ['cocktail', 'complete'])
  assert.deepEqual(prompts('Nest', 'Eagle Square'), ['first_course', 'cocktail', 'complete'])
  assert.deepEqual(prompts('Theatre', 'Eagle Square'), ['cocktail', 'complete'])
  assert.deepEqual(prompts('Theatre', 'Nest'), ['dessert', 'complete'])
  for (const destination of ['Nest', 'Eagle Square']) {
    for (const status of ['first_course', 'cocktail', 'chapman', 'dessert', 'broken_arrow']) {
      assert.notEqual(signs.nextCallSignFor(status, 'Nest', DEFAULT, destination), 'chapman', `${status} to ${destination}`)
    }
    assert.equal(signs.nextCallSignFor('broken_arrow', 'Nest', DEFAULT, destination), 'cocktail')
  }
})

test('journeys to the Theatre keep their order', () => {
  assert.deepEqual(prompts('Nest', 'Theatre'), ['first_course', 'cocktail', 'chapman', 'dessert', 'complete'])
  assert.deepEqual(prompts('Eagle Square', 'Theatre'), ['cocktail', 'first_course', 'chapman', 'dessert', 'complete'])
  assert.deepEqual(prompts('Eagle Square', 'Theatre', 'airport_to_theatre'), ['cocktail', 'chapman', 'dessert', 'complete'])
  // Callers that do not pass a destination get exactly the old answers.
  assert.equal(signs.nextCallSignFor('cocktail', 'Nest'), 'chapman')
  assert.equal(signs.nextCallSignFor('cocktail', 'Eagle Square', DEFAULT), 'first_course')
})

test('the duty officer card passes the destination', () => {
  assert.match(read('components/operations/CurrentMissionCard.tsx'), /nextCallSignFor\(status, journey\.origin, journey\.journey_type, journey\.destination\)/)
})

test('a route with Self-Driven at either end is saved as a self-arrival duty', () => {
  assert.equal(route.journeyTypeForRoute('Theatre', 'Self-Driven', DEFAULT), 'self_arrival')
  assert.equal(route.journeyTypeForRoute('Self-Driven', 'Theatre', DEFAULT), 'self_arrival')
  assert.equal(route.journeyTypeForRoute('self driven', 'Nest', ''), 'self_arrival')
  assert.equal(route.journeyTypeForRoute('Nest', 'Theatre', DEFAULT), DEFAULT)
  assert.equal(route.journeyTypeForRoute('Eagle Square', 'Theatre', 'airport_to_theatre'), 'airport_to_theatre')
  assert.equal(route.journeyTypeForRoute('Nest', 'Theatre', ''), DEFAULT)
  const form = read('app/(dashboard)/journeys/JourneysClient.tsx')
  assert.equal((form.match(/journey_type: journeyTypeForRoute\(formData\.origin, formData\.destination, formData\.journey_type\),/g) || []).length, 1, 'create saves it')
  assert.equal((form.match(/journey_type: journeyTypeForEditedRoute\(selectedJourney, formData\.origin, formData\.destination, formData\.journey_type\),/g) || []).length, 1, 'edit saves it')
})

test('Edit Journey has no Journey Type picker; the route decides', () => {
  const form = read('app/(dashboard)/journeys/JourneysClient.tsx')
  assert.doesNotMatch(form, /edit_journey_type/)
  assert.doesNotMatch(form, /Eagle Square → Nest → Theatre/)
  const was = { origin: 'Theatre', destination: 'Self-Driven' }
  // Route left alone: keeps what it was saved with.
  assert.equal(route.journeyTypeForEditedRoute(was, 'Theatre', 'Self-Driven', 'self_arrival'), 'self_arrival')
  assert.equal(route.journeyTypeForEditedRoute({ origin: 'Eagle Square', destination: 'Theatre' }, 'Eagle Square', 'Theatre', 'airport_to_theatre'), 'airport_to_theatre')
  // An older self-arrival with no Self-Driven in its route is not changed by an edit that leaves the route alone.
  assert.equal(route.journeyTypeForEditedRoute({ origin: 'Nest', destination: 'Theatre' }, 'Nest', 'Theatre', 'self_arrival'), 'self_arrival')
  // Route moved off Self-Driven: no longer a self-arrival.
  assert.equal(route.journeyTypeForEditedRoute(was, 'Theatre', 'Nest', 'self_arrival'), DEFAULT)
  // Route moved onto Self-Driven: becomes one.
  assert.equal(route.journeyTypeForEditedRoute({ origin: 'Nest', destination: 'Theatre' }, 'Theatre', 'Self-Driven', DEFAULT), 'self_arrival')
  // Other types survive a route change.
  assert.equal(route.journeyTypeForEditedRoute({ origin: 'Eagle Square', destination: 'Nest' }, 'Eagle Square', 'Theatre', 'airport_to_theatre'), 'airport_to_theatre')
})

test('Theatre to Self-Driven needs no escort and ends when Papa has left in his own transport', () => {
  const leg = { origin: 'Theatre', destination: 'Self-Driven', assigned_theatre_id: 't1', journey_type: route.journeyTypeForRoute('Theatre', 'Self-Driven', DEFAULT) }
  assert.equal(duty.isSelfArrival(leg), true)
  assert.equal(duty.needsReturnEscort(leg), false)
  assert.deepEqual([...duty.dutyCompletionReasons(leg, null)], ['papa_departed'])
})

const id = n => `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const GUARD = 'supabase/migrations/20261121100000_self_arrival_duty_completion.sql'

test('the database closes a Theatre to Self-Driven duty saved that way, and still refuses one that is not', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '${id(1)}'::uuid $$;
    CREATE FUNCTION is_active_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION is_trusted_backend() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TYPE journey_status AS ENUM('planned','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TABLE journeys(id uuid PRIMARY KEY, papa_id uuid, assigned_duty_officer_id uuid, assigned_theatre_id uuid, status journey_status,
      origin text, destination text, journey_type text, is_deleted boolean NOT NULL DEFAULT false, status_updated_at timestamptz,
      completed_at timestamptz, completed_by uuid, updated_at timestamptz);
    CREATE TABLE journey_duty_officers(journey_id uuid, user_id uuid, is_lead boolean, status text);`)
  await db.exec(fs.readFileSync('supabase/migrations/20261026110000_do_continuous_papa_duty.sql', 'utf8'))
  await db.exec(fs.readFileSync(GUARD, 'utf8'))
  await db.exec(`INSERT INTO journeys(id, papa_id, status, origin, destination, assigned_theatre_id, journey_type) VALUES
      ('${id(10)}','${id(90)}','chapman','Theatre','Self-Driven','${id(91)}','self_arrival'),
      ('${id(11)}','${id(90)}','chapman','Theatre','Self-Driven','${id(91)}','${DEFAULT}');
    INSERT INTO journey_duty_officers SELECT id, '${id(1)}', true, 'acknowledged' FROM journeys;`)
  await db.exec(`SELECT complete_do_journey('${id(10)}','papa_departed')`)
  const done = (await db.query('SELECT status, do_completion_reason, do_return_destination FROM journeys WHERE id=$1', [id(10)])).rows[0]
  assert.deepEqual(done, { status: 'completed', do_completion_reason: 'papa_departed', do_return_destination: null })
  await assert.rejects(db.exec(`SELECT complete_do_journey('${id(11)}','papa_departed')`), error => error.code === '23514')
})

const ASSIGN = 'supabase/migrations/20261213160000_admin_grant_can_assign_duty_officers.sql'

test('an officer with the admin grant can assign duty officers; other officers still cannot', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user'),'')::uuid $$;
    CREATE TABLE users(id uuid PRIMARY KEY, role text, oscar text, has_admin_access boolean NOT NULL DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE journeys(id uuid PRIMARY KEY, assigned_duty_officer_id uuid, assigned_do_id uuid);
    CREATE TABLE journey_duty_officers(journey_id uuid, user_id uuid, is_lead boolean, status text, acknowledged_at timestamptz);
    INSERT INTO users(id, role, oscar, has_admin_access, is_active) VALUES
      ('${id(1)}','delta_oscar','Delta',true,true), ('${id(2)}','delta_oscar','Delta',false,true),
      ('${id(3)}','command',null,false,true), ('${id(4)}','delta_oscar','Delta',true,false), ('${id(5)}','delta_oscar','Delta',false,true);
    INSERT INTO journeys(id) VALUES ('${id(10)}');`)
  const src = read('supabase/migrations/20261120120000_chat_removals_cleared_on_reassignment.sql')
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.replace_journey_duty_officers')
  await db.exec(src.slice(start, src.indexOf('\n$$;', start) + 4))
  const as = n => db.exec(`SELECT set_config('test.user','${id(n)}',false)`)
  const assign = `SELECT replace_journey_duty_officers('${id(10)}', '[{"user_id":"${id(5)}","is_lead":true},{"user_id":"${id(2)}","is_lead":false}]'::jsonb)`
  const refused = () => assert.rejects(db.exec(assign), error => error.code === '42501')

  await as(1)
  await refused() // the defect: the grant was ignored

  await db.exec(read(ASSIGN))
  await db.exec(read(ASSIGN))

  await as(1)
  await db.exec(assign)
  const team = (await db.query('SELECT user_id, is_lead, status FROM journey_duty_officers ORDER BY user_id')).rows
  assert.deepEqual(team, [{ user_id: id(2), is_lead: false, status: 'pending' }, { user_id: id(5), is_lead: true, status: 'pending' }])
  assert.equal((await db.query('SELECT assigned_duty_officer_id FROM journeys')).rows[0].assigned_duty_officer_id, id(5))

  await as(3); await db.exec(assign) // Command keeps its access
  await as(2); await refused() // an ordinary officer
  await as(4); await refused() // the grant on an inactive account
  await db.exec(`SELECT set_config('test.user','',false)`); await refused() // signed out
})

test('the assignment migration restates the deployed function with only the grant added', () => {
  const body = (file) => { const s = read(file); const a = s.indexOf('CREATE OR REPLACE FUNCTION public.replace_journey_duty_officers'); return s.slice(a, s.indexOf('\n$$;', a) + 4) }
  const before = body('supabase/migrations/20261120120000_chat_removals_cleared_on_reassignment.sql')
  const after = body(ASSIGN)
    .replace('  caller_admin boolean;\n', '')
    .replace('SELECT role::text, oscar, coalesce(has_admin_access, false) INTO caller_role, caller_oscar, caller_admin', 'SELECT role::text, oscar INTO caller_role, caller_oscar')
    .replace('    NOT caller_admin\n    AND caller_role <> ALL(', '    caller_role <> ALL(')
  assert.equal(after, before)
  assert.match(read(ASSIGN), /REVOKE ALL ON FUNCTION public\.replace_journey_duty_officers\(uuid, jsonb\) FROM PUBLIC, anon;/)
})
