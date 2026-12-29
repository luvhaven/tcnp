const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { loadModule, screen, called, skip } = require('./command-dom.cjs')

const { updatePin } = loadModule('components/tracking/pin-updates.ts')
const { flightCallsignCandidates, normalizeFlightId } = loadModule('lib/flight-tracking.ts')

function fakeMarker() {
  const done = []
  const popup = { options: { autoPan: true }, setContent(text) { done.push(['popup', text, popup.options.autoPan]) } }
  return { done, popup, setLatLng: at => done.push(['move', at]), setIcon: icon => done.push(['icon', icon]), getPopup: () => popup }
}
const view = { lat: 6.5, lng: 3.4, icon: '<a>', popup: 'Updated just now' }

test('a pin that has not changed is left alone', () => {
  const marker = fakeMarker()
  updatePin(marker, view, { ...view }, () => assert.fail('no new icon'))
  assert.deepEqual(marker.done, [])
})

test('only what changed on a pin is changed, and an open popup does not pull the map back', () => {
  const marker = fakeMarker()
  updatePin(marker, view, { ...view, popup: 'Updated 20 s ago' }, () => assert.fail('no new icon'))
  assert.deepEqual(marker.done, [['popup', 'Updated 20 s ago', false]])
  assert.equal(marker.popup.options.autoPan, true, 'opening a pin still brings it into view')
  marker.done.length = 0
  marker.setLatLng = at => marker.done.push(['move', at, marker.popup.options.autoPan])
  updatePin(marker, view, { ...view, lat: 6.6, icon: '<b>' }, () => 'new icon')
  assert.deepEqual(marker.done, [['move', [6.6, 3.4], false], ['icon', 'new icon']], 'a moving pin does not pull the map either')
  assert.equal(marker.popup.options.autoPan, true)
})

test('the map asks only for journeys under way, and once per burst of changes', () => {
  const map = fs.readFileSync('components/tracking/LiveTrackingMap.tsx', 'utf8').replace(/\r\n/g, '\n')
  const load = map.split('const loadJourneys = async')[1].split('const roleCounts')[0]
  assert.match(load, /\.select\('id, status'\)\s*\.not\('status', 'in', '\(completed,cancelled,planned,scheduled,planning\)'\)\s*\.or\('is_deleted\.is\.null,is_deleted\.eq\.false'\)/)
  assert.match(map, /journeyTimer = setTimeout\(\(\) => \{ void loadJourneys\(\) \}, 800\)/)
  const pins = fs.readFileSync('components/tracking/LiveTrackingLeaflet.tsx', 'utf8')
  assert.equal((pins.match(/^ {4}applyBasemap\(map, basemap\)/gm) || []).length, 1, 'the tiles are attached once on opening')
})

test('a Broken Arrow is named on the map, with a way to its duty officer\'s pin', { skip }, async t => {
  let drawn
  const user = { id: 'leader', role: 'admin', has_admin_access: true }
  const pin = { user_id: 'do-1', full_name: 'Bola Ade', oscar: 'Delta', role: 'delta_oscar', latitude: 6.5, longitude: 3.4, accuracy: 10, speed: null, battery_level: 80, updated_at: new Date().toISOString(), age_seconds: 5 }
  const page = await screen(t, {
    user,
    answer: query => {
      if (query.table === 'rpc:live_tracking_snapshot') return { data: { locations: [pin] }, error: null }
      if (query.table === 'journeys') return called(query, 'in')
        ? { data: [{ id: 'journey-1', assigned_duty_officer_id: null, papas: { full_name: 'Pastor Ade' }, journey_duty_officers: [{ user_id: 'do-1', status: 'acknowledged' }, { user_id: 'do-2', status: 'rejected' }] }], error: null }
        : { data: [{ id: 'journey-1', status: 'broken_arrow' }, { id: 'journey-2', status: 'first_course' }], error: null }
      return { data: [], error: null }
    },
    mocks: {
      'next/dynamic': { __esModule: true, default: () => props => { drawn = props; return null } },
      '@/hooks/useLocationSharing': { useLocationSharing: () => ({ enabled: true, checked: true, pending: false, error: null, setEnabled() {} }) },
      '@/lib/location-sharing': { isLocationSharingEnabled: () => true },
    },
  })
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ available: false }) })
  await page.show('components/tracking/LiveTrackingMap.tsx')
  assert.match(page.text(), /Broken Arrow: Pastor Ade/)
  assert.deepEqual([...drawn.emergencyUserIds], ['do-1'], 'an officer who declined is not ringed')
  await page.click(page.button('Show Bola Ade on the map'))
  assert.equal(drawn.focus.userId, 'do-1')
  // The card does the same, and on a phone the list makes way for the map.
  await page.click(page.button('Show officers'))
  assert.ok(page.has('Hide officers'))
  await page.click([...page.window.document.querySelectorAll('button[aria-label="Show Bola Ade on the map"]')].at(-1))
  assert.ok(page.has('Show officers'))
})

test('the Papa flight watch accepts the callsign the server matched', () => {
  const lookup = new Set(flightCallsignCandidates('BA75'))
  assert.ok(lookup.has(normalizeFlightId('BAW75  ')))
  assert.match(fs.readFileSync('components/aviation/PapaFlightMonitor.tsx', 'utf8'), /expected = new Set\(flightCallsignCandidates\(lookup\)\)/)
})

const papa = { id: 'papa-1', title: 'Pastor', full_name: 'Ade', program_id: null, flight_number: 'BA75', airline: 'British Airways', flight_departure_time: '2026-01-05T08:00:00Z', flight_arrival_time: '2026-01-05T14:00:00Z', arrival_city: 'Lagos' }

test('a failed flight read is an error the first time, and keeps the list after that', { skip }, async t => {
  let broken = true
  const page = await screen(t, {
    user: { id: 'leader' },
    answer: query => broken ? { data: null, error: { code: '57014', message: 'canceling statement' } } : { data: query.table === 'papas' ? [papa] : [], error: null },
  })
  await page.show('components/aviation/PapaFlightMonitor.tsx')
  assert.match(page.text(), /We couldn't load Papa flights/)
  assert.doesNotMatch(page.text(), /No Papa flights recorded|canceling statement/)
  broken = false
  await page.click(page.button('Try again'))
  assert.match(page.text(), /BA75/)
  broken = true
  await page.click(page.button('Refresh records'))
  assert.match(page.text(), /BA75/)
  assert.match(page.text(), /Could not refresh\. Showing the flights as read at \d\d:\d\d/)
})
