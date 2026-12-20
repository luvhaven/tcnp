const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const card = fs.readFileSync('components/operations/CurrentMissionCard.tsx', 'utf8').replace(/\r\n/g, '\n')

test('the DO screen lists every call sign by its SOP name, without a drawer', () => {
  // Vanguard and Arrived have their own buttons, offered only where they apply.
  assert.match(card, /const signs = SITREP_CODES\.filter\(code => code\.kind !== 'emergency' && code\.kind !== 'position'\)/)
  assert.match(card, /<h3 className="[^"]*">Call signs<\/h3>/)
  assert.doesNotMatch(card, /Other call signs and corrections/)
  // Broken Arrow stays the press-and-hold bar, never a one-tap row.
  assert.match(card, /<DistressButton/)
  const sitrep = fs.readFileSync('lib/constants/call-signs.ts', 'utf8')
  for (const name of ['First Course', 'Cocktail', 'Blue Cocktail', 'Red Cocktail', 'Re-order', 'Chapman', 'Dessert']) {
    assert.match(sitrep, new RegExp(`code: '${name}'`), name)
  }
})

test('the Current marker follows the last call sign sent, traffic reports included', () => {
  // A traffic report is remembered against the status it was sent under...
  assert.match(card, /setTrafficReport\(lastReport && EVENT_CALL_SIGNS\.includes\(lastReport\.callSign\) && !isPositionCallSign\(lastReport\.callSign\) \? \{ key: lastReport\.callSign, status \} : null\)/)
  // ...and gives way when the status moves or another call sign is sent.
  assert.match(card, /const currentSign = trafficReport && trafficReport\.status === status \? trafficReport\.key : status/)
  assert.match(card, /const isActive = currentSign === sign\.key/)
  assert.match(card, /disabled=\{sending \|\| isActive \|\| sign\.blocked\}/)
  // The journey status itself is still what Command sees.
  assert.match(card, /<CallSignChip callSign=\{status\}/)
  assert.match(card, /\{trafficCurrent && <CallSignChip callSign=\{currentSign\}/)
})
