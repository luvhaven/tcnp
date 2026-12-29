'use client'

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowRight, BellRing, Calendar, Camera, Car, CheckCircle2, ClipboardCheck, Download, FileText, Globe, GraduationCap, Home, Hotel, Landmark, Laptop, LockKeyhole,
  MapPinned, MessageCircle, Monitor, Plane, Radar, Radio, Route, ShieldCheck, Shirt, Siren, Smartphone, TabletSmartphone, UserCheck, Users, UtensilsCrossed, Volume2, WifiOff,
} from 'lucide-react'
import { PlatformMockup } from '@/components/landing/PlatformMockup'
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
 * The unit workspaces, in sidebar order (components/layout/nav-config.ts).
 * This page is public, so each unit goes by what it does: never by its
 * codename, and no call signs anywhere on the page.
 */
const UNITS: { name: string; line: string; icon: ReactNode }[] = [
  { name: 'Airport', line: 'Airport reception and live flight watch for every guest arrival.', icon: <Plane className="h-6 w-6" /> },
  { name: 'Transport', line: 'Vehicles, assigned drivers and safety checks before every move.', icon: <Car className="h-6 w-6" /> },
  { name: 'Venues & seating', line: 'Venues, hall layouts and seat arrangements, session by session.', icon: <Landmark className="h-6 w-6" /> },
  { name: 'Accommodation', line: 'Guest rooms, readiness checks and the officers assigned to each hotel.', icon: <Hotel className="h-6 w-6" /> },
  { name: 'Guest hospitality', line: 'Plan the programme, run the floor and keep what was learned.', icon: <Home className="h-6 w-6" /> },
  { name: 'Media', line: 'Capture, edit and publish the moments that matter, from lens to post.', icon: <Camera className="h-6 w-6" /> },
  { name: 'Sound & AV', line: 'Sound and multimedia equipment, readiness briefings and pre-event checklists.', icon: <Volume2 className="h-6 w-6" /> },
  { name: 'Dress & grooming', line: 'Outfit of the day, event dress codes and grooming standards.', icon: <Shirt className="h-6 w-6" /> },
  { name: 'Welfare', line: 'Meal plans for every programme, and an alert when food is ready.', icon: <UtensilsCrossed className="h-6 w-6" /> },
  { name: 'Training', line: 'The operating manual and every training session: topics, venues and speakers.', icon: <GraduationCap className="h-6 w-6" /> },
]

const MARQUEE = ['Leadership', ...UNITS.map(unit => unit.name)]

/** Generic movement checkpoints for the illustrations (not the real call signs). */
const CHECKPOINTS = ['Landed', 'Collected', 'En route', 'Arrived']

function detectDevice(): Device | null {
  const ua = navigator.userAgent
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  if (/Windows/.test(ua)) return 'windows'
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac'
  return null
}

/** The manual steps to show when a visitor picks a device they are not on. */
const STEPS_FOR: Record<Device, PWAPlatform> = { android: 'android', ios: 'ios', windows: 'desktop-chrome', mac: 'mac-safari' }

const TAG = 'rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-white/75'

