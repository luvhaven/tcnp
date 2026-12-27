const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const loading = import(pathToFileURL(path.join(__dirname, '..', 'scripts', 'route-colours.mjs')).href)
const run = async (source, file = 'components/a/A.tsx') => {
  const { convert } = await loading
  const result = convert(source, file)
  // Every case doubles as the proof that a second run changes nothing.
  assert.equal(convert(result.code, file).code, result.code, 'a second run changed the text again')
  return { ...result, reasons: result.items.map(item => item.reason) }
}
/** The class list of one element after the change. */
const classes = async (list, tag = 'p') => {
  const { code } = await run(`const A = () => <${tag} className="${list}">x</${tag}>`)
  return /className="([^"]*)"/.exec(code)[1]
}

test('a raw colour becomes its token and the dark: twin goes', async () => {
  assert.equal(await classes('text-amber-600 dark:text-amber-400'), 'text-warning-text')
  assert.equal(await classes('bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'), 'bg-success-wash text-success-text border-success-text/30')
  assert.equal(await classes('bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400'), 'bg-muted text-muted-foreground')
  assert.equal(await classes('bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'), 'bg-card border-border')
  assert.equal(await classes('focus:ring-orange-500/60 placeholder-gray-400 accent-orange-500'), 'focus:ring-ring placeholder-muted-foreground accent-primary')
})

test('lettering follows the fill it sits on', async () => {
  assert.equal(await classes('bg-red-600 text-white'), 'bg-destructive text-destructive-foreground')
  assert.equal(await classes('bg-amber-500 text-white'), 'bg-warning text-warning-foreground')
  // Amber is as bright in the dark theme, where page lettering is white.
  assert.equal(await classes('bg-yellow-300/80 dark:bg-yellow-500/50 text-foreground', 'mark'), 'bg-warning text-warning-foreground')
  assert.equal(await classes('bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'), 'bg-foreground text-background')
  // A Button or Badge brings lettering for its own fill, so the new one is named.
  assert.equal(await classes('bg-green-600 hover:bg-green-700', 'Button'), 'bg-success text-success-foreground hover:bg-success')
  const child = await run('const A = () => <div className="bg-green-600"><b className="text-white">x</b></div>')
  assert.match(child.code, /bg-success"><b className="text-success-foreground"/)
})

test('no class is left twice or against another', async () => {
  assert.equal(await classes('hover:bg-muted text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30'), 'text-info-text hover:bg-info-wash')
  assert.equal(await classes('text-red-500 hover:text-red-600', 'button'), 'text-destructive-text')
  // On a component it may overrule the component's own hover colour, so it stays.
  assert.equal(await classes('text-red-500 hover:text-red-600', 'Button'), 'text-destructive-text hover:text-destructive-text')
  assert.equal(await classes('text-destructive dark:text-red-400'), 'text-destructive')
})

test('text under 14px goes to 14px, and a wider size that says the same is dropped', async () => {
  assert.equal(await classes('text-xs'), 'text-caption')
  assert.equal(await classes('text-[10px] sm:text-xs font-bold'), 'text-caption font-bold')
  assert.equal(await classes('text-[11px] sm:text-sm'), 'text-caption')
  assert.equal(await classes('text-xs sm:text-base'), 'text-caption sm:text-base')
  assert.equal(await classes('text-[15px]'), 'text-[15px]')
  assert.equal(await classes('text-[11px]/4 md:text-[10px] lg:text-lg xl:text-xs'), 'text-caption lg:text-lg xl:text-caption')
  // Bold 14px in the new scale already, and not the same as plain 14px.
  assert.equal(await classes('text-overline uppercase'), 'text-overline uppercase')
  assert.equal(await classes('text-xs sm:text-body'), 'text-caption sm:text-body')
  assert.deepEqual((await run('const A = () => <XAxis tick={{ fontSize: 11 }} />')).reasons, ['size'])
})

test('class lists inside cn(), cva() and constant maps are changed', async () => {
  const { code, items } = await run(`
const button = cva('text-xs', { variants: { tone: { late: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' } } })
const TONE = { done: 'bg-green-500/10 text-green-600', late: 'bg-amber-500/10 text-amber-600', lost: 'bg-red-500/10 text-red-600' }
const A = ({ on }) => <i className={cn('p-2', on && 'text-red-600', { 'text-green-600': !on })} />`)
  assert.match(code, /cva\('text-caption'/)
  assert.match(code, /late: 'bg-warning-wash text-warning-text' \} \}/)
  assert.match(code, /done: 'bg-success-wash text-success-text', late: 'bg-warning-wash text-warning-text', lost: 'bg-destructive-wash text-destructive-text'/)
  assert.match(code, /on && 'text-destructive-text', \{ 'text-success-text': !on \}/)
  assert.deepEqual(items, [])
})

