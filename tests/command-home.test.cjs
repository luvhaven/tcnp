const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

function loadDestinations() {
  const { outputText } = ts.transpileModule(read('lib/command-destinations.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  const loaded = { exports: {} }
  vm.runInNewContext(outputText, { module: loaded, exports: loaded.exports })
  return loaded.exports
}

test('Command lists the live map and the split screen only for officers the map admits', () => {
  const { commandGroups } = loadDestinations()
  // Array.from: the lists come from another realm, which deepEqual treats as a different type.
  const hrefs = (allowed) => Array.from(commandGroups(allowed)).flatMap(group => Array.from(group.items, item => item.href))
  assert.deepEqual(hrefs(true), [
    '/tracking/live', '/command/watch?from=command', '/operations-monitor', '/alpha?tab=tracking',
    '/journeys', '/incidents', '/echo',
  ])
  assert.deepEqual(hrefs(false), ['/operations-monitor', '/alpha?tab=tracking', '/journeys', '/incidents', '/echo'])
  assert.deepEqual(Array.from(commandGroups(true), group => group.title), ['Watch live', 'Plan and manage'])
})

test('every destination has a short title and one plain sentence', () => {
  const { commandGroups } = loadDestinations()
  const items = commandGroups(true).flatMap(group => group.items)
  assert.equal(new Set(items.map(item => item.href)).size, items.length, 'no destination is listed twice')
  for (const item of items) {
    assert.ok(item.title.length <= 20, item.title)
    assert.match(item.detail, /^[A-Z].{15,70}\.$/, item.detail)
    assert.doesNotMatch(item.detail, /telemetry|situational|mission control/i, item.detail)
  }
})

test('the Papa flight map is a link from Command, not drawn on it', () => {
  const { PAPA_FLIGHTS_HREF } = loadDestinations()
  assert.equal(PAPA_FLIGHTS_HREF, '/alpha?tab=tracking')
  for (const file of ['app/(dashboard)/command/page.tsx', 'components/command/CommandHome.tsx']) {
    assert.doesNotMatch(read(file), /CommandFlightMap|PapaFlightMonitor|leaflet/i, file)
  }
  // The page it links to still shows the map, on a tab anyone who reaches it can open.
  const alpha = read('app/(dashboard)/alpha/page.tsx')
  assert.match(alpha, /if \(requested === 'tracking'\) return 'tracking'/)
  assert.match(alpha, /<TabsContent value="tracking"[^>]*>\s*<CommandFlightMap \/>/)
})

test('Command asks for its three figures only, and not while the tab is hidden', () => {
  const page = read('app/(dashboard)/command/page.tsx')
  assert.equal((page.match(/supabase\.from\(/g) || []).length, 3)
  assert.doesNotMatch(page, /\.channel\(|postgres_changes/)
  assert.match(page, /setInterval\(\(\) => \{\s*if \(document\.visibilityState === "visible"\) void load\(\)\s*\}, OFFICER_PRESENCE_REFRESH_MS\)/)
  assert.match(page, /clearInterval\(timer\)\s*document\.removeEventListener\("visibilitychange", onVisible\)/)
})

test('the screen keeps one primary action and labelled, keyboard-reachable sections', () => {
  const screen = read('components/command/CommandHome.tsx')
  assert.equal((screen.match(/<Button /g) || []).length, 1, 'one primary button')
  assert.match(screen, /<Button asChild[^>]*>\s*<Link href="\/journeys">/)
  assert.match(screen, /<nav key=\{group\.id\} aria-labelledby=\{`command-\$\{group\.id\}`\}>/)
  assert.match(screen, /<section aria-labelledby="command-now">/)
  assert.match(screen, /min-h-16/)
  // The officer directory is for platform administrators; others see the count without a link.
  assert.match(screen, /canOpenOfficers \? \(\s*<Link href="\/officers\?status=online"/)
})
