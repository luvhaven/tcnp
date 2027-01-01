// Photographs app pages against the mock. Usage is in README.md.
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { MOCK_PORT, MOCK_URL, MODES, PERSONAS, makeSession, sessionCookies } from './personas.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const require = createRequire(join(root, '.next/ui-preview/'))
const { chromium } = (() => {
  try { return require('playwright-core') } catch { console.error('playwright-core is missing. Run the install command in scripts/ui-preview/README.md.'); process.exit(1) }
})()

const { values: options } = parseArgs({
  options: {
    routes: { type: 'string', default: 'all' }, persona: { type: 'string', default: 'leadership' }, viewport: { type: 'string', default: 'phone' }, theme: { type: 'string', default: 'light' },
    mode: { type: 'string', default: 'normal' }, full: { type: 'boolean', default: false }, out: { type: 'string', default: join(root, '.next/ui-preview/shots') }, base: { type: 'string', default: 'http://127.0.0.1:3055' },
    jobs: { type: 'string', default: '4' }, alarm: { type: 'boolean', default: false }, keep: { type: 'boolean', default: false }, click: { type: 'string', multiple: true, default: [] }, suffix: { type: 'string', default: '' }, wait: { type: 'string', default: '3500' },
  },
})

const PUBLIC = ['/', '/login', '/install']
export const ROUTES = [...PUBLIC, ...'after-op-reports alpha approvals audit-logs change-password chat command command/watch compliance dashboard den echo finance guide incidents journeys meetings my-operations nests officers operations-monitor outbox papas profile programs recognition serial settings sop tango tracking/live training victor welfare'.split(' ').map(name => `/${name}`)]
const VIEWPORTS = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' },
  small: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
}
const list = value => value.split(',').map(item => item.trim()).filter(Boolean)
const check = (name, items, allowed) => items.forEach(item => { if (!allowed.includes(item)) { console.error(`Unknown ${name} "${item}". Use: ${allowed.join(', ')}`); process.exit(1) } })
const routes = options.routes === 'all' ? ROUTES : list(options.routes).map(route => route === 'landing' ? '/' : `/${route.replace(/^\/?[A-Za-z]:\/.*?\/Git\//, '').replace(/^\/+/, '')}`) // Git Bash rewrites a leading slash
const personas = list(options.persona), viewports = list(options.viewport), themes = list(options.theme)
check('persona', personas, Object.keys(PERSONAS)); check('viewport', viewports, Object.keys(VIEWPORTS)); check('theme', themes, ['light', 'dark']); check('mode', [options.mode], MODES)

const isLocal = url => { try { const { protocol, hostname } = new URL(url); return ['data:', 'blob:', 'about:'].includes(protocol) || ['127.0.0.1', 'localhost'].includes(hostname) } catch { return false } }
const fileName = route => (route.replace(/^\//, '') || 'landing').replace(/[^\w-]+/g, '-').replace(/-+$/, '') + options.suffix
const short = text => String(text).replace(/\s+/g, ' ').slice(0, 260)

async function firstRun(theme) {
  // Runs in the page before any app code: no prompts, chosen theme.
  const read = Storage.prototype.getItem
  Storage.prototype.getItem = function (key) { return String(key).startsWith('tcnp:welfare-birthday-reminder:') ? 'shown' : read.call(this, key) }
  try {
    localStorage.setItem('tcnp-theme', theme)
    localStorage.setItem('pwa-prompt-dismissed', String(Date.now()))
    localStorage.setItem('tcnp-device-push-disabled', 'true')
    sessionStorage.setItem('tcnp-notification-dismissed-session', 'true')
    sessionStorage.setItem('profile-completion-snoozed', '1')
  } catch {}
  addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = 'nextjs-portal{display:none!important}'; document.head.append(style) })
}

