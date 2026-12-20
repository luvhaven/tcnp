const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

test('the help page lists every call sign a Duty Officer can send, the two position ones included', () => {
  const guide = fs.readFileSync('app/(dashboard)/guide/page.tsx', 'utf8')
  const line = guide.split('\n').find(text => text.includes('Call signs indicate the live phase of a journey'))
  assert.ok(line)
  const listed = Array.from(line.matchAll(/• \*\*([^*]+)\*\*/g), match => match[1])
  assert.deepEqual(listed, ['Vanguard', 'First Course', 'Cocktail', 'Blue Cocktail', 'Red Cocktail', 'Re-order', 'Chapman', 'Arrived', 'Dessert', 'Broken Arrow'])
  assert.match(line, /\*\*Vanguard\*\* — Duty Officer is at Eagle Square, waiting for the Principal’s flight to land/)
  assert.match(line, /\*\*Arrived\*\* — Reached the destination of this trip/)
  assert.match(line, /They do not move the journey to a new phase/)
  // The names match the ones the app sends.
  const signs = fs.readFileSync('lib/constants/call-signs.ts', 'utf8')
  assert.match(signs, /vanguard: 'Vanguard'/)
  assert.match(signs, /arrived: 'Arrived'/)
})