test('comments, sentences, SVG drawings and lookups are left alone', async () => {
  const source = `
// text-red-500 used to be here
const label = 'He wore text-red-500 yesterday'
const found = html.includes('text-red-500')
const A = () => <><svg><path className="fill-red-500" /></svg><img alt="bg-red-500 swatch" /></>`
  const { code, reasons } = await run(source)
  assert.equal(code, source)
  assert.deepEqual(reasons, ['compared', 'svg']) // the lookup is listed, so it can follow the class it looks for
})

test('where the meaning is unclear the class stays and is reported with its line', async () => {
  const cases = {
    orange: '<b className="bg-orange-500 text-white">x</b>',
    light: '<b className="text-white">x</b>',
    white: '<b className="h-4 w-4 rounded-full bg-white" />',
    veil: '<b className="bg-white/10">x</b>',
    gradient: '<b className="bg-gradient-to-r from-amber-500/20 to-transparent">x</b>',
    gold: '<Star className="fill-amber-400 text-amber-400" />',
    arbitrary: '<b className="bg-[#123456]">x</b>',
    data: '<Chart colour="#22C55E" />',
  }
  for (const [reason, jsx] of Object.entries(cases)) {
    const source = `const A = () =>\n  ${jsx}`
    const { code, items } = await run(source)
    assert.equal(code, source, reason)
    assert.deepEqual(items.map(i => [i.reason, i.line]), [[reason, 2]])
  }
})

test('white on orange is found even when both are tokens or on different elements', async () => {
  assert.deepEqual((await run('const A = () => <b className="bg-primary text-white">x</b>')).reasons, ['orange'])
  assert.deepEqual((await run('const A = () => <div className="bg-primary-text"><b className="text-white">x</b></div>')).reasons, ['orange'])
})

test('near-black lettering on anything but the bright orange is reported', async () => {
  assert.deepEqual((await run('const A = () => <b className="bg-primary text-primary-foreground">x</b>')).reasons, [])
  assert.deepEqual((await run('const A = () => <b className="bg-marker text-primary-foreground">x</b>')).reasons, [])
  assert.deepEqual((await run('const A = () => <b className="bg-primary-text text-primary-foreground">x</b>')).reasons, ['ink'])
  assert.deepEqual((await run('const A = () => <b className="bg-success text-primary-foreground">x</b>')).reasons, ['ink'])
})

test('a map that tells more kinds apart than there are tokens is left whole', async () => {
  const source = `const UNIT = { alpha: 'text-blue-500', tango: 'text-teal-500', victor: 'text-purple-500', echo: 'text-pink-500' }`
  const { code, reasons } = await run(source)
  assert.equal(code, source)
  assert.deepEqual(reasons, ['map'])
})

test('a panel that is dark in both themes is left as one piece, with the white button in it', async () => {
  const source = 'const A = () => <div className="bg-zinc-950 text-white"><p className="text-zinc-400">x</p><button className="bg-white text-red-950">y</button></div>'
  const { code, items } = await run(source)
  assert.equal(code, source)
  assert.equal(items.length, 1)
  assert.equal(items[0].reason, 'panel')
  assert.ok(items[0].classes.includes('bg-white'))
})

test('pale orange lines were decoration and do not turn into a loud orange outline', async () => {
  assert.equal(await classes('border border-orange-100/60 dark:border-orange-500/30'), 'border border-border')
  assert.equal(await classes('border-red-200/60'), 'border-destructive-text/40')
})

