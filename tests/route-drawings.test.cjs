const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
let JSDOM
try { ({ JSDOM } = require(process.env.FORM_DOM_RUNTIME || path.resolve('.next/form-ui-qa/node_modules/jsdom'))) } catch {}

const h = React.createElement
// `width` stands in for the measured element, so every drawing can be read at the width it is for.
function loader({ width, text } = {}) {
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const mod = { exports: {} }
    cache.set(file, mod.exports)
    if (width && file === 'lib/route/use-size.ts') { mod.exports.useSize = initial => [{ current: null }, { width, height: initial.height, text }]; mod.exports.LARGE_TEXT = 1.05; return mod.exports }
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename: file })(name => {
      if (!name.startsWith('@/')) return require(name)
      const next = name.slice(2)
      return load(fs.existsSync(`${next}.tsx`) ? `${next}.tsx` : `${next}.ts`)
    }, mod, mod.exports)
    return mod.exports
  }
  return load
}
const load = loader()
const { routeSign, standingSign } = load('lib/route/signs.ts')
const geometry = load('lib/route/geometry.ts')
const { roadFor, roadWords, placeFrom } = load('lib/route/road.ts')
const { circuitLayout, circuitSlot } = load('lib/route/circuit.ts')
const { CALL_SIGNS } = load('lib/constants/call-signs.ts')

const types = fs.readFileSync('types/supabase.ts', 'utf8')
const enumValues = name => {
  const list = types.match(new RegExp(`\\n      ${name}: \\[([^\\]]+)\\]`))
  assert.ok(list, `${name} is in types/supabase.ts`)
  return [...list[1].matchAll(/"([^"]+)"/g)].map(match => match[1])
}
const at = time => { const [hour, minute] = time.split(':').map(Number); return Date.UTC(2026, 11, 27, hour - 1, minute) }
const count = (text, part) => text.split(part).length - 1

test('every status and call sign the database allows has its own word, and none is invented', () => {
  const known = [...enumValues('journey_status'), ...enumValues('call_sign'), 'Vanguard', 'Arrived', ...CALL_SIGNS.map(sign => sign.key)]
  for (const value of known) {
    const sign = routeSign(value)
    assert.notEqual(sign.meaning, 'Not a call sign this app knows', value)
    assert.ok(sign.word && sign.meaning, value)
  }
  for (const { key, label } of CALL_SIGNS) assert.equal(routeSign(key).word, label)
  assert.equal(routeSign('First Course').key, 'first_course')
  assert.equal(routeSign('distress').glyph, 'broken_arrow')
  // These do not say where he is.
  for (const vague of ['arriving', 'active', 'eta', 'etd']) assert.equal(routeSign(vague).glyph, null)
  assert.deepEqual({ ...routeSign('green_cocktail') }, { key: 'green_cocktail', glyph: null, word: 'Green cocktail', meaning: 'Not a call sign this app knows', tone: 'plain' })
  assert.equal(routeSign('toString').glyph, null)
  assert.equal(routeSign(null).word, 'No status')
  assert.equal(routeSign('red_cocktail').tone, 'warning')
  assert.equal(routeSign('broken_arrow').tone, 'emergency')
})

test('a report stands beside the status but never hides an emergency or the end', () => {
  assert.equal(standingSign('cocktail', 'red_cocktail').word, 'Red Cocktail')
  assert.equal(standingSign('broken_arrow', 'blue_cocktail').glyph, 'broken_arrow')
  assert.equal(standingSign('completed', 'arrived').glyph, 'completed')
  assert.equal(standingSign('cocktail', 'eta').glyph, 'cocktail')
  assert.equal(standingSign('planned', 'Vanguard').word, 'Vanguard')
  // The last event may be older than the status: only the five reports count, so an emergency that is over stays over.
  for (const old of ['Broken Arrow', 'distress', 'First Course', 'completed', 'at_nest', 'nonsense']) assert.equal(standingSign('cocktail', old).glyph, 'cocktail', old)
})

