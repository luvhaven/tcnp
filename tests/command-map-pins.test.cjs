const test = require('node:test')
const assert = require('node:assert/strict')
const { screen, skip } = require('./command-dom.cjs')

// The real Leaflet map, in a page 800 pixels wide.
const officer = (user_id, full_name, more = {}) => ({ user_id, full_name, oscar: 'Delta', role: 'delta_oscar', latitude: 6.5, longitude: 3.4, speed: null, battery_level: 80, ...more })
const props = (more = {}) => ({
  center: [6.5, 3.4], locations: [officer('do-1', 'Bola Ade'), officer('do-2', 'Tola Eze', { latitude: 6.6 })],
  // A new function on every render, as the page passes it.
  getUserStatus: () => ({ label: 'Active', color: '#16a34a', fresh: true, lastSeen: '10:00' }),
  getRoleDisplay: () => ({ label: 'DO', color: '#000' }), ...more,
})
const FILE = 'components/tracking/LiveTrackingLeaflet.tsx'

async function map(t, more) {
  const page = await screen(t, {
    user: { id: 'leader' }, answer: () => ({ data: null, error: null }), width: 800,
    mocks: {
      '@/hooks/useLocationSharing': { useLocationSharing: () => ({ enabled: true }) },
      '@/lib/location-sharing': { createLocationSharingGuard: () => () => true },
    },
  })
  for (const [name, value] of [['clientWidth', 800], ['clientHeight', 600]]) Object.defineProperty(page.window.HTMLElement.prototype, name, { configurable: true, get: () => value })
  globalThis.localStorage = page.window.localStorage
  t.after(() => { delete globalThis.localStorage })
  await page.show(FILE, props(more))
  const pin = name => page.window.document.querySelector(`.leaflet-marker-icon[title="${name}"]`)
  return { page, pin }
}

test('pins carry the officer\'s name, and a redraw leaves them in place', { skip }, async t => {
  const { page, pin } = await map(t)
  assert.ok(pin('Bola Ade') && pin('Tola Eze'))
  const drawn = pin('Bola Ade').firstElementChild
  await page.show(FILE, props())
  assert.equal(pin('Bola Ade').firstElementChild === drawn, true, 'the same icon, not a new one')
  await page.show(FILE, props({ emergencyUserIds: new Set(['do-1']) }))
  assert.match(pin('Bola Ade').innerHTML, /#dc2626/)
  assert.doesNotMatch(pin('Tola Eze').innerHTML, /#dc2626/)
})

test('asking for an officer opens the pin', { skip }, async t => {
  const { page } = await map(t)
  await page.show(FILE, props({ focus: { userId: 'do-2' } }))
  assert.match(page.window.document.querySelector('.leaflet-popup').textContent, /Tola Eze/)
})

test('Fullscreen is not offered where the browser has none, and a failed locate says why', { skip }, async t => {
  const { page } = await map(t)
  assert.equal(page.has('Enter fullscreen'), false)
  Object.defineProperty(page.window.navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (_, fail) => fail({ code: 1, PERMISSION_DENIED: 1 }) } })
  await page.click(page.button('Center on my location'))
  assert.match(page.toasts.at(-1)[1], /Location is blocked/)
})