function inspect() {
  // Runs in the page: how it is laid out, and whether it fell over.
  const page = document.documentElement, width = page.clientWidth
  const boxes = [page, ...document.querySelectorAll('main, [data-scroll-container]')]
  const wide = boxes.filter(box => box === page || !/hidden|clip/.test(getComputedStyle(box).overflowX)).filter(box => box.scrollWidth > box.clientWidth + 1).map(box => `${box.tagName.toLowerCase()} ${box.scrollWidth} > ${box.clientWidth}`)
  const clipped = node => { for (let up = node.parentElement; up && up !== document.body && up.tagName !== 'MAIN'; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible') return true; return false }
  const spill = wide.length ? [...document.body.querySelectorAll('*')].filter(node => { const box = node.getBoundingClientRect(); return box.width > 0 && box.right > width + 1 && box.left < width && !clipped(node) }).slice(-4).map(node => `<${node.tagName.toLowerCase()} class="${String(node.className?.baseVal ?? node.className).slice(0, 90)}"> "${(node.textContent ?? '').trim().slice(0, 40)}"`) : []
  // Text cut off by the side of the window, or by a box that hides its overflow without an ellipsis.
  const cut = []
  for (const node of document.body.querySelectorAll('main *, nav *, header *')) {
    if (cut.length === 5) break
    if (![...node.childNodes].some(child => child.nodeType === 3 && child.data.trim()) || node.textContent.trim().length < 4 || node.closest('[aria-hidden="true"], .sr-only')) continue
    const range = document.createRange(); range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (!box.width || getComputedStyle(node).textOverflow === 'ellipsis') continue
    for (let up = node; up; up = up.parentElement) {
      const flow = getComputedStyle(up)
      if (/auto|scroll/.test(flow.overflowX) || flow.textOverflow === 'ellipsis' || flow.webkitLineClamp !== 'none') break
      const edge = up === page ? width : /hidden|clip/.test(flow.overflowX) ? up.getBoundingClientRect().right : Infinity
      if (up.getBoundingClientRect().width > 2 && box.right > edge + 3) { cut.push(`"${node.textContent.trim().slice(0, 50)}" by ${Math.round(box.right - edge)}px`); break }
    }
  }
  const text = document.body.innerText
  const crash = /something went wrong|application error|unhandled runtime error|this page couldn.t load|this section (could not|couldn.t)|could not be found/i.exec(text)
  return { wide, spill, cut, crash: crash ? text.slice(Math.max(0, crash.index - 40), crash.index + 120) : null, busy: [...document.querySelectorAll('main .animate-spin, main [aria-busy="true"], main [class*="skeleton"]')].filter(node => node.getClientRects().length).length, words: text.split(/\s+/).length, path: location.pathname }
}

/** Pictures load when they scroll into view, so give the ones now showing a moment. */
const pictures = page => page.waitForFunction(() => [...document.images].every(image => image.complete || !image.getClientRects().length || image.getBoundingClientRect().top > innerHeight), null, { timeout: 6000 }).catch(() => {})

async function settle(page, open, minimum) {
  const start = Date.now()
  let quietSince = Date.now()
  while (Date.now() - start < 40_000) {
    await page.waitForTimeout(250)
    // Signed-in pages have no <main> with words in it until the officer's profile has loaded.
    const loading = await page.evaluate(() => !(document.querySelector('main') ?? document.body).innerText.trim() || [...document.querySelectorAll('main .animate-spin, main [class*="skeleton"], main [aria-busy="true"]')].some(node => node.getClientRects().length)).catch(() => true)
    if (open.size || (loading && Date.now() - start < 30_000)) quietSince = Date.now()
    if (Date.now() - start > minimum && Date.now() - quietSince > 700) return
  }
}

/** The fixtures hold an open Broken Arrow, whose alarm covers every page. Close it as an officer would. */
async function closeAlarm(page) {
  const close = page.locator('[aria-label="Close the alarm on this screen"]').first()
  for (let turn = 0; turn < 3 && await close.isVisible().catch(() => false); turn++) { await close.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(500) }
}

async function shoot(browser, { persona, viewport, theme, route }) {
  const signedOut = PUBLIC.includes(route.split('?')[0])
  const context = await browser.newContext({ ...VIEWPORTS[viewport], colorScheme: theme, bypassCSP: true, serviceWorkers: 'block', locale: 'en-GB', timezoneId: 'Africa/Lagos', reducedMotion: 'reduce' })
  const shot = { persona: signedOut ? 'signed-out' : persona, viewport, theme, route, errors: [], failed: [], blocked: new Set() }
  try {
    await context.route(url => !isLocal(url.href), request => { shot.blocked.add(new URL(request.request().url()).host); return request.abort() })
    await context.routeWebSocket(url => !isLocal(url.href.replace(/^ws/, 'http')), socket => socket.close())
    // The live flight feed is off; answer its lookups with one aircraft in the air.
    await context.route(/\/api\/flights\?/, request => {
      const callsign = new URL(request.request().url()).searchParams.get('callsign') ?? ''
      const now = Math.floor(Date.now() / 1000)
      return request.fulfill({ json: { time: now, states: /PV\s?061/.test(callsign) ? [['0a0b0c', 'PV061', 'Preview', now, now, 4.1, 5.2, 9800, false, 231, 320, 0]] : [], source: 'preview' } })
    })
    await context.addInitScript(firstRun, theme)
    if (!signedOut) await context.addCookies(sessionCookies(makeSession(persona, options.mode)).map(cookie => ({ ...cookie, domain: '127.0.0.1', path: '/', sameSite: 'Lax' })))
    const page = await context.newPage(), open = new Set()
    page.on('console', message => { if (message.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(message.text())) shot.errors.push(short(message.text())) })
    page.on('pageerror', error => shot.errors.push(`uncaught: ${short(error.message)}`))
    page.on('request', request => { if (isLocal(request.url()) && !/_next\/(webpack-hmr|static)/.test(request.url())) open.add(request) })
    page.on('requestfinished', request => open.delete(request))
    page.on('requestfailed', request => { open.delete(request) })
    page.on('response', response => { if (response.status() >= 400) shot.failed.push(`${response.status()} ${response.request().method()} ${short(decodeURIComponent(response.url().replace(options.base, '').replace(MOCK_URL, 'mock')))}`) })
    await page.goto(options.base + route, { waitUntil: 'load', timeout: 240_000 })
    await settle(page, open, Number(options.wait))
    if (!options.alarm) await closeAlarm(page)
    for (const label of options.click) {
      await page.getByText(label, { exact: false }).locator('visible=true').first().click({ timeout: 8000 })
      await settle(page, open, 900)
    }
    await pictures(page)
    Object.assign(shot, await page.evaluate(inspect))
    const folder = join(resolve(options.out), `${shot.persona}-${viewport}-${theme}${options.mode === 'normal' ? '' : `-${options.mode}`}`)
    mkdirSync(folder, { recursive: true })
    const path = join(folder, `${fileName(route)}.png`)
    await page.screenshot({ path, animations: 'disabled', caret: 'hide' })
    if (options.full) {
      const tall = path.replace(/\.png$/, '-full.png')
      if (signedOut) {
        // Scroll through once so anything that appears on scroll is showing.
        await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise(done => setTimeout(done, 60)) } scrollTo(0, 0) })
        await page.waitForTimeout(600)
        await page.screenshot({ path: tall, fullPage: true, animations: 'disabled', caret: 'hide' })
      } else {
        // Making the window as tall as the content keeps the bottom bar at the bottom.
        const extra = await page.evaluate(() => Math.max(0, ...[document.documentElement, ...document.querySelectorAll('main')].map(box => box.scrollHeight - box.clientHeight)))
        const base = VIEWPORTS[viewport].viewport
        await page.setViewportSize({ width: base.width, height: Math.min(base.height + extra, 7000) })
        await page.waitForTimeout(500)
        await pictures(page)
        await page.waitForTimeout(150)
        await page.screenshot({ path: tall, animations: 'disabled', caret: 'hide' })
      }
    }
    shot.file = path
  } catch (error) { shot.errors.push(`NOT SHOT: ${short(error.message)}`) } finally { await context.close() }
  return shot
}