test('dashes are whole and fill the road in both directions', () => {
  for (const length of [12, 31, 77.5, 140, 328]) {
    const { count: dashes, on, off } = geometry.fitDashes(length, 9, 6)
    assert.ok(Math.abs(dashes * on + (dashes - 1) * off - length) < 1e-9)
  }
  assert.equal(geometry.fitDashes(5, 9, 6), null)
  assert.equal(geometry.fitDashes(NaN, 9, 6), null)
  assert.match(geometry.dashPath(10, 100, 5, 9, 6), /^M10 5h\d/)
  assert.match(geometry.dashPath(100, 10, 5, 9, 6), /^M100 5h-/)
})

test('the road follows the journey: lodging at the Nest, home, the return escort, another city', () => {
  const stops = journey => { const { from, to, before } = roadFor(journey); return [before.map(place => place.stop), from?.stop ?? null, to?.stop ?? null] }
  const viaNest = { origin: 'Eagle Square', destination: 'Harbour Hall', assigned_theatre_id: 't' }
  assert.deepEqual(stops({ ...viaNest, status: 'cocktail' }), [[], 'eagle_square', 'nest'])
  assert.deepEqual(stops({ ...viaNest, status: 'first_course' }), [['eagle_square'], 'nest', 'theatre'])
  assert.deepEqual(stops({ ...viaNest, status: 'dessert' }), [['nest'], 'theatre', 'nest'])
  assert.deepEqual(stops({ status: 'cocktail', origin: 'The Nest', destination: 'Harbour Hall', assigned_theatre_id: 't', do_return_destination: 'eagle_square' }), [['nest'], 'theatre', 'eagle_square'])
  assert.equal(roadFor({ status: 'cocktail', travel: { city: 'Abuja', arrivedAt: null } }).to.name, 'Abuja')
  // Once there he goes to a venue, then leaves it for a place nobody records.
  const away = status => roadWords(roadFor({ status, origin: 'The Nest', destination: 'Eagle Square', travel: { city: 'Abuja', arrivedAt: '2026-12-27T10:00:00Z' } }))
  assert.equal(away('cocktail'), 'To the venue in Abuja')
  assert.equal(away('dessert'), 'From the venue in Abuja')
  assert.equal(roadWords(roadFor({ status: 'dessert', origin: 'Theatre', destination: 'Sheraton Hotel' })), 'Theatre to Sheraton Hotel')
  assert.deepEqual(stops({ status: 'broken_arrow', statusBefore: 'dessert', origin: 'The Nest', destination: 'Harbour Hall', assigned_theatre_id: 't' }), [['nest'], 'theatre', 'nest'])
  assert.equal(placeFrom('Self-driven'), null)
  assert.equal(roadWords(roadFor({ status: 'planned' })), 'No route recorded')
})

test('by route: home runs right to left, an unknown status has no marker, an unknown place no drawing', () => {
  const nest = { stop: 'nest', name: 'The Nest' }, theatre = { stop: 'theatre', name: 'Theatre' }
  const out = geometry.trackPlan({ from: nest, to: theatre, before: [] }, 'cocktail', 356)
  const home = geometry.trackPlan({ from: theatre, to: nest, before: [] }, 'dessert', 356)
  assert.equal(out.dir, 1); assert.equal(home.dir, -1)
  assert.deepEqual([...out.faint], [8])
  assert.ok(home.marker.x > (176 + 336) / 2, 'only just left the Theatre')
  const vague = geometry.trackPlan({ from: nest, to: theatre, before: [] }, null, 356)
  assert.deepEqual([vague.marker, vague.covered, vague.ahead], [null, null, ''])
  assert.equal(geometry.trackPlan({ from: nest, to: { stop: null, name: 'Abuja' }, before: [] }, 'cocktail', 356), null)
  const selfDriven = geometry.trackPlan({ from: null, to: theatre, before: [] }, 'chapman', 356)
  assert.equal(selfDriven.stops.length, 1, 'no dot for a start nobody recorded')
})

