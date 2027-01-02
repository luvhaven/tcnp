// Proves the app's alerts on a real (virtual) Android phone with Google's real
// push service: in front, behind, closed, asleep, tapped, signed out.
// The page and the server are stand-ins; nothing here reaches TCNP.
// Run by .github/workflows/android-app.yml: node push.mjs <apk> <page.js>
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import webPush from 'web-push'

const [apk, pageFile] = process.argv.slice(2)
const APP = 'com.tcnp.central', OFFICER = 'officer-one'
const keys = webPush.generateVAPIDKeys()
const vapidDetails = { subject: 'https://example.com', ...keys }
const page = readFileSync(pageFile, 'utf8')
mkdirSync('shots', { recursive: true })

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64e6, timeout: 120_000 })
const shell = command => adb('shell', command)
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const quietly = run => { try { return run() } catch { return '' } }
const shot = name => quietly(() => writeFileSync(`shots/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64e6 })))

const logs = [], queue = []
let device = null, saved = 0, removed = 0
const sendOnce = (to, payload, urgency) => webPush.sendNotification(to, JSON.stringify(payload), { vapidDetails, TTL: 300, urgency })
// Google can answer "gone" for an address it handed out a moment ago. How long
// that lasts is printed: the server forgets a phone that is gone.
const fresh = new Set()
const send = async (to, payload, urgency = 'high') => {
  const started = Date.now(), first = !fresh.has(to.endpoint)
  fresh.add(to.endpoint)
  for (;;) {
    try {
      const answer = await sendOnce(to, payload, urgency)
      if (Date.now() - started > 900) console.log(`    accepted after ${((Date.now() - started) / 1000).toFixed(1)}s`)
      return answer
    } catch (error) {
      if (!first || error.statusCode !== 410 || Date.now() - started > 60_000) throw error
      console.log(`    not yet known to Google (${((Date.now() - started) / 1000).toFixed(1)}s)`)
      await new Promise(done => setTimeout(done, 3000))
    }
  }
}
const notice = (id, more) => ({ title: `Title ${id}`, body: `Body ${id}`, tag: `tcnp-${id}`, notificationId: id, targetUserId: OFFICER, url: `/journeys?from=${id}`, critical: false, ...more })

createServer(async (request, response) => {
  let body = ''
  for await (const chunk of request) body += chunk
  const json = (value, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
  if (request.url === '/log') { logs.push(body); console.log('  page:', body); return response.end() }
  if (request.url === '/next') return response.end(queue.shift() ?? '')
  if (request.url === '/page.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); return response.end(page) }
  if (request.url === '/api/notifications/devices') {
    if (request.method === 'GET') return json({ ready: true, publicKey: keys.publicKey, userId: OFFICER })
    const value = JSON.parse(body)
    if (request.method === 'DELETE') { removed++; return json({ ok: true }) }
    if (value.action === 'test') { await send(device, { title: 'TCNP notifications are working', body: 'This is a test.', test: true, tag: 'tcnp-device-test', targetUserId: OFFICER, url: '/settings' }); return json({ ok: true }) }
    device = { endpoint: value.endpoint, keys: value.keys }; saved++
    return json({ ok: true, userId: OFFICER })
  }
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end('<!doctype html><meta name="viewport" content="width=device-width"><body style="font:20px sans-serif;padding:40px">TCNP push test<script src="/page.js"></script>')
}).listen(8080)

/** Alerts in the tray now: tag to the line Android prints about it. */
function tray() {
  const list = shell('dumpsys notification --noredact').split('mArchive')[0]
  return new Map([...list.matchAll(/NotificationRecord\((?=.*pkg=com\.tcnp\.central).*?tag=(\S+).*/g)].map(match => [match[1], match[0]]))
}
const running = () => quietly(() => shell(`pidof ${APP}`)).trim()
/** What the phone wrote about push. */
function phoneLog() {
  // By process, not by name: the release build shortens the names the push library logs under.
  const pid = running()
  const own = [...quietly(() => shell('logcat -d -s AndroidRuntime:E')).split('\n').slice(-40), ...(pid ? quietly(() => shell(`logcat -d --pid=${pid}`)) : '').split('\n').filter(line => / [VDIWE] (UP-FCMD|TcnpPush|[a-z]{1,3}\d{0,2}) *:/.test(line))]
  const google = quietly(() => shell('logcat -d *:W')).split('\n').filter(line => /InstanceID|Iid|c2dm|GCM|Gcm|Checkin/.test(line) && !/NetworkScheduler|GcmTask/.test(line))
  console.log('phone log:\n' + own.slice(-50).join('\n') + '\nfrom Google:\n' + google.slice(-15).join('\n'))
}
async function until(what, check, seconds = 45) {
  const started = Date.now()
  for (;;) {
    const value = await Promise.resolve(quietly(check)).catch(() => null)
    if (value) { const took = ((Date.now() - started) / 1000).toFixed(1); console.log(`ok  ${what} (${took}s)`); return value }
    if (Date.now() - started > seconds * 1000) {
      shot('failed')
      console.log('tray:', [...quietly(tray) || []])
      phoneLog()
      throw new Error(`FAILED: ${what}`)
    }
    await pause(500)
  }
}
async function did(action, tries = 1) {
  const from = logs.length
  queue.push(action)
  const answer = await until(`${action} answers`, () => logs.slice(from).find(line => line.startsWith(`${action} `)), 90)
  if (answer === `${action} done`) return
  phoneLog()
  if (tries <= 1) throw new Error(`FAILED: ${answer}`)
  await pause(20_000)
  return did(action, tries - 1)
}
/** Taps the first thing on screen with this text. */
function find(text) {
  shell('uiautomator dump /sdcard/ui.xml')
  const node = [...shell('cat /sdcard/ui.xml').matchAll(/<node [^>]*>/g)].map(match => match[0]).find(item => text.test(item.match(/ text="([^"]*)"/)?.[1] ?? ''))
  const box = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
  return box && [(Number(box[1]) + Number(box[3])) >> 1, (Number(box[2]) + Number(box[4])) >> 1]
}
function tap(text) {
  const at = find(text)
  if (!at) return false
  shell(`input tap ${at[0]} ${at[1]}`)
  return true
}
// Android 16 folds an app's alerts into one group, and a tap on the folded group
// opens the app, not one alert. An officer opens the group first: so does this.
async function tapAlert(text) {
  const at = find(text)
  if (!at) return false
  return tap(text)
}
const home = () => shell('input keyevent KEYCODE_HOME')

adb('install', '-r', apk)
adb('logcat', '-G', '8M')
adb('reverse', 'tcp:8080', 'tcp:8080')
shell(`monkey -p ${APP} -c android.intent.category.LAUNCHER 1`)
await until('the app opens the page and says it has alerts', () => logs.includes('start native=true'), 120)
shot('1-open')

console.log('Google Play services', quietly(() => shell('dumpsys package com.google.android.gms | grep versionName')).trim().split('\n')[0])
const sdk = Number(shell('getprop ro.build.version.sdk'))
console.log('Android API', sdk)
// A phone just switched on has not yet told Google it exists, and until then no app on it can register.
const known = () => /Checkin Succeeded|finished with result: SUCCESS/.test(quietly(() => shell('logcat -d -s Checkin:*')))
for (let i = 0; i < 60 && !known(); i++) await pause(2000)
console.log('Google knows this phone:', known())
const enabling = did('enable', 5)
// Before Android 13 the phone does not ask.
if (sdk >= 33) await until('Android asks for permission', () => tap(/^Allow$/))
await enabling
phoneLog()
if (!device?.endpoint.startsWith('https://fcm.googleapis.com/fcm/send/')) throw new Error('unexpected push address')
await did('connected')

await send(device, notice('front'))
await until('in front: the page is told', () => logs.includes('arrived front'))
await until('in front: it is in the tray', () => tray().has('tcnp-front'))
await did('test')
await until('the test from Settings is shown', () => tray().has('tcnp-device-test'))

// Google accepts a push before the phone has it, so the next step waits for an
// ordinary alert sent after the room's: by then the room's has arrived too.
await send(device, notice('room-front', { room: true }))
await send(device, notice('front-after'))
await until('in front: the later alert reaches the page', () => logs.includes('arrived front-after'))
await pause(1500)
if (tray().has('tcnp-room-front')) throw new Error('a room message was put in the tray while TCNP was in front')
console.log('ok  in front: a room’s message is left to the page')
home(); await pause(2000)
await send(device, notice('behind'))
await until('behind other apps: shown', () => tray().get('tcnp-behind'))
for (const words of ['one', 'two']) await send(device, notice('room', { room: true, title: words }))
await until('a room’s messages share one alert, updated', () => /two/.test(shell('dumpsys notification --noredact').split('mArchive')[0].split('tag=tcnp-room ')[1]?.split('NotificationRecord(')[0] ?? ''))
shot('2-behind')

// Android 16 folds several alerts into one group, whose tap opens the app and
// not one alert. One alert alone shows what a tap on an alert does there.
if (sdk >= 36) { shell(`monkey -p ${APP} -c android.intent.category.LAUNCHER 1`); await pause(2000); await did('tidy'); home() }
await pause(3000); shell(`am kill ${APP}`)
await until('the app is closed', () => !running())
await send(device, notice('other', { targetUserId: 'officer-two' }))
await send(device, notice('closed', { critical: true }))
const closed = await until('closed: shown', () => tray().get('tcnp-closed'))
if (tray().has('tcnp-other')) throw new Error('another officer’s alert was shown')
if (!shell('dumpsys notification --noredact').includes('tcnp-emergency')) throw new Error('not in the emergency channel')
console.log('   ', closed.slice(0, 200))

shell('cmd statusbar expand-notifications'); await pause(2500); shot('3-closed')
await until('the closed app opens from a tap', () => tapAlert(/^Title closed$/))
await until('the page is told which alert was tapped', () => logs.includes('opened closed /journeys?from=closed'), 90)
await until('a tapped alert leaves the tray', () => !tray().has('tcnp-closed'))
shot('4-opened')
await did('resume'); await did('connected'); await did('close')
await until('an alert that was read leaves the tray', () => !tray().has('tcnp-behind'))

// Tapped while the app is running, behind.
home(); await pause(1500)
await send(device, notice('warm'))
await until('shown again', () => tray().has('tcnp-warm'))
shell('cmd statusbar expand-notifications'); await pause(2500)
await until('the running app opens from a tap', () => tapAlert(/^Title warm$/))
await until('the running page is told', () => logs.includes('opened warm /journeys?from=warm'))
if (logs.filter(line => line.startsWith('opened closed')).length !== 1) throw new Error('an old tap was handed over twice')

home(); await pause(1500); shell(`am kill ${APP}`)
shell('dumpsys battery unplug'); shell('input keyevent KEYCODE_SLEEP'); shell('dumpsys deviceidle force-idle')
await send(device, notice('asleep'))
await until('locked and asleep: shown', () => tray().has('tcnp-asleep'), 90)
shell('dumpsys deviceidle unforce'); shell('dumpsys battery reset'); shell('input keyevent KEYCODE_WAKEUP'); shell('wm dismiss-keyguard')

shell(`monkey -p ${APP} -c android.intent.category.LAUNCHER 1`); await pause(6000)
const before = device
await did('connected')
if (logs.filter(line => /^opened (closed|warm) /.test(line)).length !== 2) throw new Error('reopened from its icon, the app went back to an old alert')
await did('signOut')
if (!removed) throw new Error('signing out did not remove the phone')
await until('signing out empties the tray', () => tray().size === 0)
await send(before, notice('left')).catch(error => console.log('    the old address answers', error.statusCode))
await did('enable')
if (device.endpoint === before.endpoint) throw new Error('the next officer got the old address')
await send(device, notice('next'))
await until('the next officer is alerted', () => tray().has('tcnp-next'))
if (tray().has('tcnp-left')) throw new Error('an alert for the officer who left was shown')
if (/FATAL EXCEPTION[\s\S]{0,200}com\.tcnp\.central/.test(shell('logcat -d'))) throw new Error('the app crashed')
console.log(`\nAll good. Saved ${saved} times, removed ${removed}.`)
process.exit(0)
