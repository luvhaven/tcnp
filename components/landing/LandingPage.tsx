'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Download, Globe, Laptop, Monitor, Pause, Play, Smartphone, TabletSmartphone } from 'lucide-react'
import { HoldToCall } from '@/components/landing/HoldToCall'
import { QR_PATH, QR_SIZE } from '@/components/landing/qr'
import { WorldStage, type StageUnit } from '@/components/landing/WorldStage'
import { PWAInstallModal } from '@/components/pwa/PWAInstallModal'
import { usePWAInstall, type PWAPlatform } from '@/hooks/usePWAInstall'
import { useBrowserSnapshot } from '@/hooks/useBrowserSnapshot'
import { isDesktopShell, isNativeShell } from '@/lib/native-shell'
import { isInstalledOnThisDevice } from '@/lib/pwa-install'

type Device = 'android' | 'ios' | 'windows' | 'mac'

export interface LandingPageProps {
  /** Direct link to the native Android app (.apk), once it has been built. */
  androidUrl?: string | null
  /** App Store or TestFlight link for the native iPhone app, once it exists. */
  iosUrl?: string | null
  /** Direct link to the Windows installer (.exe) built from desktop/. */
  windowsUrl?: string | null
  /** Direct link to the Mac app (.dmg) built from desktop/. */
  macUrl?: string | null
  version: string
}

/**
 * Leadership first, then the unit workspaces in sidebar order. This page is
 * public, so each unit goes by what it does: never by its codename, and no
 * call signs anywhere on the page. The order matches UNIT_SHOTS in
 * world/director.ts, which flies the camera to each one. The rows are examples.
 */
const UNITS: (StageUnit & { line: string })[] = [
  { name: 'Leadership', title: 'The whole programme', line: 'Every movement, officer and unit in one view, with approvals and the audit log close at hand.', rows: [['Movements', '6 active', true], ['Officers on duty', '42', true], ['Approvals', '3 waiting', false]] },
  { name: 'Airport', title: 'Today’s arrivals', line: 'Reception plans and a live watch on every guest’s flight.', rows: [['Morning flight', 'Landed', true], ['Afternoon flight', 'On time', true], ['Evening flight', 'Watching', false]] },
  { name: 'Transport', title: 'Cars and drivers', line: 'Vehicles, assigned drivers and a safety check before every move.', rows: [['Lead car', 'Checked', true], ['Driver', 'Assigned', true], ['Next stop', '8 min', false]] },
  { name: 'Venues & seating', title: 'Main hall', line: 'Venues, hall layouts and seating, session by session.', rows: [['Seat plan', 'Ready', true], ['Front rows', 'Held', true], ['Evening session', 'Planning', false]] },
  { name: 'Accommodation', title: 'Guest rooms', line: 'Rooms, readiness checks and the officers assigned to each hotel.', rows: [['Room 1204', 'Ready', true], ['Room 1206', 'Ready', true], ['Room 1210', 'Checking', false]] },
  { name: 'Guest hospitality', title: 'Looking after guests', line: 'Plan the welcome, run the floor and keep what was learned.', rows: [['Welcome plan', 'Set', true], ['Host', 'Assigned', true], ['Notes', 'Open', false]] },
  { name: 'Media', title: 'Today’s coverage', line: 'Capture, edit and publish the moments that matter.', rows: [['Opening session', 'Published', true], ['Arrivals', 'Editing', false], ['Evening', 'Planned', false]] },
  { name: 'Sound & AV', title: 'Before the doors open', line: 'Equipment, readiness briefings and pre-event checklists.', rows: [['Microphones', 'Checked', true], ['Screens', 'Checked', true], ['Briefing', '6:30', false]] },
  { name: 'Dress & grooming', title: 'Outfit of the day', line: 'The day’s outfit, event dress codes and grooming standards.', rows: [['Outfit', 'Published', true], ['Dress code', 'Formal', true], ['Tomorrow', 'Draft', false]] },
  { name: 'Welfare', title: 'Meals for the team', line: 'Meal plans for every programme, and an alert when food is ready.', rows: [['Breakfast', 'Served', true], ['Lunch', 'Ready', true], ['Dinner', '7:00', false]] },
  { name: 'Training', title: 'Next session', line: 'The operating manual and every training session: topics, venues and speakers.', rows: [['Manual', 'Up to date', true], ['Topic', 'Set', true], ['Session', 'Saturday', false]] },
]

