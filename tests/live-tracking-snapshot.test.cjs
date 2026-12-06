const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}
const id = n => `80000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('PostgreSQL returns pins with a server-measured age and the Papa each officer is escorting', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TYPE journey_status AS ENUM('planned','first_course','chapman','dessert','cocktail','broken_arrow','completed','cancelled');
    CREATE TABLE users(id uuid PRIMARY KEY, full_name text);
    CREATE TABLE pins(user_id uuid PRIMARY KEY, updated_at timestamptz, visible boolean DEFAULT true);
    -- Stands in for the real function, which decides who may see whom.
    CREATE FUNCTION get_active_user_locations()
    RETURNS TABLE(user_id uuid,full_name text,oscar text,role text,latitude numeric,longitude numeric,accuracy numeric,speed numeric,heading numeric,battery_level integer,updated_at timestamptz)
    LANGUAGE sql STABLE AS $$ SELECT u.id,u.full_name,'Delta'::text,'delta_oscar'::text,6.5::numeric,3.3::numeric,12::numeric,NULL::numeric,NULL::numeric,80,p.updated_at FROM pins p JOIN users u ON u.id=p.user_id WHERE p.visible $$;
    CREATE TABLE papas_basic(id uuid PRIMARY KEY, full_name text, title text);
    CREATE TABLE journeys(id uuid PRIMARY KEY,papa_id uuid,assigned_duty_officer_id uuid,status journey_status,is_deleted boolean NOT NULL DEFAULT false,status_updated_at timestamptz,created_at timestamptz DEFAULT now());
    CREATE TABLE journey_duty_officers(journey_id uuid,user_id uuid,status text);
    INSERT INTO users VALUES('${id(1)}','Ada Officer'),('${id(2)}','Bayo Officer'),('${id(3)}','Chika Officer'),('${id(4)}','Dayo Officer'),('${id(5)}','Efe Officer'),('${id(6)}','Hidden Officer');
    INSERT INTO pins VALUES('${id(1)}',now() - interval '45 seconds'),('${id(2)}',now() - interval '7 minutes'),('${id(3)}',now()),('${id(4)}',now()),('${id(5)}',now() + interval '20 seconds');
    INSERT INTO pins VALUES('${id(6)}',now(),false);
    INSERT INTO papas_basic VALUES('${id(20)}','Grace Adeyemi','Pastor'),('${id(21)}','Samuel Okoro','Bishop'),('${id(22)}','Tunde Bello',NULL);
    -- Ada: accepted two journeys under way; the one that moved last wins.
    INSERT INTO journeys(id,papa_id,status,status_updated_at) VALUES('${id(10)}','${id(20)}','cocktail',now() - interval '30 minutes'),('${id(11)}','${id(21)}','first_course',now() - interval '2 minutes');
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(1)}','acknowledged'),('${id(11)}','${id(1)}',NULL);
    -- Bayo: only asked, not accepted. Chika: declined, though still named as lead.
    INSERT INTO journey_duty_officers VALUES('${id(10)}','${id(2)}','pending'),('${id(11)}','${id(3)}','rejected');
    UPDATE journeys SET assigned_duty_officer_id='${id(3)}' WHERE id='${id(11)}';
    -- Dayo: legacy lead with no team row, on a journey in Broken Arrow.
    INSERT INTO journeys(id,papa_id,assigned_duty_officer_id,status,status_updated_at) VALUES('${id(12)}','${id(22)}','${id(4)}','broken_arrow',now());
    -- Efe: accepted, but the journey has not set off, is finished, or is deleted.
    INSERT INTO journeys(id,papa_id,status) VALUES('${id(13)}','${id(20)}','planned'),('${id(14)}','${id(20)}','completed');
    INSERT INTO journeys(id,papa_id,status,is_deleted) VALUES('${id(15)}','${id(20)}','cocktail',true);
    INSERT INTO journey_duty_officers VALUES('${id(13)}','${id(5)}','acknowledged'),('${id(14)}','${id(5)}','acknowledged'),('${id(15)}','${id(5)}','acknowledged');
  `)
  await db.exec(fs.readFileSync('supabase/migrations/20261206170000_live_tracking_snapshot.sql', 'utf8'))
  await db.exec(fs.readFileSync('supabase/migrations/20261206170000_live_tracking_snapshot.sql', 'utf8'))
  const snapshot = (await db.query('SELECT live_tracking_snapshot() AS s')).rows[0].s
  const pin = n => snapshot.locations.find(l => l.user_id === id(n))

  await t.test('only the pins the access function returns, with the server time', () => {
    assert.equal(snapshot.locations.length, 5)
    assert.equal(pin(6), undefined)
    assert.ok(Date.parse(snapshot.at))
    assert.equal(pin(1).latitude, 6.5)
    assert.equal(pin(1).battery_level, 80)
  })

  await t.test('age is measured by the server and is never negative', () => {
    assert.ok(pin(1).age_seconds >= 45 && pin(1).age_seconds < 60)
    assert.ok(pin(2).age_seconds >= 420 && pin(2).age_seconds < 440)
    assert.equal(pin(5).age_seconds, 0, 'a phone whose clock runs ahead is not given a negative age')
  })

  await t.test('an officer on two journeys is linked to the one that moved most recently', () => {
    assert.equal(pin(1).papa_name, 'Bishop Samuel Okoro')
    assert.equal(pin(1).journey_id, id(11))
    assert.equal(pin(1).journey_status, 'first_course')
  })

  await t.test('an officer who has not accepted, or who declined, is not shown as escorting', () => {
    assert.equal(pin(2).papa_name, null)
    assert.equal(pin(3).papa_name, null, 'declined, even though still named in the lead column')
  })

  await t.test('the legacy lead with no team row counts, and Broken Arrow is still an escort', () => {
    assert.equal(pin(4).papa_name, 'Tunde Bello')
    assert.equal(pin(4).journey_status, 'broken_arrow')
  })

  await t.test('journeys not yet started, finished or deleted link nobody', () => {
    assert.equal(pin(5).papa_name, null)
    assert.equal(pin(5).journey_id, null)
  })

  await t.test('no pins is an empty list; the function runs with the caller\'s own access', async () => {
    await db.exec('UPDATE pins SET visible=false')
    assert.deepEqual((await db.query('SELECT live_tracking_snapshot() AS s')).rows[0].s.locations, [])
    assert.equal((await db.query(`SELECT prosecdef FROM pg_proc WHERE proname='live_tracking_snapshot'`)).rows[0].prosecdef, false)
  })
})