function report(shot) {
  const lines = [], path = shot.route.split('?')[0]
  if (shot.path && shot.path !== path) lines.push(`moved to ${shot.path}`)
  if (shot.crash) lines.push(`CRASH TEXT: ${short(shot.crash)}`)
  if (shot.wide?.length) lines.push(`OVERFLOW: ${shot.wide.join('; ')}`, ...shot.spill.map(item => `  spills: ${item}`))
  if (shot.cut?.length) lines.push(`cut off: ${shot.cut.join('; ')}`)
  if (shot.busy) lines.push(`still busy: ${shot.busy} loading elements`)
  if (options.mode === 'error' && shot.failed.length) lines.push(`${shot.failed.length} reads failed, as this mode asks`)
  for (const [label, items] of [['console', shot.errors], ['failed', options.mode === 'error' ? [] : shot.failed]]) for (const item of new Set(items)) lines.push(`${label}: ${item}`)
  if (shot.blocked.size) lines.push(`blocked hosts: ${[...shot.blocked].join(', ')}`)
  console.log(`${lines.some(line => /^(CRASH|OVERFLOW|console|failed)/.test(line)) ? '!!' : 'ok'} ${shot.persona}-${shot.viewport}-${shot.theme} ${shot.route} (${shot.words ?? 0} words)${lines.map(line => `\n     ${line}`).join('')}`)
}

const mock = await fetch(`${MOCK_URL}/__service-mode?set=${options.mode}`).catch(() => null)
if (!mock?.ok) { console.error(`The mock is not answering on port ${MOCK_PORT}. Start it first (README.md).`); process.exit(1) }
if (!options.keep) await fetch(`${MOCK_URL}/__reset`)
const queue = routes.flatMap(route => viewports.flatMap(viewport => themes.flatMap(theme => (PUBLIC.includes(route) ? personas.slice(0, 1) : personas).map(persona => ({ persona, viewport, theme, route })))))
const browser = await chromium.launch({ args: ['--disable-background-networking', '--no-first-run'] })
const done = []
await Promise.all(Array.from({ length: Math.min(Number(options.jobs), queue.length) }, async () => { while (queue.length) { const shot = await shoot(browser, queue.shift()); done.push(shot); report(shot) } }))
await browser.close()
await fetch(`${MOCK_URL}/__service-mode?set=normal`)
const gaps = await fetch(`${MOCK_URL}/__gaps`).then(response => response.json())
if (gaps.length) console.log(`\nAsked for but not in the mock:\n${gaps.map(({ gap, times }) => `  ${gap} (x${times})`).join('\n')}`)
console.log(`\n${done.filter(shot => shot.file).length} of ${done.length} shots saved under ${resolve(options.out)}`)
process.exitCode = done.every(shot => shot.file) ? 0 : 1
