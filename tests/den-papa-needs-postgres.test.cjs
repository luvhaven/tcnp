// Who the database lets see a programme's Papas through the Den, using the functions as the migrations wrote them.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const id = n => `62000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** One function exactly as the newest migration that defines it has it. */
const fn = (file, name) => {
  const sql = fs.readFileSync(`supabase/migrations/${file}`, 'utf8').match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`))
  assert.ok(sql, `${name} is in ${file}`)
  return sql[0]
}
const LEAD = id(1), SUB_LEAD = id(2), ON = id(3), OFF = id(4), OTHER_UNIT = id(5), LEFT_DEN = id(6), COMMAND = id(7)
const PROGRAMME = id(50), OTHER = id(51), DEN = id(60), VICTOR = id(61)

test('the Den lead, sub-leads and the members on the programme see every Papa on it, and nobody else in a unit does', { skip: !PGlite }, async () => {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user', true),'')::uuid $$;
    CREATE TABLE users(id uuid PRIMARY KEY, role text DEFAULT 'viewer', has_admin_access boolean DEFAULT false, is_active boolean DEFAULT true, activation_status text DEFAULT 'active');
    CREATE TABLE units(id uuid PRIMARY KEY, slug text, is_active boolean DEFAULT true);
    CREATE TABLE unit_memberships(unit_id uuid, user_id uuid, access_level text, status text DEFAULT 'active');
    CREATE TABLE title_assignments(user_id uuid, program_id uuid, is_active boolean DEFAULT true);
    CREATE TABLE papas(id uuid PRIMARY KEY, program_id uuid, title text, full_name text, profile_photo_url text, organization text, "position" text,
      is_first_time boolean, past_invites_count integer, entourage_count integer, entourage_size integer, dietary_restrictions text, food_preferences text,
      water_temperature text, special_requirements text, arrival_date date, departure_date date, is_deleted boolean);
    CREATE TABLE papa_entourage_members(papa_id uuid);
    CREATE TABLE den_guest_notes(papa_id uuid);
    CREATE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION is_tango_programme_lead() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    ${fn('20261109120000_separate_officer_admin_access.sql', 'is_admin')}
    ${fn('20260901090000_unit_operations_foundation.sql', 'is_unit_member')}
    ${fn('20261121140000_tango_programme_lead.sql', 'can_coordinate_unit')}
    ${fn('20261115150000_programme_addition_requests.sql', 'is_program_active_officer')}
    ${fn('20261115160000_den_programme_plans_and_guest_notes.sql', 'can_view_den_program')}
    ${fn('20261115160000_den_programme_plans_and_guest_notes.sql', 'den_guest_profiles')}
    INSERT INTO users(id) SELECT unnest(ARRAY['${LEAD}','${SUB_LEAD}','${ON}','${OFF}','${OTHER_UNIT}','${LEFT_DEN}']::uuid[]);
    INSERT INTO users(id, role) VALUES ('${COMMAND}', 'head_of_command');
    INSERT INTO units VALUES ('${DEN}','november_den'),('${VICTOR}','victor');
    INSERT INTO unit_memberships(unit_id, user_id, access_level) VALUES ('${DEN}','${LEAD}','head'),('${DEN}','${SUB_LEAD}','sub_lead'),('${DEN}','${ON}','member'),('${DEN}','${OFF}','member'),('${VICTOR}','${OTHER_UNIT}','head');
    INSERT INTO unit_memberships VALUES ('${DEN}','${LEFT_DEN}','member','inactive');
    INSERT INTO title_assignments(user_id, program_id) VALUES ('${ON}','${PROGRAMME}'),('${OFF}','${OTHER}'),('${OTHER_UNIT}','${PROGRAMME}'),('${LEFT_DEN}','${PROGRAMME}');
    INSERT INTO title_assignments VALUES ('${OFF}','${PROGRAMME}',false);
    -- No hotel, no journey: being on the programme is enough.
    INSERT INTO papas(id, program_id, full_name, entourage_size, is_deleted) VALUES ('${id(70)}','${PROGRAMME}','Ada',3,false),('${id(71)}','${PROGRAMME}','Bola',null,null),
      ('${id(72)}','${PROGRAMME}','Removed',null,true),('${id(73)}','${OTHER}','Elsewhere',null,false);`)
  const sees = async (user, programme = PROGRAMME) => {
    await db.query(`SELECT set_config('test.user', $1, false)`, [user])
    const allowed = (await db.query('SELECT can_view_den_program($1) AS ok', [programme])).rows[0].ok
    const names = (await db.query('SELECT full_name FROM den_guest_profiles($1)', [programme])).rows.map(row => row.full_name)
    assert.equal(allowed, names.length > 0, 'the answer and the list agree')
    return names
  }
  for (const user of [LEAD, SUB_LEAD, ON, COMMAND]) assert.deepEqual(await sees(user), ['Ada', 'Bola'])
  for (const user of [OFF, OTHER_UNIT, LEFT_DEN, '']) assert.deepEqual(await sees(user), [])
  assert.deepEqual(await sees(ON, OTHER), [], 'a member sees only the programme they are on')
  assert.deepEqual(await sees(OFF, OTHER), ['Elsewhere'])
  await db.close()
})
