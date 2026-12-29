const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const WORLD = 'components/landing/world'
const cache = new Map()
/** Load one of the world's modules, and whatever it imports beside it. */
function load(name) {
  if (cache.has(name)) return cache.get(name)
  const mod = { exports: {} }
  cache.set(name, mod.exports)
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(WORLD, `${name}.ts`), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: mod, exports: mod.exports, require: from => load(from.replace('./', '')), Math, Float32Array, process,
  })
  return mod.exports
}
const pageFiles = ['components/landing/LandingPage.tsx', 'components/landing/WorldStage.tsx', 'components/landing/HoldToCall.tsx']
const page = fs.readFileSync(pageFiles[0], 'utf8')
/** What a visitor can read: the source without its comments. */
const readable = pageFiles.map(file => fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')).join('\n')

test('the public page never shows a call sign or a unit codename', () => {
  const labels = [...fs.readFileSync('lib/constants/call-signs.ts', 'utf8').matchAll(/label: '([^']+)'/g)].map(match => match[1])
  assert.ok(labels.length > 8, 'the call sign list was found')
  // "Arrived", "ETA" and "ETD" are ordinary words that anyone may read.
  const secret = labels.filter(label => !/^(Arrived|ETA|ETD)\b/i.test(label))
  for (const word of [...secret, 'Papa', 'Nest', 'Den', 'Alpha', 'Tango', 'Victor', 'November', 'Echo', 'Oscar', 'Cheetah', 'Eagle Square']) {
    assert.doesNotMatch(readable, new RegExp(`\\b${word.replace(/[-.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), word)
  }
})

test('every unit in the picker has its own camera shot', () => {
  const { UNIT_SHOTS } = load('director')
  assert.equal(page.match(/^ {2}\{ name: '/gm).length, UNIT_SHOTS.length)
})

test('the camera, the car and the clock are always somewhere, on every screen shape', () => {
  const { sceneAt, closingScene } = load('director')
  const check = (scene, where) => {
    for (const [key, value] of [...Object.entries(scene.shot), ...Object.entries(scene).filter(([name]) => name !== 'shot')]) assert.ok(Number.isFinite(value), `${key} ${where}`)
    assert.ok(scene.shot.d > 0 && scene.shot.el > 0, `the camera is above ground ${where}`)
  }
  for (const [wide, aspect] of [[true, 2.3], [true, 1.8], [true, 1.2], [false, 0.46]]) {
    let before = null
    for (let t = 0; t <= 6.0001; t += 0.02) {
      const scene = sceneAt(t, wide, aspect)
      check(scene, `at ${t.toFixed(2)}`)
      if (before) assert.ok(scene.lead >= before.lead && scene.flight >= before.flight, 'scrolling on never drives backwards')
      before = scene
    }
    for (const k of [0, 0.5, 1]) check(closingScene(k, wide, aspect), `in the closing scene at ${k}`)
  }
})

test('browsers that cannot draw the city get a small still of every scene', () => {
  const scenes = page.match(/data-scene="\d"/g).length
  const stills = [...Array(scenes + 1).keys()].flatMap(index => [`wide-${index}`, `tall-${index}`]).concat('phone')
  for (const name of stills) {
    const size = fs.statSync(`public/noprecache/site/${name}.webp`).size
    assert.ok(size > 5_000 && size < 150_000, `${name} is ${size} bytes`)
  }
})

test('the headline is never missing: the page keeps its own words until the city shows them', () => {
  const stage = fs.readFileSync(pageFiles[1], 'utf8'), css = fs.readFileSync('app/landing.css', 'utf8')
  assert.match(page, /<h1>Make it look effortless\.<\/h1>/)
  // Only after a drawing with the letters in it, and not at all once the city is off
  assert.ok(stage.indexOf('root.dataset.title = standing') > stage.indexOf('world.draw('))
  assert.equal(stage.match(/dataset\.title = /g).length, 1)
  assert.equal(css.match(/data-title='standing'\]/g).length, 1)
  assert.match(css, /\[data-title='standing'\]\[data-world='on'\] \.landing-hero h1 \{\s*opacity: 0;\s*transition: opacity 0\.2s 0\.7s;/)
  assert.match(css, /\.landing-stage\[data-on='true'\] \{\s*opacity: 1;\s*transition: opacity 0\.7s;/)
})

test('larger text lifts the headline instead of running into it', () => {
  const css = fs.readFileSync('app/landing.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  // Pinned to a height on the screen, it sat on top of the words at 130% text on a small phone.
  for (const [, rule] of css.matchAll(/\.landing \.landing-hero h1 \{([^}]*)\}/g)) assert.doesNotMatch(rule, /position: absolute|\btop:/)
  assert.match(css, /\.landing-hero \.landing-frame::after \{[^}]*order: -1;[^}]*flex: 0 1 calc\(var\(--headline-top\)/)
  assert.match(css, /\.landing-hero \.landing-lead \{\s*flex: none;\s*margin-top: auto;/)
})

test('the jet and the cars pass their marks without stopping', () => {
  const { sceneAt } = load('director')
  const slowest = (what, from, to) => {
    let least = Infinity
    for (let t = from; t < to; t += 0.005) least = Math.min(least, (sceneAt(t + 0.005, true)[what] - sceneAt(t, true)[what]) / 0.005)
    return least
  }
  assert.ok(slowest('flight', 0.05, 0.8) > 60, 'the jet rolls on after it touches down')
  assert.ok(slowest('lead', 1.5, 2.85) > 20, 'the cars roll on over the bridge')
})

test('the camera has weight: it never jumps, never overshoots, and is the same on every screen', () => {
  const { follow } = load('director')
  const run = rate => {
    const path = [{ at: 0, speed: 0 }]
    for (let i = 0; i < rate * 1.5; i++) path.push(follow(path.at(-1), 1, 1 / rate, 11))
    return path
  }
  const slow = run(30), fast = run(120)
  assert.ok(Math.abs(slow[15].at - fast[60].at) < 1e-9, 'half a second in, both screens are at the same place')
  assert.ok(fast[1].at < 0.01, 'it starts gently')
  assert.ok(fast.every((p, i) => p.at <= 1 && (!i || p.at >= fast[i - 1].at)), 'it arrives without swinging past')
  assert.ok(1 - fast.at(-1).at < 0.001, 'it does arrive')
})