test('by time: with no planned time the line stops at the marker, and one Now serves every row', () => {
  const now = at('18:42'), row = { glyph: 'cocktail', leftAt: at('18:12'), reportedAt: at('18:38'), plannedAt: at('18:58') }
  const scale = geometry.timeScale([row, { glyph: 'planned', plannedAt: at('23:59') }], now, 356)
  assert.equal(scale.to, now + 180 * 60_000)
  const near = geometry.timeScale([row], now, 356)
  assert.ok(geometry.timePlan(row, near).ahead)
  const open = geometry.timePlan({ ...row, plannedAt: null }, near)
  assert.equal(open.ahead, ''); assert.equal(open.stops.length, 1); assert.ok(open.marker)
  const silent = geometry.timePlan({ ...row, reportedAt: null }, near)
  assert.equal(silent.marker, null); assert.equal(silent.covered, null)
  // A cancelled trip never looks like one that is still to run.
  const trip = { leftAt: at('18:50'), plannedAt: at('19:30') }
  assert.equal(geometry.timePlan({ ...trip, glyph: 'planned' }, near).slash, null)
  assert.ok(geometry.timePlan({ ...trip, glyph: 'cancelled' }, geometry.timeScale([trip], now, 356)).slash)
  // Nothing to draw it in, and no times at all.
  for (const width of [0, 1, 200]) assert.ok(Number.isFinite(geometry.timeScale([row], now, width).at(now)))
  assert.deepEqual([...geometry.timePlan({ glyph: 'cocktail', leftAt: NaN }, near).stops], [])
})

test('My Ops: the marker is fixed by the call sign, and the road enters the button only when he is moving', () => {
  const layout = (glyph, extra = {}) => geometry.routeLayout({ form: 'tall', width: 390, height: 146, glyph, past: 2, intoAction: true, hasPlannedTime: true, ...extra })
  assert.deepEqual({ ...layout('cocktail').marker }, { x: 232, y: 34, r: 14.5 })
  assert.match(layout('cocktail').ahead, /V146$/)
  assert.deepEqual({ ...layout('cocktail', { form: 'line', height: 68, width: 375, past: 1 }).marker }, { x: 196, y: 12, r: 12.5 })
  for (const glyph of ['chapman', 'arrived', 'broken_arrow', 'planned', 'completed', null]) assert.equal(layout(glyph).intoAction, false, String(glyph))
  for (const glyph of ['planned', 'vanguard', 'completed', 'cancelled', null]) assert.equal(layout(glyph).marker, null, String(glyph))
  assert.equal(layout(null).ahead + layout(null).covered, '')
  // Papa came in his own car: there is no stop behind him to draw.
  assert.deepEqual(layout('chapman', { past: 0 }).stops.map(stop => stop.mark), ['bar'])
  assert.deepEqual(layout('planned', { past: 0 }).stops.map(stop => stop.mark), ['ring'])
  for (const width of [320, 375, 390, 430]) for (const glyph of ['first_course', 'dessert', 'cocktail', 'red_cocktail', 'chapman']) {
    const { marker } = layout(glyph, { width, form: 'line', height: 68, past: 1 })
    assert.ok(marker.x > 66 && marker.x < width - 20, `${glyph} at ${width}`)
  }
})

const place = { eagle_square: { stop: 'eagle_square', name: 'Eagle Square' }, nest: { stop: 'nest', name: 'The Nest' }, theatre: { stop: 'theatre', name: 'Theatre' } }
const journey = (id, status, from, to, extra) => ({ id, papa: `Papa ${id}`, shortName: id, initials: id.slice(0, 2).toUpperCase(), status, road: { from: place[from], to: place[to] ?? null, before: [] }, href: `/journeys/${id}`, ...extra })
const eight = [
  journey('ferrowyn', 'broken_arrow', 'eagle_square', 'nest'), journey('stonebridge', 'cocktail', 'nest', 'theatre'), journey('brightwater', 'cocktail', 'eagle_square', 'nest', { report: 'red_cocktail' }),
  journey('songbird', 'dessert', 'theatre', 'nest'), journey('oakheart', 'first_course', 'nest', 'theatre'), journey('solvang', 'chapman', 'nest', 'theatre'),
  journey('larkfield', 'vanguard', 'eagle_square', 'nest'), journey('thornbury', 'planned', 'nest', 'theatre'),
]

