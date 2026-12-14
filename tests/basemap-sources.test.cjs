const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function loadSources() {
  const source = fs.readFileSync('lib/maps/basemap-sources.ts', 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
  const loaded = { exports: {} }
  vm.runInNewContext(outputText, { module: loaded, exports: loaded.exports })
  return loaded.exports
}

const MAP_FILES = [
  'components/tracking/LiveTrackingLeaflet.tsx',
  'components/aviation/CommandFlightMap.tsx',
  'components/eagles/FlightSearch.tsx',
]

test('every map source is keyless OpenStreetMap, with no retina placeholder', () => {
  const { STREET_TILE_SOURCES, OSM_TILE_URL } = loadSources()
  assert.equal(STREET_TILE_SOURCES[0].url, OSM_TILE_URL)
  assert.ok(STREET_TILE_SOURCES.length >= 2, 'keep a backup source')
  for (const source of STREET_TILE_SOURCES) {
    assert.match(source.url, /^https:\/\/(\{s\}\.)?tile\.openstreetmap\.(org|fr)\//, source.url)
    // tile.openstreetmap.org answers 400 to @2x requests.
    assert.doesNotMatch(source.url, /\{r\}/, source.url)
    assert.match(source.attribution, /OpenStreetMap/)
  }
})

test('no map names a tile host of its own, and none uses a source that wants a key', () => {
  for (const file of [...MAP_FILES, 'lib/maps/basemap-sources.ts', 'next.config.js']) {
    const source = fs.readFileSync(file, 'utf8')
    const code = source.split('\n').filter(line => !line.trim().startsWith('//')).join('\n')
    assert.doesNotMatch(code, /cartocdn|stadiamaps|maptiler|mapbox|thunderforest/i, file)
  }
  for (const file of MAP_FILES) {
    const source = fs.readFileSync(file, 'utf8')
    assert.match(source, /@\/lib\/maps\/basemap-sources/, file)
    assert.doesNotMatch(source, /https:\/\/[^'"\s]*\{z\}/, `${file} has a tile URL of its own`)
  }
})

test('the site settings allow each map source and keep sending the Referer they need', () => {
  const { STREET_TILE_SOURCES } = loadSources()
  const config = fs.readFileSync('next.config.js', 'utf8')
  const connect = config.split('\n').find(line => line.includes('`connect-src'))
  for (const source of STREET_TILE_SOURCES) {
    const host = new URL(source.url.replace('{s}', 'a')).host
    const allowed = connect.includes(`https://${host}`) || connect.includes(`https://*.${host.split('.').slice(1).join('.')}`)
    assert.ok(allowed, `${host} is missing from connect-src`)
  }
  // OpenStreetMap refuses app traffic that sends no Referer.
  assert.match(config, /'Referrer-Policy', value: 'strict-origin-when-cross-origin'/)
})
