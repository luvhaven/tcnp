const test = require('node:test')
const assert = require('node:assert/strict')
const { screen, skip } = require('./command-dom.cjs')

// The real Leaflet map, in a page 800 pixels wide unless a test says otherwise.
const officer = (user_id, full_name, more = {}) => ({ user_id, full_name, oscar: 'Delta', role: 'delta_oscar', latitude: 6.5, longitude: 3.4, speed: null, battery_level: 80, ...more })
const props = (more = {}) => ({
  center: [6.5, 3.4], locations: [officer('do-1', 'Bola Ade'), officer('do-2', 'Tola Eze', { latitude: 6.6 })],
  // A new function on every render, as the page passes it.
  getUserStatus: () => ({ label: 'Active', color: '#16a34a', fresh: true, lastSeen: '10:00' }),
  getRoleDisplay: () => ({ label: 'DO', color: '#000' }), ...more,
})
const FILE = 'components/tracking/LiveTrackingLeaflet.tsx'

async function map(t, more, width = 800) {
  const page = await screen(t, {
    user: { id: 'leader' }, answer: () => ({ data: null, error: null }), width,
    mocks: {
      '@/hooks/useLocationSharing': { useLocationSharing: () => ({ enabled: true }) },
      '@/lib/location-sharing': { createLocationSharingGuard: () => () => true },
    },
  })
  for (const [name, value] of [['clientWidth', width], ['clientHeight', 600]]) Object.defineProperty(page.window.HTMLElement.prototype, name, { configurable: true, get: () => value })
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
  assert.match(pin('Bola Ade').innerHTML, /#C2161C/)
  assert.doesNotMatch(pin('Tola Eze').innerHTML, /#C2161C/)
})

test('asking for an officer opens the pin', { skip }, async t => {
  const { page } = await map(t)
  await page.show(FILE, props({ focus: { userId: 'do-2' } }))
  assert.match(page.window.document.querySelector('.leaflet-popup').textContent, /Tola Eze/)
})

test('an officer\'s card fits between the zoom control and the map buttons, at every text size', { skip }, async t => {
  for (const [width, root] of [[360, 16], [360, 20.8], [320, 20.8], [1280, 20.8]]) await t.test(`${width}px, ${root}px letters`, async t => {
    const { page } = await map(t, {}, width)
    page.window.document.documentElement.style.fontSize = `${root}px`
    await page.show(FILE, props({ locations: [officer('do-3', 'Ife Bright')], focus: { userId: 'do-3' } }))
    // Without layout Leaflet gives the words their least width. Its own edges are 44px, a map button and its margin 3.5rem.
    const words = parseFloat(page.window.document.querySelector('.leaflet-popup-content').style.width)
    assert.ok(words >= 120 && words + 44 <= width - 2 * 3.5 * root, `${words}px`)
  })
})

test('Fullscreen is not offered where the browser has none, and a failed locate says why', { skip }, async t => {
  const { page } = await map(t)
  assert.equal(page.has('Enter fullscreen'), false)
  Object.defineProperty(page.window.navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (_, fail) => fail({ code: 1, PERMISSION_DENIED: 1 }) } })
  await page.click(page.button('Center on my location'))
  assert.match(page.toasts.at(-1)[1], /Location is blocked/)
})