test('the circuit: one marker for one position, a count for more, Broken Arrow never in a count', () => {
  const phone = circuitLayout([...eight, journey('second', 'broken_arrow', 'eagle_square', 'nest')], 390)
  assert.equal(phone.markers.filter(marker => marker.kind === 'incident').length, 2)
  for (const marker of phone.markers) if (marker.kind === 'incident') assert.equal(marker.journeys.length, 1)
  assert.deepEqual(phone.markers.filter(marker => marker.journeys.length > 1).map(marker => marker.journeys.map(own => own.id)), [['stonebridge', 'oakheart']])
  assert.equal(phone.markers.find(marker => marker.home).journeys[0].id, 'songbird')

  const crowd = ['eagle_square', 'nest', 'theatre'].flatMap((from, index) => [journey(`p${index}`, 'planned', from, 'theatre'), journey(`q${index}`, 'cocktail', from, index === 2 ? 'nest' : 'theatre'), journey(`r${index}`, 'cocktail', from, 'eagle_square')])
  assert.ok(circuitLayout(crowd, 390).markers.length <= 6)
  assert.ok(circuitLayout([...crowd, ...eight.slice(1)], 780).markers.length <= 8)

  const wide = circuitLayout(eight, 780).markers
  assert.ok(wide.find(marker => marker.journeys[0].id === 'oakheart').x < wide.find(marker => marker.journeys[0].id === 'stonebridge').x, 'First Course has only just left')
  // Nobody is dropped in silence.
  const odd = circuitLayout([journey('city', 'cocktail', 'eagle_square', 'none'), journey('vague', 'arriving', 'nest', 'theatre'), journey('done', 'completed', 'nest', 'theatre')], 390)
  assert.deepEqual(odd.missing.map(own => own.id), ['city', 'vague'])
  // An emergency with no place on the picture is not one of a grey number.
  const lost = circuitLayout([journey('city', 'cocktail', 'eagle_square', 'none'), journey('hurt', 'broken_arrow', 'eagle_square', 'none')], 390)
  assert.deepEqual([lost.missing.map(own => own.id), lost.missingIncidents.map(own => own.id)], [['city'], ['hurt']])
  // The marker is the same one before and after he moves on, so it keeps the keyboard's place.
  assert.equal(circuitLayout([journey('one', 'cocktail', 'nest', 'theatre')], 390).markers[0].key, circuitLayout([journey('one', 'chapman', 'nest', 'theatre')], 390).markers[0].key)
  assert.equal(circuitSlot(journey('home', 'cocktail', 'theatre', 'eagle_square')), 'home:1')
})