test('a white focus outline over a photo stays white', async () => {
  assert.equal(await classes('bg-black/60 text-white focus-visible:outline-white', 'button'), 'bg-black/60 text-white focus-visible:outline-white')
  assert.equal(await classes('bg-red-600 focus-visible:ring-white', 'button'), 'bg-destructive focus-visible:ring-destructive-foreground')
  assert.deepEqual((await run('const A = () => <b className="ring-2 ring-white" />')).reasons, ['light'])
})

test('two states that differ only in shade are not flattened into one', async () => {
  const source = `const A = ({ on }) => <button className={cn('p-2', on ? 'bg-red-500/20 text-red-600' : 'bg-red-500/5 text-red-600')} />`
  const { code, reasons } = await run(source)
  assert.equal(code, source)
  assert.deepEqual(reasons, ['state'])
  assert.deepEqual((await run(`const A = ({ on }) => <b className={on ? 'bg-red-50' : 'bg-green-50'} />`)).reasons, [])
})

test('entries of a map that end up alike are listed', async () => {
  const { notes } = await run(`const S = { cancelled: 'bg-red-500 text-white', broken_arrow: 'bg-red-600 text-white', done: 'bg-green-500 text-white' }`)
  assert.deepEqual(notes.filter(n => n.kind === 'merged').length, 1)
})

test('a dot or bar is known as one, also when its colour comes from a map or a helper', async () => {
  const dot = await run('const A = ({ on }) => <i className={cn("h-2 w-2 rounded-full", on ? "bg-amber-500" : "bg-zinc-400")} />')
  assert.match(dot.code, /"bg-warning-edge" : "bg-input"/)
  const map = await run('const tone = s => { switch (s) { case "late": return "bg-amber-500"; default: return "bg-gray-500" } }\nconst A = ({ s }) => <i className={`h-2.5 w-2.5 rounded-full ${tone(s)}`} />')
  assert.match(map.code, /return "bg-warning-edge"; default: return "bg-input"/)
})

test('a fill whose lettering would come from Badge or Button waits for a person', async () => {
  // Their own lettering is near-black now, which cannot be read on green or red.
  const source = `const TONE = { ok: 'bg-green-500', lost: 'bg-red-500' }\nconst A = ({ s }) => <Badge className={TONE[s]}>x</Badge>`
  const { code, reasons } = await run(source)
  assert.equal(code, source)
  assert.deepEqual(reasons, ['lettering'])
})

test('light and dark never end up saying different things without a report', async () => {
  assert.deepEqual((await run('const A = () => <b className="bg-white/80 dark:bg-black/40">x</b>')).reasons, ['twin'])
  assert.deepEqual((await run('const A = () => <b className="bg-red-500 dark:bg-green-500">x</b>')).reasons, ['twin'])
})

test('states, important marks, Windows line endings and template pieces survive', async () => {
  assert.equal(await classes('!text-red-500 data-[state=checked]:bg-green-500 group-hover:text-red-500 [&>svg]:text-red-500'), '!text-destructive-text data-[state=checked]:bg-success group-hover:text-destructive-text [&>svg]:text-destructive-text')
  const { code } = await run('const A = ({ a, c }) => <p className={`x-${a}\r\n  text-red-500 dark:text-red-400 ${c}`}>Ọlọ́runtóbi</p>\r\n')
  assert.equal(code, 'const A = ({ a, c }) => <p className={`x-${a}\r\n  text-destructive-text ${c}`}>Ọlọ́runtóbi</p>\r\n')
  assert.deepEqual((await run('const A = ({ c }) => <p className={`text-${c}-500`} />')).reasons, ['built'])
})

test('tracking and the public landing page are held back from a plain --write', async () => {
  const { areaOf } = await loading
  assert.equal(areaOf('components/tracking/LiveTrackingLeaflet.tsx'), 'tracking')
  assert.equal(areaOf('lib/location-freshness.ts'), 'tracking')
  assert.equal(areaOf('components/landing/LandingPage.tsx'), 'landing')
  assert.equal(areaOf('app/(dashboard)/journeys/JourneysClient.tsx'), 'journeys')
})
