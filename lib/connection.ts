/**
 * Whether this phone can really reach anything.
 *
 * `navigator.onLine` cannot be trusted when it says "no". An installed app on
 * an iPhone can come back from the background, change network or run behind a
 * VPN and keep `false`, or never hear the 'online' event, while every other
 * app works. TCNP then said "You are offline", stopped sending saved reports
 * and paused its screens. So "no" is only a doubt here: a server is asked, and
 * only when nobody answers, twice, is the phone called offline. While it is,
 * the question is asked again by itself, so nothing depends on an event.
 *
 * "Yes" is taken at its word and costs no request. A request that fails then
 * is reported by whoever made it.
 */
const ANSWER_WITHIN_MS = 8_000
/** One dropped request is not an outage. */
const SECOND_ASK_MS = 1_500
const ASK_AGAIN_MS = [5_000, 15_000, 30_000, 60_000]

let connected = true
/** Bumped by every answer or new event, so an older question cannot overrule it. */
let round = 0
let asking = false
let tries = 0
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

const phoneSaysNo = () => typeof navigator !== 'undefined' && navigator.onLine === false
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** What the last answer said. Read it instead of `navigator.onLine`. */
export function isConnected(): boolean { return connected }

export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function set(value: boolean) {
  if (connected === value) return
  connected = value
  for (const listener of [...listeners]) listener()
}

function stopTimer() { if (timer) { clearTimeout(timer); timer = null } }

async function answered(url: string, options: RequestInit, good: (response: Response) => boolean): Promise<boolean> {
  const controller = new AbortController()
  const limit = setTimeout(() => controller.abort(), ANSWER_WITHIN_MS)
  try { return good(await fetch(url, { ...options, cache: 'no-store', credentials: 'omit', signal: controller.signal })) }
  catch { return false }
  finally { clearTimeout(limit) }
}

/** True as soon as either host answers, so one slow route does not decide it. */
function someoneAnswers(): Promise<boolean> {
  const asks = [
    // A Wi-Fi sign-in page answers too, but with a page of its own.
    answered(`/manifest.json?check=${Date.now()}`, { method: 'HEAD' },
      response => response.ok && !response.redirected && /json/.test(response.headers.get('content-type') ?? '')),
  ]
  const database = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (database) asks.push(answered(`${database}/auth/v1/health`, { mode: 'no-cors' }, () => true))
  return new Promise(resolve => {
    let left = asks.length
    for (const ask of asks) void ask.then(yes => { left -= 1; if (yes) resolve(true); else if (!left) resolve(false) })
  })
}

/** Asks now, unless it is already asking. Nothing is asked while nobody looks. */
async function ask() {
  if (asking || hidden()) return
  asking = true
  stopTimer()
  const mine = ++round
  let overtaken = false
  try {
    let yes = await someoneAnswers()
    if (!yes && connected) {
      await new Promise(resolve => setTimeout(resolve, SECOND_ASK_MS))
      if (mine === round) yes = await someoneAnswers()
    }
    // Overtaken by an answer, or cut off because the app went to the background.
    overtaken = mine !== round
    if (overtaken || (!yes && hidden())) return
    if (yes) { noteAnswer(); return }
    set(false)
    timer = setTimeout(() => { timer = null; void ask() }, ASK_AGAIN_MS[Math.min(tries, ASK_AGAIN_MS.length - 1)])
    tries += 1
  } finally {
    asking = false
    // 'online' and then 'offline' again came while it was asking, and that
    // second 'offline' found it busy: its question is asked now.
    if (overtaken && connected && phoneSaysNo()) void ask()
  }
}

/** A server answered: the phone is connected, whatever its flag says. */
export function noteAnswer() {
  const wasCutOff = !connected
  backOnline()
  // The phone never announced it. Everything that waits for the browser's own
  // event (uploads, alerts, the live feeds) hears it here instead.
  if (wasCutOff) window.dispatchEvent(new Event('online'))
}

function backOnline() {
  round += 1
  tries = 0
  stopTimer()
  set(true)
}

/** A request never got through. Only worth a question when the phone also says "no". */
export function noteNoAnswer() {
  if (connected && phoneSaysNo()) void ask()
}

if (typeof window !== 'undefined') {
  const look = () => { if (!hidden() && (!connected || phoneSaysNo())) { tries = 0; void ask() } }
  window.addEventListener('online', backOnline)
  window.addEventListener('offline', look)
  window.addEventListener('pageshow', look)
  window.addEventListener('focus', look)
  document.addEventListener('visibilitychange', look)
  look()
}