export function LandingPage({ androidUrl, iosUrl, windowsUrl, macUrl, version }: LandingPageProps) {
  const router = useRouter()
  const rootRef = useRef<HTMLDivElement>(null)
  const { isInstalled, install, platform } = usePWAInstall()
  const device = useBrowserSnapshot<Device | null>(detectDevice, null)
  const [steps, setSteps] = useState<PWAPlatform | null>(null)
  const [busy, setBusy] = useState<Device | 'hero' | 'web' | null>(null)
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

  // Sections rise into view as they are scrolled to. Without JavaScript, or
  // with reduced motion, everything is simply shown.
  useEffect(() => {
    const root = rootRef.current
    if (!root || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    root.classList.add('landing-js')
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.classList.add('is-in')
        observer.unobserve(entry.target)
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.1 })
    root.querySelectorAll('[data-reveal]').forEach(element => observer.observe(element))
    return () => observer.disconnect()
  }, [])

  const native: Record<Device, string | null> = { android: androidUrl || null, ios: iosUrl || null, windows: windowsUrl || null, mac: macUrl || null }

  // On Android a phone that already has TCNP opens it: the download would swap an
  // app that alerts while closed for one that does not yet.
  const openHere = hasApp && (device === 'android' || !(device && native[device]))

  /** Install for the device the visitor is on; otherwise show that device's steps. */
  const get = async (target: Device, from: Device | 'hero') => {
    if (from === 'hero' && openHere) { router.push('/login'); return }
    const link = native[target]
    // The Android file does not alert while the app is closed. The card says so,
    // beside the web app that does, so the first tap leads there.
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

  const downloads: { id: Device; name: string; icon: ReactNode; line: string; action: string; tag: string; note?: string }[] = [
    {
      id: 'android', name: 'Android', icon: <Smartphone className="h-7 w-7" />,
      line: native.android ? 'The full app. Shares your location even with the phone locked.' : 'Installs from Chrome in one tap. The full app with locked-screen tracking is on its way.',
      action: native.android ? 'Download .apk' : 'Install', tag: native.android ? 'Native app' : 'Available now',
      // The app comes from this site, not Google Play, so Android asks first.
      // Alerts with the app closed are not built into it yet, and saying so
      // here stops an officer swapping the web app for it and missing them.
      note: native.android ? 'Open the downloaded file and, when Android asks, allow your browser to install apps. Alerts while the app is closed are coming in an update; keep the web app too if you rely on them.' : undefined,
    },
    {
      id: 'ios', name: 'iPhone & iPad', icon: <TabletSmartphone className="h-7 w-7" />,
      line: native.ios ? 'The full app. Shares your location even with the phone locked.' : 'Add it to your Home Screen from Safari. The full App Store app is on its way.',
      action: native.ios ? 'Open in App Store' : 'Show me how', tag: native.ios ? 'Native app' : 'Available now',
    },
    {
      id: 'windows', name: 'Windows', icon: <Monitor className="h-7 w-7" />,
      line: native.windows ? 'A real Windows program. Run the installer and TCNP is in your Start menu, with its own window and alerts.' : 'Installs from Edge or Chrome with its own window, taskbar icon and alerts.',
      action: native.windows ? 'Download installer' : 'Install', tag: native.windows ? 'Desktop app' : 'Available now',
      // The installer is not yet signed with a paid certificate, so Windows asks first.
      note: native.windows ? 'If Windows shows “Windows protected your PC”, choose More info, then Run anyway.' : undefined,
    },
    {
      id: 'mac', name: 'Mac', icon: <Laptop className="h-7 w-7" />,
      line: native.mac ? 'A real Mac app. Open the download and drag TCNP into Applications.' : 'Installs from Chrome, Edge or Safari and lives in your Dock.',
      action: native.mac ? 'Download for Mac' : 'Install', tag: native.mac ? 'Desktop app' : 'Available now',
    },
  ]

  return (
    <div ref={rootRef} className="landing min-h-dvh">
      {/* ── Navigation ─────────────────────────────────────────── */}
      <header className="absolute inset-x-0 top-0 z-30">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8" aria-label="Main">
          <Link href="/" className="flex items-center gap-3 rounded-lg">
            <Image src="/icon-192.png" alt="" width={44} height={44} className="h-11 w-11 drop-shadow-[0_4px_18px_rgba(0,0,0,0.6)]" priority />
            <span className="leading-tight">
              <span className="block text-base font-bold tracking-tight">TCN Protocol</span>
              <span className="block text-[11px] font-medium uppercase tracking-[0.2em] text-white/60">Central</span>
            </span>
          </Link>
          <div className="flex items-center gap-1 sm:gap-2">
            <a href="#platform" className="hidden rounded-full px-4 py-2 text-sm font-medium text-white/75 hover:text-white md:block">Platform</a>
            <a href="#units" className="hidden rounded-full px-4 py-2 text-sm font-medium text-white/75 hover:text-white md:block">Units</a>
            <a href="#download" className="hidden rounded-full px-4 py-2 text-sm font-medium text-white/75 hover:text-white sm:block">Download</a>
            <Link href="/login" className="landing-ghost ml-1 rounded-full large-text:shrink-0 large-text:whitespace-nowrap px-5 py-2.5 text-sm font-semibold">Sign in</Link>
          </div>
        </nav>
      </header>

      <main>
        {/* ── Hero ─────────────────────────────────────────────── */}
        <section className="relative isolate flex min-h-[100svh] items-center overflow-hidden pb-28 pt-28 lg:pb-20">
          <div className="absolute inset-0 -z-10">
            <Image src="/tcnp_cinematic_bg.png" alt="" fill priority sizes="100vw" className="landing-hero-image object-cover object-[62%_center] saturate-[0.85]" />
            <div className="landing-aurora absolute inset-0" />
            <div className="absolute inset-0 bg-[linear-gradient(100deg,rgba(5,7,12,0.95)_0%,rgba(5,7,12,0.8)_40%,rgba(5,7,12,0.45)_72%,rgba(5,7,12,0.6)_100%)]" />
            <div className="landing-grid absolute inset-0" />
            <div className="absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-[#05070c] to-transparent" />
          </div>

          <div className="mx-auto grid w-full max-w-7xl items-center gap-16 px-5 sm:px-8 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12">
            <div>
              <p className="landing-rise inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-semibold backdrop-blur">
                <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ffb347] opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-[#ffb347]" /></span>
                The Covenant Nation Protocol team
              </p>
              <h1 className="landing-rise landing-rise-2 mt-6 text-[min(2.6rem,13vw)] font-extrabold leading-[1.02] tracking-tight sm:text-6xl xl:text-7xl">
                Every programme.
                <span className="block">Every unit.</span>
                <span className="landing-gradient-text block">One central app.</span>
              </h1>
              <p className="landing-rise landing-rise-3 mt-6 max-w-xl text-lg leading-relaxed text-white/75 sm:text-xl">
                TCNP Central is where the Protocol team plans each programme, runs every unit&apos;s work, keeps watch on live operations and files the reports after, on every device you carry.
              </p>
              <div className="landing-rise landing-rise-4 mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                <button type="button" onClick={() => void get(device ?? 'windows', 'hero')} disabled={busy === 'hero'} className="landing-cta inline-flex min-h-14 items-center justify-center gap-2.5 rounded-full px-8 text-base font-bold text-white disabled:opacity-70">
                  {openHere ? <ArrowRight className="h-5 w-5" aria-hidden="true" /> : <Download className="h-5 w-5" aria-hidden="true" />}
                  {busy === 'hero' ? 'Opening…' : heroLabel}
                </button>
                <Link href="/login" className="landing-ghost inline-flex min-h-14 items-center justify-center gap-2 rounded-full px-7 text-base font-semibold">
                  Sign in <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
              <p className="landing-rise landing-rise-4 mt-4 text-sm text-white/75">
                New to the team?{' '}
                <Link href="/login?mode=signup" className="inline-flex min-h-11 items-center font-semibold text-white underline underline-offset-4">Request access</Link>
              </p>
              <p className="landing-rise landing-rise-4 mt-2 flex items-center gap-2 text-sm text-white/70">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#ffb347]" aria-hidden="true" />
                {hasApp ? 'TCNP is already installed on this device. You can also open it from your apps.' : 'Members only. Every account is approved by leadership.'}
              </p>
            </div>
            <PlatformMockup className="landing-rise landing-rise-3 mx-auto w-full max-w-[640px] lg:mr-0" />
          </div>
        </section>

        {/* ── Units marquee ────────────────────────────────────── */}
        <section aria-label="Units" className="relative border-y border-white/10 bg-white/[0.02] py-5">
          <div className="flex overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]">
            <ul className="landing-marquee flex shrink-0 items-center gap-10 pr-10 text-sm font-semibold uppercase tracking-[0.22em] text-white/45">
              {[...MARQUEE, ...MARQUEE].map((unit, index) => (
                <li key={`${unit}-${index}`} aria-hidden={index >= MARQUEE.length} className="flex items-center gap-10 whitespace-nowrap">
                  {unit}<span className="h-1 w-1 rounded-full bg-[#f26522]" />
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Plan · Run · Review ──────────────────────────────── */}
        <section id="platform" className="relative mx-auto max-w-7xl scroll-mt-10 px-5 py-24 sm:px-8 sm:py-32">
          <div className="absolute left-1/2 top-16 -z-10 h-80 w-[48rem] max-w-full -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(242,101,34,0.12),transparent)] blur-2xl" />
          <div data-reveal className="mx-auto max-w-3xl text-center">
            <span className="landing-pill">More than journeys</span>
            <h2 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-6xl">From the first plan <span className="landing-gradient-text">to the final report.</span></h2>
            <p className="mx-auto mt-5 max-w-2xl text-lg text-white/65">It began as journey management. Today it runs the whole programme, before, during and after.</p>
          </div>

          <div className="mt-16 grid gap-5 lg:grid-cols-3">
            <Phase
              step="Plan" title="Build the programme" icon={<Calendar className="h-6 w-6" />} delay={0}
              points={['Programmes, schedules and rosters', 'Guest ministers, their needs and flights', 'Availability requests: see who is free, assign in one go', 'Every movement, with its duty officers']}
            >
              <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-4">
                <div className="flex items-center justify-between text-xs"><span className="font-semibold">Availability request</span><span className="text-white/50">Day 2</span></div>
                <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-white/10"><span className="w-[84%] bg-gradient-to-r from-[#f26522] to-[#ffb347]" /></div>
                <div className="mt-2 flex justify-between text-[11px] text-white/55"><span>38 available</span><span>4 away</span></div>
              </div>
            </Phase>
            <Phase
              step="Run" title="Run the day live" icon={<Radar className="h-6 w-6" />} delay={120}
              points={['Live map of officers and vehicles', 'Step-by-step progress on every movement', 'Distress alerts and incident reports', 'Chat rooms for every programme and team']}
            >
              <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-4">
                <div className="flex items-center justify-between text-xs"><span className="flex items-center gap-2 font-semibold"><span className="h-2 w-2 rounded-full bg-[#ffb347]" />Guest arrival</span><span className="font-bold text-[#ffb347]">8 min</span></div>
                <div className="mt-3 flex gap-1">
                  {CHECKPOINTS.map((step, index) => (
                    <span key={step} className={`flex-1 truncate rounded-full px-1 py-1 text-center text-[10px] font-semibold ${index < 2 ? 'bg-[#f26522] text-white' : 'bg-white/[0.08] text-white/45'}`}>{step}</span>
                  ))}
                </div>
              </div>
            </Phase>
            <Phase
              step="Review" title="Close it out properly" icon={<ClipboardCheck className="h-6 w-6" />} delay={240}
              points={['Post-event reports from every duty officer', 'An audit log of who changed what', 'Finance documents, private to leadership', 'Approvals for new members and programme additions']}
            >
              <ul className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.05] p-4">
                {[['Post-event report · Airport', true], ['Post-event report · Transport', true], ['Post-event report · Accommodation', false]].map(([label, done]) => (
                  <li key={label as string} className="flex items-center gap-2.5 text-xs">
                    <CheckCircle2 className={`h-4 w-4 ${done ? 'text-[#ffb347]' : 'text-white/25'}`} aria-hidden="true" />
                    <span className={done ? 'text-white/85' : 'text-white/45'}>{label}</span>
                  </li>
                ))}
              </ul>
            </Phase>
          </div>
        </section>

        {/* ── Units ────────────────────────────────────────────── */}
        <section id="units" className="relative scroll-mt-10 overflow-hidden border-y border-white/10 bg-[#070a11] py-24 sm:py-32">
          <div className="landing-grid absolute inset-0 -z-0 opacity-60" aria-hidden="true" />
          <div className="absolute -right-40 top-0 h-[34rem] w-[34rem] rounded-full bg-[radial-gradient(closest-side,rgba(242,101,34,0.16),transparent)] blur-2xl" aria-hidden="true" />
          <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
            <div data-reveal className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div className="max-w-2xl">
                <span className="landing-pill">Every unit</span>
                <h2 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-6xl">A workspace for <span className="landing-gradient-text">every unit.</span></h2>
              </div>
              <p className="max-w-md text-lg text-white/60">Each unit gets its own page, tools and chat. Officers see the units they belong to; leadership sees them all.</p>
            </div>

            <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* Leadership: the hub over every unit */}
              <article data-reveal className="landing-unit relative overflow-hidden rounded-3xl p-7 sm:col-span-2 lg:row-span-2">
                <div className="absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(242,101,34,0.35),transparent)]" aria-hidden="true" />
                <span className="landing-unit-icon"><Radar className="h-7 w-7" /></span>
                <p className="landing-unit-role mt-6 text-xs font-semibold uppercase tracking-[0.2em]">The whole picture</p>
                <h3 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">Leadership</h3>
                <p className="mt-3 max-w-md text-base leading-relaxed text-white/65">An operations monitor, live tracking and every movement in one view, with approvals, officers and the audit log close at hand.</p>
                <div className="relative mt-8 grid grid-cols-2 gap-3 large-text:max-sm:grid-cols-[repeat(auto-fit,minmax(min(100%,7.75rem),1fr))] sm:max-w-md">
                  {[['Operations monitor', 'All active work'], ['Live tracking', 'Officers & vehicles'], ['Movements', 'Step-by-step progress'], ['Approvals', 'Members & additions']].map(([title, body]) => (
                    <div key={title} className="rounded-2xl border border-white/10 bg-white/[0.05] p-3.5 backdrop-blur">
                      <p className="text-sm font-semibold">{title}</p>
                      <p className="text-xs text-white/50">{body}</p>
                    </div>
                  ))}
                </div>
              </article>

              {UNITS.map((unit, index) => (
                <article key={unit.name} data-reveal className="landing-unit relative overflow-hidden rounded-3xl p-6" style={{ '--d': `${(index % 4) * 70}ms` } as CSSProperties}>
                  <span className="landing-unit-icon">{unit.icon}</span>
                  <h3 className="mt-5 text-xl font-bold tracking-tight">{unit.name}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/60">{unit.line}</p>
                </article>
              ))}

              {/* Teams cut across the units and complete the grid */}
              <article data-reveal className="landing-unit relative overflow-hidden rounded-3xl p-6 sm:col-span-2" style={{ '--d': '140ms' } as CSSProperties}>
                <div className="flex h-full flex-col justify-between gap-6 sm:flex-row sm:items-center">
                  <div>
                    <p className="landing-unit-role text-[11px] font-semibold uppercase tracking-[0.18em]">Across every unit</p>
                    <h3 className="mt-1.5 text-xl font-bold tracking-tight">Teams with their own room</h3>
                    <p className="mt-2 max-w-xs text-sm leading-relaxed text-white/60">Every officer serves in a team with its own head and its own private chat.</p>
                  </div>
                  <div className="flex shrink-0 items-center">
                    {['bg-[#f26522]', 'bg-[#ff8a3d]', 'bg-[#ffb347]', 'bg-white/30', 'bg-white/15'].map((tone, index) => (
                      <span key={tone} className={`-ml-3 h-12 w-12 rounded-full border-[3px] border-[#0c1018] first:ml-0 ${tone}`} style={{ zIndex: 5 - index }} />
                    ))}
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* ── Built for the field ──────────────────────────────── */}
        <section className="mx-auto max-w-7xl px-5 py-24 sm:px-8 sm:py-32">
          <div data-reveal className="mx-auto max-w-3xl text-center">
            <span className="landing-pill">Built for the field</span>
            <h2 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-6xl">At the airport, in the hall, <span className="landing-gradient-text">in your pocket.</span></h2>
          </div>
          <div className="mt-14 grid gap-5 lg:grid-cols-6">
            <Tile className="lg:col-span-4" icon={<MapPinned className="h-5 w-5" />} title="Live operations on one map" body="Officers, vehicles and movements as they happen, from arrival to departure.">
              <MapStrip />
            </Tile>
            <Tile className="lg:col-span-2" icon={<BellRing className="h-5 w-5" />} title="Alerts that reach you" body="Assignments, availability requests and emergencies arrive on your lock screen.">
              <div className="mt-6 space-y-2.5">
                {[[<Siren key="i" className="h-4 w-4" />, 'Distress alert', 'An officer needs help now.', true], [<ClipboardCheck key="i" className="h-4 w-4" />, 'New duty assignment', 'Open My Operations to acknowledge.', false], [<UtensilsCrossed key="i" className="h-4 w-4" />, 'Food is ready', 'Welfare has called mealtime.', false]].map(([icon, title, body, urgent], index) => (
                  <div key={title as string} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] p-3" style={{ transform: `translateX(${index * 10}px)` }}>
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${urgent ? 'bg-[#f26522] text-white' : 'bg-white/10 text-[#ffb347]'}`}>{icon}</span>
                    <span className="min-w-0"><span className="block truncate text-sm font-semibold">{title}</span><span className="block truncate text-xs text-white/55">{body}</span></span>
                  </div>
                ))}
              </div>
            </Tile>
            <Tile className="lg:col-span-3" icon={<MessageCircle className="h-5 w-5" />} title="Every conversation in its place" body="Rooms for each programme, each guest and each team, so the right people are always in the loop.">
              <div className="mt-6 space-y-2.5">
                {[['Programme · Day 2', 'Briefing at 6:30, main gate.', false], ['You', 'Seat plan is live.', true], ['My team', 'Copy that, on our way.', false]].map(([room, line, mine]) => (
                  <div key={room as string} className={`flex ${mine ? 'justify-end' : ''}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 ${mine ? 'rounded-br-md bg-[#f26522]/90' : 'rounded-bl-md border border-white/10 bg-white/[0.06]'}`}>
                      <p className={`text-[11px] font-semibold ${mine ? 'text-white/85' : 'text-[#ffb347]'}`}>{room}</p>
                      <p className="text-sm">{line}</p>
                    </div>
                  </div>
                ))}
              </div>
            </Tile>
            <Tile className="lg:col-span-3" icon={<WifiOff className="h-5 w-5" />} title="Keeps working without signal" body="Reports and updates are saved on your device and sent the moment you are back online.">
              <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.05] p-4">
                <div className="flex items-center justify-between text-sm"><span className="font-semibold">Submission outbox</span><span className="rounded-full bg-[#f26522]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#ffb347]">2 waiting</span></div>
                <ul className="mt-3 space-y-2 text-xs text-white/60">
                  <li className="flex items-center justify-between"><span>Movement update</span><span className="text-[#ffb347]">Saved</span></li>
                  <li className="flex items-center justify-between"><span>Post-event report</span><span className="text-[#ffb347]">Saved</span></li>
                  <li className="flex items-center justify-between"><span>Arrival photo</span><span className="text-white/45">Sent</span></li>
                </ul>
              </div>
            </Tile>
            <Tile className="lg:col-span-2" icon={<Route className="h-5 w-5" />} title="Every movement, step by step" body="Each guest's movement passes clear checkpoints the whole team can follow.">
              <ol className="mt-6 space-y-3">
                {CHECKPOINTS.map((label, index) => (
                  <li key={label} className="flex items-center gap-3 text-sm font-medium">
                    <CheckCircle2 className={`h-5 w-5 ${index < 2 ? 'text-[#ffb347]' : 'text-white/20'}`} aria-hidden="true" />
                    <span className={index < 2 ? '' : 'text-white/45'}>{label}</span>
                  </li>
                ))}
              </ol>
            </Tile>
            <Tile className="lg:col-span-2" icon={<Users className="h-5 w-5" />} title="Everyone sees their part" body="Officers get their units and assignments. Heads run their unit. Leadership sees it all.">
              <div className="mt-6 space-y-2">
                {[['Officer', 'My units & duties', 'w-1/3'], ['Unit head', 'Their whole unit', 'w-2/3'], ['Leadership', 'Everything', 'w-full']].map(([role, scope, width]) => (
                  <div key={role}>
                    <div className="flex justify-between text-xs"><span className="font-semibold">{role}</span><span className="text-white/50">{scope}</span></div>
                    <div className="mt-1 h-1.5 rounded-full bg-white/10"><div className={`h-full rounded-full bg-gradient-to-r from-[#f26522] to-[#ffb347] ${width}`} /></div>
                  </div>
                ))}
              </div>
            </Tile>
            <Tile className="lg:col-span-2" icon={<LockKeyhole className="h-5 w-5" />} title="Private by design" body="Your location is shared only while you switch it on, and only with your team.">
              <div className="mt-6 flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.06] p-4">
                <span><span className="block text-sm font-semibold">Share my location</span><span className="block text-xs text-white/55">You are in control</span></span>
                <span className="flex h-7 w-12 items-center rounded-full bg-[#f26522] p-1"><span className="ml-auto h-5 w-5 rounded-full bg-white shadow" /></span>
              </div>
            </Tile>
          </div>

          {/* The rest of the toolkit, at a glance */}
          <ul data-reveal className="mt-10 flex flex-wrap justify-center gap-2.5">
            {[[<Siren key="i" className="h-4 w-4" />, 'Incident reports'], [<FileText key="i" className="h-4 w-4" />, 'Audit log'], [<UserCheck key="i" className="h-4 w-4" />, 'Member approvals'], [<ClipboardCheck key="i" className="h-4 w-4" />, 'Post-event reports'], [<GraduationCap key="i" className="h-4 w-4" />, 'Operating manual'], [<Calendar key="i" className="h-4 w-4" />, 'Training schedule']].map(([icon, label]) => (
              <li key={label as string} className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-medium text-white/70">
                <span className="text-[#ffb347]">{icon}</span>{label}
              </li>
            ))}
          </ul>
        </section>

        {/* ── Download ─────────────────────────────────────────── */}
        <section id="download" className="relative mx-auto max-w-7xl scroll-mt-10 px-5 pb-24 sm:px-8 sm:pb-32">
          <div className="absolute left-1/2 top-0 -z-10 h-72 w-[42rem] max-w-full -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(242,101,34,0.22),transparent)] blur-2xl" />
          <div data-reveal className="text-center">
            <span className="landing-pill">Download</span>
            <h2 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-5xl">Get TCNP Central on your device</h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-white/65">Pick yours. It takes under a minute, and you sign in with the account you already have.</p>
          </div>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {downloads.map(item => {
              const mine = item.id === device
              const installed = mine && hasApp && !native[item.id]
              return (
                <article key={item.id} className={`landing-card relative flex flex-col rounded-3xl p-6 ${mine ? 'ring-2 ring-[#f26522]' : ''}`}>
                  {mine && <span className="absolute -top-3 left-6 rounded-full bg-[#f26522] px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white">Your device</span>}
                  <div className="flex items-center justify-between">
                    <span className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-white/15 to-white/5 text-[#ffb347]">{item.icon}</span>
                    <span className={TAG}>{installed ? 'Installed' : item.tag}</span>
                  </div>
                  <h3 className="mt-5 text-xl font-bold">{item.name}</h3>
                  <p className="mt-2 flex-1 text-sm leading-relaxed text-white/60">{item.line}</p>
                  {item.note && <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs leading-relaxed text-white/80">{item.note}</p>}
                  <button type="button" onClick={() => void get(item.id, item.id)} disabled={busy === item.id} className={`mt-6 inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold disabled:opacity-70 ${mine ? 'landing-cta text-white' : 'landing-ghost'}`}>
                    {installed ? <ArrowRight className="h-4 w-4" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                    {busy === item.id ? 'Opening…' : installed ? 'Open TCNP' : item.action}
                  </button>
                </article>
              )
            })}
          </div>

          {/* The web app: a fifth option that never goes away */}
          <article id="web-app" className="landing-card mt-5 flex flex-col gap-6 rounded-3xl p-6 sm:p-7 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-5">
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-white/15 to-white/5 text-[#ffb347]"><Globe className="h-7 w-7" aria-hidden="true" /></span>
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="text-xl font-bold">Web app</h3>
                  <span className={TAG}>{hasApp ? 'Installed on this device' : 'Works on every device'}</span>
                </div>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/60">
                  No store and nothing to download. Install TCNP straight from your browser and it opens like any other app, with its own icon, and keeps itself up to date. Or just open it and sign in.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
              <button type="button" onClick={() => void installWeb()} disabled={busy === 'web'} className="landing-cta inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-bold text-white disabled:opacity-70">
                {hasApp ? <ArrowRight className="h-4 w-4" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                {busy === 'web' ? 'Opening…' : hasApp ? 'Open TCNP' : 'Install web app'}
              </button>
              <Link href="/login" className="landing-ghost inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold">
                Open in browser <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </article>
        </section>

        {/* ── Closing call ─────────────────────────────────────── */}
        <section className="relative isolate mx-5 mb-16 overflow-hidden rounded-[2.5rem] border border-white/10 sm:mx-8 lg:mx-auto lg:max-w-7xl">
          <div className="absolute inset-0 -z-10">
            <Image src="/tcnp_cinematic_bg.png" alt="" fill sizes="100vw" className="object-cover object-[50%_70%] opacity-55 blur-[2px] saturate-[0.85]" />
            <div className="landing-aurora absolute inset-0 opacity-70" />
            <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(5,7,12,0.55),rgba(5,7,12,0.92))]" />
          </div>
          <div data-reveal className="px-6 py-16 text-center sm:py-24">
            <Radio className="mx-auto h-9 w-9 text-[#ffb347]" aria-hidden="true" />
            <h2 className="mx-auto mt-5 max-w-3xl text-4xl font-extrabold tracking-tight sm:text-6xl">Plan it. Run it. <span className="landing-gradient-text">Report it.</span></h2>
            <p className="mx-auto mt-4 max-w-lg text-lg text-white/65">The whole Protocol team, working from one app.</p>
            <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <a href="#download" className="landing-cta inline-flex min-h-14 items-center justify-center gap-2.5 rounded-full px-8 text-base font-bold text-white"><Download className="h-5 w-5" aria-hidden="true" />Get the app</a>
              <Link href="/login" className="landing-ghost inline-flex min-h-14 items-center justify-center rounded-full px-7 text-base font-semibold">Sign in</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-5 py-8 text-sm text-white/50 sm:flex-row sm:px-8">
          <p className="flex items-center gap-3"><Image src="/icon-192.png" alt="" width={28} height={28} className="h-7 w-7" />© {new Date().getFullYear()} The Covenant Nation Protocol</p>
          <p className="flex flex-wrap items-center justify-center gap-5"><a href="#platform" className="hover:text-white">Platform</a><a href="#units" className="hover:text-white">Units</a><a href="#download" className="hover:text-white">Download</a><Link href="/login" className="hover:text-white">Sign in</Link><span>Version {version}</span></p>
        </div>
      </footer>

      {steps && <PWAInstallModal platform={steps} onClose={() => setSteps(null)} />}
    </div>
  )
}

/** One stage of a programme (plan, run, review) with a small slice of the app. */
function Phase({ step, title, icon, delay, points, children }: { step: string; title: string; icon: ReactNode; delay: number; points: string[]; children: ReactNode }) {
  return (
    <article data-reveal className="landing-unit relative flex flex-col rounded-3xl p-7" style={{ '--d': `${delay}ms` } as CSSProperties}>
      <div className="flex items-center gap-4">
        <span className="landing-unit-icon">{icon}</span>
        <span className="landing-unit-role text-sm font-bold uppercase tracking-[0.2em]">{step}</span>
      </div>
      <h3 className="mt-6 text-2xl font-bold tracking-tight">{title}</h3>
      <ul className="mt-4 flex-1 space-y-2.5">
        {points.map(point => (
          <li key={point} className="flex gap-2.5 text-[15px] leading-snug text-white/70">
            <CheckCircle2 className="landing-unit-role mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{point}
          </li>
        ))}
      </ul>
      <div className="mt-7">{children}</div>
    </article>
  )
}

function Tile({ icon, title, body, className = '', children }: { icon: ReactNode; title: string; body: string; className?: string; children: ReactNode }) {
  return (
    <article data-reveal className={`landing-card overflow-hidden rounded-3xl p-7 ${className}`}>
      <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#f26522]/15 text-[#ffb347]">{icon}</span>
      <h3 className="mt-5 text-2xl font-bold tracking-tight">{title}</h3>
      <p className="mt-2 max-w-md text-[15px] leading-relaxed text-white/60">{body}</p>
      {children}
    </article>
  )
}

/** A wide strip of live map for the tracking tile. */
function MapStrip() {
  const route = 'M-10 150 C 90 150, 120 60, 230 78 S 380 170, 470 110 S 620 40, 760 70'
  return (
    <div className="relative -mx-7 -mb-7 mt-7 h-56 overflow-hidden border-t border-white/10" aria-hidden="true">
      <svg viewBox="0 0 750 220" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
        <defs>
          <linearGradient id="ls-route" x1="0" x2="1"><stop offset="0" stopColor="#f26522" /><stop offset="1" stopColor="#ffb347" /></linearGradient>
          <radialGradient id="ls-glow"><stop offset="0" stopColor="#f26522" stopOpacity="0.55" /><stop offset="1" stopColor="#f26522" stopOpacity="0" /></radialGradient>
        </defs>
        <rect width="750" height="220" fill="#0d1524" />
        <g fill="#131d30">
          {[[10, 12, 120, 70], [150, -10, 110, 60], [280, 14, 150, 52], [450, -6, 120, 70], [590, 16, 170, 60], [-10, 100, 90, 130], [100, 118, 130, 110], [250, 100, 110, 60], [380, 130, 150, 100], [550, 100, 90, 130], [660, 112, 100, 120], [250, 176, 110, 60]].map(([x, y, w, h]) => (
            <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx="8" />
          ))}
        </g>
        <path d={route} fill="none" stroke="#f26522" strokeOpacity="0.16" strokeWidth="12" strokeLinecap="round" />
        <path d={route} fill="none" stroke="url(#ls-route)" strokeWidth="3.5" strokeLinecap="round" className="landing-route" />
        {[[160, 44], [330, 150], [520, 70], [640, 150], [80, 190]].map(([cx, cy]) => (
          <g key={`${cx}-${cy}`}>
            <circle cx={cx} cy={cy} r="7" fill="#ffffff" opacity="0.25" className="landing-ping" />
            <circle cx={cx} cy={cy} r="5" fill="#e2e8f0" stroke="#0d1524" strokeWidth="2" />
          </g>
        ))}
        <g className="landing-travel" style={{ offsetPath: `path('${route}')`, offsetRotate: '0deg' }}>
          <circle r="20" fill="url(#ls-glow)" />
          <circle r="8" fill="#f26522" stroke="#fff" strokeWidth="3" />
        </g>
      </svg>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-[#0a0f18] to-transparent" />
    </div>
  )
}