test('the circuit is links with one label, 44 by 44, and says where in words', () => {
  const own = loader({ width: 390 })
  const { Circuit } = own('components/route/Circuit.tsx')
  const page = renderToStaticMarkup(h(Circuit, { journeys: eight, groupHref: '/journeys' }))
  assert.match(page, /role="group" aria-label="Where every Papa was last reported"/)
  assert.equal(count(page, '<a '), 7)
  assert.equal(count(page, 'h-[44px] w-[44px]'), 7)
  assert.match(page, /aria-label="Emergency\. Papa ferrowyn, Broken Arrow, last reported going from Eagle Square towards the Nest"/)
  assert.match(page, /aria-label="Papa thornbury, Planned, to start at the Nest"/)
  assert.match(page, /aria-label="2 journeys going from the Nest towards the Theatre: /)
  // The picture keeps its size at every text size. So do its words, but only inline: a px size in a class follows the setting.
  assert.match(page, /style="font-size:14px;line-height:20px/)
  assert.doesNotMatch(page, /text-\[\d+px\]/)
  assert.doesNotMatch(renderToStaticMarkup(h(loader({ width: 780 })('components/route/Circuit.tsx').Circuit, { journeys: eight })), /text-\[\d+px\]/, 'nor in the names a wide picture adds')
  assert.match(renderToStaticMarkup(h(Circuit, { journeys: [journey('city', 'cocktail', 'eagle_square', 'none')] })), /city is not on this road/)
  const lost = renderToStaticMarkup(h(Circuit, { journeys: [journey('hurt', 'broken_arrow', 'eagle_square', 'none'), journey('hurt2', 'broken_arrow', 'eagle_square', 'none')] }))
  assert.equal(count(lost, 'aria-label="Emergency. Papa hurt'), 2)
  assert.match(lost, /text-destructive-text[^>]*href="\/journeys\/hurt"/)
  // No initials recorded: a letter, never an empty disc.
  assert.match(renderToStaticMarkup(h(Circuit, { journeys: [{ ...journey('grace', 'chapman', 'nest', 'theatre'), initials: '' }] })), />g<\/span>/)
})

test('the monitor: words with every drawing, home and unknown in words, no duty officer said aloud', () => {
  const own = loader({ width: 1164 })
  const { JourneyTable, journeyColumns } = own('components/route/JourneyRow.tsx')
  const rows = eight.map(({ id, papa, status, report, road }) => ({ id, papa, officer: id === 'thornbury' ? null : 'Officer', cheetah: 'Cheetah 1', status, report, road, leftAt: at('18:12'), reportedAt: at('18:38'), plannedAt: id === 'solvang' ? null : at('18:55'), lastReport: '4 min ago', late: id === 'songbird' }))
  for (const by of ['route', 'time']) {
    const page = renderToStaticMarkup(h(JourneyTable, { journeys: rows, by, now: at('18:42'), label: 'Live journeys' }))
    assert.equal(count(page, 'role="row"'), 9)
    for (const word of ['Broken Arrow', 'Red Cocktail', 'No duty officer', 'No time planned', 'Late: ']) assert.ok(page.includes(word), `${by}: ${word}`)
    assert.ok(!/<text/.test(page))
    assert.equal(count(page, 'Now 18:42'), by === 'time' ? 2 : 0)
  }
  assert.match(renderToStaticMarkup(h(JourneyTable, { journeys: rows, by: 'route', now: at('18:42'), label: 'x' })), /Theatre to The Nest/)
  const phone = loader({ width: 366 })('components/route/JourneyRow.tsx').JourneyTable
  assert.equal(count(renderToStaticMarkup(h(phone, { journeys: rows, by: 'route', now: at('18:42'), label: 'x' })), 'role="listitem"'), 8)
  // A name is never cut to dots, the chosen row is said, and enlarged text gets the list even on a wide screen.
  const long = [{ ...rows[1], papa: 'Archbishop Ọlọ́runtóbi Oluwafẹ́mi Adébáyọ̀-Featherstonehaugh', cheetah: null, selected: true }]
  const wide = renderToStaticMarkup(h(JourneyTable, { journeys: long, by: 'route', now: at('18:42'), label: 'x' }))
  assert.match(wide, /role="row" aria-current="true"/); assert.ok(!/aria-selected|truncate/.test(wide)); assert.match(wide, /No Cheetah/)
  assert.match(renderToStaticMarkup(h(loader({ width: 1164, text: 1.25 })('components/route/JourneyRow.tsx').JourneyTable, { journeys: long, by: 'time', now: at('18:42'), label: 'x' })), /role="listitem"/)
  // Three gaps of 48px in all stand before the drawing. They grow with the words, and the Now line moves with them.
  assert.equal(journeyColumns(1500, 1.25).lineLeft - journeyColumns(1500).lineLeft, 12)
  const large = renderToStaticMarkup(h(loader({ width: 1500, text: 1.25 })('components/route/JourneyRow.tsx').JourneyTable, { journeys: rows, by: 'time', now: at('18:42'), label: 'x' }))
  const ticks = [...large.matchAll(/style="left:([\d.]+)px">(\d\d:\d\d)</g)].map(([, x, time]) => [Number(x), at(time)])
  const [[x1, t1]] = ticks, [x2, t2] = ticks[ticks.length - 1]
  const drawn = Number(/bg-marker" style="left:([\d.]+)px/.exec(large)[1])
  assert.ok(Math.abs(drawn - (journeyColumns(1500, 1.25).lineLeft + x1 + (at('18:42') - t1) / (t2 - t1) * (x2 - x1))) < 0.5, 'the Now line stands on the scale')
  for (const by of ['route', 'time']) assert.ok(!/(?:width|viewBox)="[^"]*-/.test(renderToStaticMarkup(h(loader({ width: 1 })('components/route/JourneyRow.tsx').JourneyTable, { journeys: rows, by, now: at('18:42'), label: 'x' }))), 'no negative sizes before it is laid out')
})

test('every status draws in every form, with nothing known but the status', () => {
  const statuses = [...enumValues('journey_status'), ...enumValues('call_sign'), 'vanguard', 'arrived', 'nonsense', '', null, undefined]
  const wide = loader({ width: 1164 }), phone = loader({ width: 320, text: 1.5 }), line = load('components/route/RouteLine.tsx').RouteLine
  for (const status of statuses) {
    const bare = [{ id: 'x', papa: 'Papa', officer: null, status, road: roadFor({ status }), report: null }, { id: 'y', papa: 'Papa', officer: null, status, road: null, leftAt: NaN }]
    const pages = [wide, phone].flatMap(own => ['route', 'time'].map(by => h(own('components/route/JourneyRow.tsx').JourneyTable, { journeys: bare, by, now: at('18:42'), label: 'x' })))
      .concat([wide, phone].map(own => h(own('components/route/Circuit.tsx').Circuit, { journeys: bare.map(row => ({ ...row, shortName: 'Papa', initials: '' })) })))
      .concat(['tall', 'line'].flatMap(form => [[], [{ name: 'The Nest' }]].map(stops => h(line, { form, sign: status, stops, destination: { name: '' }, intoAction: true }))))
    for (const page of pages) assert.ok(!/NaN|undefined|Infinity|\[object/.test(renderToStaticMarkup(page)), String(status))
  }
})

test('the route says what is known: last reported, planned, or that no time is planned', () => {
  const { RouteLine } = load('components/route/RouteLine.tsx')
  const say = props => renderToStaticMarkup(h(RouteLine, { form: 'line', sign: 'cocktail', stops: [{ name: 'The Nest', time: '18:32' }], destination: { name: 'Harbour Hall', planned: '18:55' }, reportedAt: '18:34', intoAction: true, ...props })).replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  assert.equal(say(), 'The Nest Left 18:32 18:34 Last reported 18:55 Planned , Harbour Hall')
  assert.equal(say({ destination: { name: 'Harbour Hall' } }), 'The Nest Left 18:32 18:34 Last reported Harbour Hall No time planned')
  assert.match(say({ reportedAt: null }), /Report time not known/)
  // A long name with no time gets a row of its own and keeps every word.
  const long = renderToStaticMarkup(h(RouteLine, { form: 'line', sign: 'cocktail', stops: [{ name: 'The Nest' }], destination: { name: 'Harbour Light International Conference Centre' }, reportedAt: '18:34', intoAction: true }))
  assert.match(long, /mt-1 pl-5 text-right.*<b>Harbour Light International Conference Centre<\/b> <span[^>]*>No time planned/)
  assert.match(say({ form: 'tall' }), /Last reported 18:34 18:55 Planned, Harbour Hall/)
  assert.match(say({ sign: 'planned' }), /Leaves 18:32/)
  assert.match(say({ sign: 'arrived' }), /Harbour Hall Last reported 18:34/)
  assert.match(say({ sign: 'cancelled' }), /The Nest Harbour Hall Cancelled 18:34/)
  assert.match(say({ sign: 'arriving' }), /Arriving\. On the way in/)
  // Enlarged text: a list under the line in either form, so no words lie over each other.
  const Large = loader({ width: 375, text: 1.5 })('components/route/RouteLine.tsx').RouteLine
  const large = renderToStaticMarkup(h(Large, { form: 'tall', sign: 'cocktail', stops: [{ name: 'The Nest', time: '18:32' }], destination: { name: 'Harbour Hall', planned: '18:55' }, reportedAt: '18:34' }))
  assert.equal(count(large, '<p '), 3); assert.ok(!/<p class="absolute/.test(large))
  assert.match(large.replace(/<[^>]+>/g, ''), /The Nest Left 18:32Last reported 18:34Harbour Hall Planned 18:55/)
})

test('a failed road is announced, an empty one is not, and no drawing is read out', () => {
  const { RoadMessage } = load('components/route/EmptyRoad.tsx'), { SnappedLine } = load('components/route/SnappedLine.tsx'), { CallSignLabel } = load('components/route/CallSignGlyph.tsx')
  assert.match(renderToStaticMarkup(h(RoadMessage, { state: 'failed', title: 'Journeys did not load' })), /role="alert"/)
  assert.ok(!/role=/.test(renderToStaticMarkup(h(RoadMessage, { title: 'No journeys today' }))))
  for (const node of [h(SnappedLine, { className: 'mt-2' }), h(RoadMessage, { title: 'x' }), h(CallSignLabel, { sign: 'chapman' })]) assert.match(renderToStaticMarkup(node), /aria-hidden="true"/)
  assert.match(renderToStaticMarkup(h(CallSignLabel, { sign: 'chapman', meaning: true })), /Chapman.*At the Theatre gate/)
})

test('nothing breaks an iPhone on iOS 15, loops, or uses a raw colour', () => {
  for (const file of [...fs.readdirSync('lib/route').map(name => `lib/route/${name}`), ...['CallSignGlyph', 'RouteLine', 'JourneyRow', 'Circuit', 'SnappedLine', 'EmptyRoad'].map(name => `components/route/${name}.tsx`)]) {
    const source = fs.readFileSync(file, 'utf8')
    assert.ok(!/oklch|color-mix|backdrop|:has\(|dvh|animate-|setInterval|requestAnimationFrame|\.at\(-|structuredClone|supabase/.test(source), file)
    assert.ok(!/#[0-9a-f]{6}\b|(?:bg|text|border|stroke|fill)-(?:slate|gray|red|green|blue|amber|orange|white|black)\b/i.test(source), file)
    assert.ok(!/text-xs|text-\[(?:\d|1[0-3])px\]/.test(source), file)
  }
})

test('the marker is still on load and slides once when the call sign changes; a press opens the journey', { skip: !JSDOM && 'Install the isolated form DOM runtime; CI installs it automatically.' }, async t => {
  const { window } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://tcnp.example', pretendToBeVisual: true })
  const previous = new Map()
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 375 })
  Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 68 })
  t.after(() => { for (const [name, old] of previous) { if (old) Object.defineProperty(globalThis, name, old); else delete globalThis[name] } window.close() })

  const { act } = React, { createRoot } = require('react-dom/client')
  const own = loader(), { RouteLine } = own('components/route/RouteLine.tsx'), { Circuit } = own('components/route/Circuit.tsx')
  const element = window.document.getElementById('root'), root = createRoot(element)
  const show = async node => act(async () => root.render(node))
  const route = sign => h(RouteLine, { form: 'line', sign, stops: [{ name: 'The Nest' }], destination: { name: 'Harbour Hall' }, reportedAt: '18:34' })

  await show(route('first_course'))
  assert.equal(element.querySelector('svg').getAttribute('width'), '375', 'drawn at the measured width')
  assert.ok(!element.innerHTML.includes('transition-transform'))
  await show(route('cocktail'))
  assert.match(element.innerHTML, /transition-transform duration-slow ease-out motion-reduce:transition-none/)

  // Sixty rows are drawn once: a second passing draws nothing again, and a new minute only the lines by time.
  const { JourneyTable } = own('components/route/JourneyRow.tsx')
  let drawn = 0
  const sixty = Array.from({ length: 60 }, (_, index) => ({ id: String(index), officer: 'Officer', status: 'cocktail', road: null, get papa() { drawn += 1; return `Papa ${index}` } }))
  const table = time => h(JourneyTable, { journeys: sixty, by: 'route', now: at('18:42') + time, label: 'Live journeys' })
  await show(table(0)); const first = drawn
  await show(table(1000)); await show(table(60_000))
  assert.ok(first >= 60); assert.equal(drawn, first)

  const opened = []
  const plain = eight.map(own => ({ ...own, href: undefined }))
  await show(h(Circuit, { journeys: plain, onOpen: own => opened.push(own.id), onOpenGroup: group => opened.push(group.length) }))
  const buttons = [...element.querySelectorAll('button')]
  assert.equal(buttons.length, 7)
  await act(async () => { buttons.find(button => /ferrowyn/.test(button.ariaLabel ?? button.getAttribute('aria-label'))).click(); buttons.find(button => /^2 journeys/.test(button.getAttribute('aria-label'))).click() })
  assert.deepEqual(opened, ['ferrowyn', 2])
  await act(async () => root.unmount())
})
