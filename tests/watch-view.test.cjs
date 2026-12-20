const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { module: mod, exports: mod.exports, require, URLSearchParams })
  return mod.exports
}
const watch = load('lib/watch-view.ts')
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

test('the watch screen opens side by side unless the address asks for one pane', () => {
  assert.equal(watch.parseWatchView(undefined), 'split')
  assert.equal(watch.parseWatchView('nonsense'), 'split')
  assert.equal(watch.parseWatchView('monitor'), 'monitor')
  assert.equal(watch.parseWatchView(['map', 'monitor']), 'map')
})

test('an officer without map clearance only ever gets the monitor', () => {
  for (const asked of [undefined, 'split', 'map', 'monitor']) assert.equal(watch.parseWatchView(asked, false), 'monitor')
})

test('closing one of two panes leaves the other full, and closing the last one leaves the screen', () => {
  assert.equal(watch.closeWatchPane('split', 'monitor'), 'map')
  assert.equal(watch.closeWatchPane('split', 'map'), 'monitor')
  assert.equal(watch.closeWatchPane('monitor', 'monitor'), null)
  assert.equal(watch.closeWatchPane('map', 'map'), null)
  assert.equal(watch.closeWatchPane('map', 'monitor'), 'map')
})

test('closing returns to where the officer came from, and never to a page they cannot open', () => {
  assert.equal(watch.parseWatchOrigin('command'), 'command')
  assert.equal(watch.parseWatchOrigin('dashboard'), 'dashboard')
  assert.equal(watch.parseWatchOrigin('https://example.com'), null)
  assert.equal(watch.watchExitHref('command', true), '/command')
  assert.equal(watch.watchExitHref(null, true), '/command')
  assert.equal(watch.watchExitHref('dashboard', true), '/dashboard')
  assert.equal(watch.watchExitHref('command', false), '/dashboard')
  assert.equal(watch.watchExitHref(null, false), '/dashboard')
})

test('the address carries the view and the origin, so a refresh reopens the same thing', () => {
  assert.equal(watch.watchHref(), '/command/watch')
  assert.equal(watch.watchHref('split', 'command'), '/command/watch?from=command')
  assert.equal(watch.watchHref('map', 'dashboard'), '/command/watch?view=map&from=dashboard')
  assert.equal(watch.watchHref('monitor'), '/command/watch?view=monitor')
})

test('the screen applies the same clearance as the two pages and is linked from Command, the dashboard and the monitor', () => {
  const client = read('app/(dashboard)/command/watch/WatchClient.tsx')
  assert.match(client, /canViewLiveTracking\(currentUser\.role, null, currentUser\.has_admin_access\)/)
  assert.match(client, /const view: WatchView = canViewMap \? chosen : 'monitor'/)
  assert.match(client, /<JourneyStatusTable \/>/)
  assert.match(client, /<LiveTrackingMap startListClosed=\{split\} \/>/)
  assert.match(client, /const panes: WatchPane\[\] = split \? \['monitor', 'map'\] : \[view\]/)
  // Command lists it only for officers the live map would admit.
  const destinations = read('lib/command-destinations.ts')
  assert.match(destinations, /href: '\/command\/watch\?from=command'/)
  assert.match(destinations, /\.\.\.\(canOpenLiveMap \? \[LIVE_MAP, MONITOR_AND_MAP\] : \[\]\)/)
  assert.match(read('app/(dashboard)/dashboard/page.tsx'), /router\.push\("\/command\/watch\?from=dashboard"\)/)
  assert.match(read('app/(dashboard)/operations-monitor/page.tsx'), /canOpenLiveMap \? \(\s*<Button asChild variant="outline">\s*<Link href="\/command\/watch">/)
  assert.match(read('components/tracking/LiveTrackingMap.tsx'), /useState\(\(\) => !startListClosed && \(/)
})