function loadRule() {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync('lib/location-freshness.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, Date, Math, Number, String })
  return mod.exports
}

test('one rule: live under 2 minutes, stale to 10, then offline', () => {
  const { freshnessOf, FRESHNESS } = loadRule()
  const now = 50_000_000
  assert.equal(freshnessOf(now - 60_000, now), 'active')
  assert.equal(freshnessOf(now - 119_000, now), 'active')
  assert.equal(freshnessOf(now - 121_000, now), 'stale')
  assert.equal(freshnessOf(now - 9 * 60_000, now), 'stale')
  assert.equal(freshnessOf(now - 11 * 60_000, now), 'offline')
  assert.equal(freshnessOf(now + 5_000, now), 'active')
  for (const state of ['active', 'stale', 'offline']) assert.match(FRESHNESS[state].hex, /^#[0-9a-f]{6}$/)
})

test('a viewer whose clock is wrong still sees the true age', () => {
  const { seenAt, freshnessOf, ageLabel } = loadRule()
  // The pin is 7 minutes old by the server. The viewer's clock is 10 minutes
  // slow, so by its own clock the timestamp looks 3 minutes in the future.
  const viewerNow = Date.parse('2026-12-06T13:50:00Z')
  const pin = { age_seconds: 420, updated_at: '2026-12-06T13:53:00Z' }
  const seen = seenAt(pin, viewerNow)
  assert.equal(freshnessOf(seen, viewerNow), 'stale')
  assert.equal(ageLabel(seen, viewerNow), '7 min ago')
  // It keeps ageing while the feed is down.
  assert.equal(freshnessOf(seen, viewerNow + 4 * 60_000), 'offline')
  // By the timestamp alone, that viewer would have seen it as live.
  assert.equal(freshnessOf(seenAt({ updated_at: pin.updated_at }, viewerNow), viewerNow), 'active')
})

test('without a known age a pin is never shown as live; the feed says when it is behind', () => {
  const { seenAt, freshnessOf, feedDelayed, ageLabel } = loadRule()
  const now = 50_000_000
  assert.notEqual(freshnessOf(seenAt({ updated_at: null }, now), now), 'active')
  assert.notEqual(freshnessOf(seenAt({ updated_at: 'nonsense' }, now), now), 'active')
  assert.equal(feedDelayed(now - 10_000, now), false)
  assert.equal(feedDelayed(now - 31_000, now), true)
  assert.equal(feedDelayed(null, now), false)
  assert.equal(ageLabel(now - 5_000, now), 'just now')
  assert.equal(ageLabel(now - 40_000, now), '40 s ago')
})

test('the list, the legend and the pin all use the rule; the map reads once, one read at a time', () => {
  const map = fs.readFileSync('components/tracking/LiveTrackingMap.tsx', 'utf8')
  assert.match(map, /rpc\('live_tracking_snapshot'\)/)
  assert.match(map, /if \(options\.skipIfBusy && locationsInFlight\.current\) return true/)
  assert.match(map, /loadUserLocations\(\{ skipIfBusy: true \}\) \}, LOCATION_POLL_MS\)/)
  assert.match(map, /seen_at: seenAt\(row, readAt\)/)
  assert.doesNotMatch(map, /getStatusCategory/)
  assert.doesNotMatch(map, /minutesAgo/)
  assert.match(map, /Positions are delayed/)
  const pins = fs.readFileSync('components/tracking/LiveTrackingLeaflet.tsx', 'utf8')
  assert.doesNotMatch(pins, /minutesSince/)
  assert.match(pins, /const isStale = !status\.fresh/)
  // The popup pill needs a real colour, not a class name.
  assert.match(map, /color: STATUS_METADATA\[cat\]\.hex/)
})