const ANSWERS = [
  ['What if there is no signal?', 'Keep working. Reports and updates are saved on your device and sent when you are back online.'],
  ['Who can see where I am?', 'Your team, and only while you have location sharing switched on. You turn it off the same way.'],
  ['Who can join?', 'Members of the Protocol team. Request access, and leadership approves each account.'],
  ['What happens after the programme?', 'Every duty officer files a report. Leadership sees them together, with a record of who changed what.'],
]

function detectDevice(): Device | null {
  const ua = navigator.userAgent
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  if (/Windows/.test(ua)) return 'windows'
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac'
  return null
}

const prefersStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The manual steps to show when a visitor picks a device they are not on. */
const STEPS_FOR: Record<Device, PWAPlatform> = { android: 'android', ios: 'ios', windows: 'desktop-chrome', mac: 'mac-safari' }

const THIS: Record<Device, string> = { android: 'Put it on this phone.', ios: 'Put it on this device.', windows: 'Put it on this PC.', mac: 'Put it on this Mac.' }

export function LandingPage({ androidUrl, iosUrl, windowsUrl, macUrl, version }: LandingPageProps) {
  const router = useRouter()
  const { isInstalled, install, platform } = usePWAInstall()
  const device = useBrowserSnapshot<Device | null>(detectDevice, null)
  const still = useBrowserSnapshot(prefersStill, false)
  const [steps, setSteps] = useState<PWAPlatform | null>(null)
  const [busy, setBusy] = useState<Device | 'hero' | 'web' | null>(null)
  const [unit, setUnit] = useState(0)
  const [alarmAt, setAlarmAt] = useState(0)
  const [paused, setPaused] = useState<boolean | null>(null)
  const [world, setWorld] = useState<'waiting' | 'on' | 'off'>('waiting')
  const pickerRef = useRef<HTMLDivElement>(null)
  const moving = !(paused ?? still)
  // TCNP is already installed here, though this visit is in a browser tab. The
  // browser will not offer to install it again, so the page offers to open it.
  const [hasApp, setHasApp] = useState(false)
  useEffect(() => {
    let live = true
    void isInstalledOnThisDevice().then(installed => { if (live && installed) setHasApp(true) })
    return () => { live = false }
  }, [])

  // Someone opening the installed app (Home Screen or native) is here to work,
  // not to read a brochure: take them straight to sign-in.
  useEffect(() => {
    if (isInstalled || isNativeShell() || isDesktopShell()) router.replace('/login')
  }, [isInstalled, router])

  // The app hides sideways overflow on the body, which would stop the captions
  // from pinning. Lift that while this page is open.
  useEffect(() => {
    document.documentElement.classList.add('landing-page')
    return () => document.documentElement.classList.remove('landing-page')
  }, [])

  const onReady = useCallback((ok: boolean) => setWorld(ok ? 'on' : 'off'), [])

  const native: Record<Device, string | null> = { android: androidUrl || null, ios: iosUrl || null, windows: windowsUrl || null, mac: macUrl || null }

  // On Android a phone that already has TCNP opens it: the download would swap an
  // app that alerts while closed for one that does not yet.
  const openHere = hasApp && (device === 'android' || !(device && native[device]))

  /** Install for the device the visitor is on; otherwise show that device's steps. */
  const get = async (target: Device, from: Device | 'hero') => {
    if (from === 'hero' && openHere) { router.push('/login'); return }
    const link = native[target]
    // The Android file does not alert while the app is closed. The downloads say
    // so, beside the web app that does, so the first tap leads there.
    if (from === 'hero' && target === 'android' && link) { document.getElementById('download')?.scrollIntoView(); return }
    if (link) { window.location.assign(link); return }
    if (target !== device) { setSteps(STEPS_FOR[target]); return }
    if (hasApp) { router.push('/login'); return }
    setBusy(from)
    try {
      if (await install() === 'show-instructions') setSteps(platform ?? STEPS_FOR[target])
    } finally { setBusy(null) }
  }

  /**
   * The web app (PWA) is always on offer, whatever native downloads exist: it
   * needs no store, works on every device, and is what officers already use.
   */
  const installWeb = async () => {
    if (hasApp) { router.push('/login'); return }
    setBusy('web')
    try {
      if (await install() === 'show-instructions') setSteps(platform ?? (device ? STEPS_FOR[device] : 'desktop-other'))
    } finally { setBusy(null) }
  }

  const heroLabel = openHere ? 'Open TCNP'
    : device === 'android' ? (native.android ? 'Get it for Android' : 'Install on Android')
    : device === 'ios' ? (native.ios ? 'Get it for iPhone' : 'Install on iPhone')
    : device === 'windows' ? (native.windows ? 'Download for Windows' : 'Install on Windows')
    : device === 'mac' ? (native.mac ? 'Download for Mac' : 'Install on Mac')
    : 'Get the app'

  const downloads: { id: Device; name: string; icon: ReactNode; line: string; action: string; note?: string }[] = [
    {
      id: 'android', name: 'Android', icon: <Smartphone aria-hidden="true" />,
      line: native.android ? 'The full app. Shares your location even with the phone locked.' : 'Installs from Chrome in one tap. The full app with locked-screen tracking is on its way.',
      action: native.android ? 'Download .apk' : 'Install',
      // The app comes from this site, not Google Play, so Android asks first.
      // Alerts with the app closed are not built into it yet, and saying so
      // here stops an officer swapping the web app for it and missing them.
      note: native.android ? 'Open the downloaded file and, when Android asks, allow your browser to install apps. Alerts while the app is closed are coming in an update; keep the web app too if you rely on them.' : undefined,
    },
    {
      id: 'ios', name: 'iPhone and iPad', icon: <TabletSmartphone aria-hidden="true" />,
      line: native.ios ? 'The full app. Shares your location even with the phone locked.' : 'Add it to your Home Screen from Safari. The App Store app is on its way.',
      action: native.ios ? 'Open in App Store' : 'Show me how',
    },
    {
      id: 'windows', name: 'Windows', icon: <Monitor aria-hidden="true" />,
      line: native.windows ? 'Run the installer and TCNP is in your Start menu, with its own window and alerts.' : 'Installs from Edge or Chrome with its own window, taskbar icon and alerts.',
      action: native.windows ? 'Download installer' : 'Install',
      // The installer is not yet signed with a paid certificate, so Windows asks first.
      note: native.windows ? 'If Windows shows “Windows protected your PC”, choose More info, then Run anyway.' : undefined,
    },
    {
      id: 'mac', name: 'Mac', icon: <Laptop aria-hidden="true" />,
      line: native.mac ? 'Open the download and drag TCNP into Applications.' : 'Installs from Chrome, Edge or Safari and lives in your Dock.',
      action: native.mac ? 'Download for Mac' : 'Install',
    },
  ]
  const mine = downloads.find(item => item.id === device)
  const onComputer = device === 'windows' || device === 'mac'

  /** The main button. In the downloads themselves it fetches the file, whatever the device. */
  const primary = (from: 'hero' | 'downloads') => {
    const key = from === 'downloads' && device && !openHere ? device : 'hero'
    return (
      <button type="button" onClick={() => void get(device ?? 'windows', key)} disabled={busy === key} className="landing-go">
        {openHere ? <ArrowRight aria-hidden="true" /> : <Download aria-hidden="true" />}
        {busy === key ? 'Opening…' : key === 'android' && native.android ? 'Download for Android' : heroLabel}
      </button>
    )
  }

  /** A still picture of a scene, for browsers that cannot draw the model. */
  const picture = (index: number) => world === 'off' && (
    <picture>
      <source media="(min-aspect-ratio: 1/1) and (min-width: 700px)" srcSet={`/noprecache/site/wide-${index}.webp`} />
      <img src={`/noprecache/site/tall-${index}.webp`} alt="" loading="lazy" decoding="async" className="landing-still" />
    </picture>
  )

  return (
    <div className="landing" data-world={world} data-tone="day" data-ground="film">
      <a href="#download" className="landing-skip">Skip to downloads</a>

      <header className="landing-bar">
        <Link href="/" className="landing-brand">
          <Image src="/icon-192.png" alt="" width={40} height={40} priority />
          <span>TCNP Central</span>
        </Link>
        <nav aria-label="Main">
          <a href="#units">Units</a>
          <Link href="/login">Sign in</Link>
          <a href="#download" className="landing-bar-get">Get the app</a>
        </nav>
      </header>

      <WorldStage unit={unit} units={UNITS} alarmAt={alarmAt} moving={moving} onReady={onReady} />

      <main>
        {/* ── The film: one programme day ──────────────────────── */}
        <section data-scene="0" className="landing-scene landing-hero">
          <div className="landing-frame">
            <picture>
              <source media="(min-aspect-ratio: 1/1) and (min-width: 700px)" srcSet="/noprecache/site/wide-0.webp" />
              <img src="/noprecache/site/tall-0.webp" alt="A miniature city in orange: a white jet comes in to land while five black cars and a welcome team wait beside the runway." fetchPriority="high" className="landing-still" />
            </picture>
            <div className="landing-words">
              <h1>Make it look effortless.</h1>
              <p>TCNP Central runs the programme day for The Covenant Nation Protocol team: flights, cars, rooms, seats and reports.</p>
              <div className="landing-actions">
                {primary('hero')}
                <Link href="/login" className="landing-quiet">Sign in</Link>
              </div>
              <p className="landing-small">
                {hasApp ? 'TCNP is already installed on this device.' : <>New to the team? <Link href="/login?mode=signup">Request access</Link></>}
              </p>
            </div>
          </div>
        </section>

        <section data-scene="1" className="landing-scene">
          <div className="landing-frame">
            {picture(1)}
            <div className="landing-words">
              <h2>Ready before the wheels touch down.</h2>
              <p>Every guest’s flight is watched live, so the cars and the welcome are in place when the door opens.</p>
            </div>
          </div>
        </section>

        <section data-scene="2" className="landing-scene">
          <div className="landing-frame">
            {picture(2)}
            <div className="landing-words">
              <h2>Every car on one live map.</h2>
              <p>Officers and vehicles show where they are, and each stop is marked off as it happens.</p>
              <ol className="landing-steps">
                {['Landed', 'Collected', 'On the way', 'Arrived'].map((step, index) => <li key={step} data-step data-done={index < 3}>{step}</li>)}
              </ol>
            </div>
          </div>
        </section>

        <section data-scene="3" className="landing-scene">
          <div className="landing-frame">
            {picture(3)}
            <div className="landing-words">
              <h2>The room is ready first.</h2>
              <p>Rooms, readiness checks and the day’s meals are settled while the guest is still on the road.</p>
            </div>
          </div>
        </section>

        <section data-scene="4" className="landing-scene landing-late">
          <div className="landing-frame">
            {picture(4)}
            <div className="landing-words">
              <h2>Every seat is settled.</h2>
              <p>Hall layouts and seating are planned session by session, long before the doors open.</p>
            </div>
          </div>
        </section>

        <section data-scene="5" className="landing-scene landing-late">
          <div className="landing-frame">
            {picture(5)}
            <div className="landing-words">
              <h2>If it goes wrong, hold.</h2>
              <p>An officer in trouble holds one button for a second and a half, and the alarm goes out to the team.</p>
              <HoldToCall onCall={() => setAlarmAt(performance.now())} />
            </div>
          </div>
        </section>

        {/* ── The city becomes the app ─────────────────────────── */}
        <section id="units" className="landing-units">
          <div className="landing-slot" data-slot="phone">
            {world === 'off' && (
              // eslint-disable-next-line @next/next/no-img-element -- fixed-size still, already compressed
              <img src="/noprecache/site/phone.webp" alt="" loading="lazy" decoding="async" />
            )}
          </div>
          <div className="landing-pick">
            <h2>All of it, in your pocket.</h2>
            <p id="pick-label">Pick your unit and see what it opens.</p>
            <div ref={pickerRef} role="group" aria-labelledby="pick-label" className="landing-picker">
              {UNITS.map((item, index) => (
                <button key={item.name} type="button" aria-pressed={unit === index} onClick={event => {
                  setUnit(index)
                  const row = pickerRef.current, chip = event.currentTarget
                  if (row && row.scrollWidth > row.clientWidth) row.scrollTo({ left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2, behavior: moving ? 'smooth' : 'auto' })
                }}>{item.name}</button>
              ))}
            </div>
            <p className="landing-unit-line" aria-live="polite"><strong>{UNITS[unit].name}.</strong> {UNITS[unit].line}</p>
          </div>
        </section>

        {/* ── Downloads ────────────────────────────────────────── */}
        <div data-slot="cover" className="landing-paper">
          <section id="download" className="landing-download" aria-labelledby="download-title">
            <div className="landing-mine">
              <h2 id="download-title">{device ? THIS[device] : 'Put it on your device.'}</h2>
              <p>It takes under a minute. Sign in with the account you already have.</p>
              {primary('downloads')}
              {mine?.note && <p className="landing-note">{mine.note}</p>}
            </div>
            {onComputer && (
              <figure className="landing-code">
                <svg viewBox={`-2 -2 ${QR_SIZE + 4} ${QR_SIZE + 4}`} role="img" aria-label="QR code that opens this page on a phone" shapeRendering="crispEdges"><path d={QR_PATH} fill="currentColor" /></svg>
                <figcaption>Scan it to put TCNP on your phone too.</figcaption>
              </figure>
            )}
            <ul className="landing-devices">
              {downloads.map(item => {
                const installed = item.id === device && hasApp && !native[item.id]
                return (
                  <li key={item.id} data-mine={item.id === device}>
                    {item.icon}
                    <div>
                      <h3>{item.name}</h3>
                      <p>{item.line}</p>
                      {item.note && item.id !== device && <p className="landing-note">{item.note}</p>}
                    </div>
                    <button type="button" onClick={() => void get(item.id, item.id)} disabled={busy === item.id} aria-label={`${installed ? 'Open TCNP' : item.action}: ${item.name}`}>
                      {busy === item.id ? 'Opening…' : installed ? 'Open TCNP' : item.action}
                    </button>
                  </li>
                )
              })}
              {/* The web app: an option that never goes away */}
              <li id="web-app">
                <Globe aria-hidden="true" />
                <div>
                  <h3>Web app</h3>
                  <p>Works on every device, with nothing to download. It installs from your browser and keeps itself up to date.</p>
                </div>
                <span className="landing-pair">
                  <button type="button" onClick={() => void installWeb()} disabled={busy === 'web'}>
                    {busy === 'web' ? 'Opening…' : hasApp ? 'Open TCNP' : 'Install web app'}
                  </button>
                  <Link href="/login">Open in browser</Link>
                </span>
              </li>
            </ul>
          </section>

          <section className="landing-answers" aria-labelledby="answers-title">
            <h2 id="answers-title">Good to know</h2>
            <dl>{ANSWERS.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
          </section>
        </div>

        {/* ── First light again ────────────────────────────────── */}
        <section data-slot="closing" className="landing-closing">
          {picture(6)}
          <div className="landing-words">
            <h2>See you on duty.</h2>
            <div className="landing-actions">
              {primary('hero')}
              <Link href="/login" className="landing-quiet">Sign in</Link>
            </div>
          </div>
          <footer>
            <p>© {new Date().getFullYear()} The Covenant Nation Protocol</p>
            <p>Version {version}</p>
          </footer>
        </section>
      </main>

      {world === 'on' && (
        <button type="button" className="landing-pause" onClick={() => setPaused(moving)} aria-label={moving ? 'Pause motion' : 'Play motion'}>
          {moving ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </button>
      )}

      {steps && <PWAInstallModal platform={steps} onClose={() => setSteps(null)} />}
    </div>
  )
}
