'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Image, { getImageProps } from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Download } from 'lucide-react'
import { CONVOY, CONVOY_TALL } from '@/components/landing/PublicSheet'
import { PWAInstallModal } from '@/components/pwa/PWAInstallModal'
import { Button } from '@/components/ui/button'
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
 * What the app does, in the order of a programme. This page is public: no unit
 * names and no call signs anywhere on it.
 */
const STAGES: { title: string; points: string[] }[] = [
  { title: 'Plan the programme', points: ['Programmes, schedules and rosters', 'Guest ministers, their needs and flights', 'Availability requests: see who is free, assign in one go', 'Every movement, with its duty officers'] },
  { title: 'Run the day', points: ['A live map of officers and vehicles', 'Step-by-step progress on every movement', 'Distress alerts and incident reports', 'Chat for every programme and team'] },
  { title: 'Report after it', points: ['A report from every duty officer', 'A record of who changed what', 'Finance documents, private to leadership', 'Approvals for new members'] },
]

const PROMISES: { title: string; body: string }[] = [
  { title: 'Works without signal', body: 'Reports and updates are saved on your device and sent when you are back online.' },
  { title: 'Reaches you', body: 'Assignments, requests and emergencies arrive on your lock screen.' },
  { title: 'Private', body: 'Your location is shared only while you switch it on, and only with your team.' },
]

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

export function LandingPage({ androidUrl, iosUrl, windowsUrl, macUrl, version }: LandingPageProps) {
  const router = useRouter()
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

  const heroLabel = openHere ? 'Open TCNP' : 'Get the app'

  const downloads: { id: Device; name: string; line: string; action: string; note?: string }[] = [
    {
      id: 'android', name: 'Android',
      line: native.android ? 'The full app. Shares your location even with the phone locked.' : 'Installs from Chrome in one tap. The full app with locked-screen tracking is on its way.',
      action: native.android ? 'Download .apk' : 'Install',
      // The app comes from this site, not Google Play, so Android asks first.
      // Alerts with the app closed are not built into it yet, and saying so
      // here stops an officer swapping the web app for it and missing them.
      note: native.android ? 'Open the downloaded file and, when Android asks, allow your browser to install apps. Alerts while the app is closed are coming in an update; keep the web app too if you rely on them.' : undefined,
    },
    {
      id: 'ios', name: 'iPhone and iPad',
      line: native.ios ? 'The full app. Shares your location even with the phone locked.' : 'Add it to your Home Screen from Safari. The full App Store app is on its way.',
      action: native.ios ? 'Open in App Store' : 'Show me how',
    },
    {
      id: 'windows', name: 'Windows',
      line: native.windows ? 'Run the installer and TCNP is in your Start menu, with its own window and alerts.' : 'Installs from Edge or Chrome with its own window, taskbar icon and alerts.',
      action: native.windows ? 'Download installer' : 'Install',
      // The installer is not yet signed with a paid certificate, so Windows asks first.
      note: native.windows ? 'If Windows shows “Windows protected your PC”, choose More info, then Run anyway.' : undefined,
    },
    {
      id: 'mac', name: 'Mac',
      line: native.mac ? 'Open the download and drag TCNP into Applications.' : 'Installs from Chrome, Edge or Safari and lives in your Dock.',
      action: native.mac ? 'Download for Mac' : 'Install',
    },
  ]
  // The visitor's own device first.
  const offered = [...downloads.filter(item => item.id === device), ...downloads.filter(item => item.id !== device)]

  return (
    <div className="hood dark min-h-[var(--app-h)] bg-hood text-hood-foreground">
      <main>
        {/* The first screen: the picture edge to edge, the headline in its sky, and the
            line along the black strip under it, into the button. svh keeps it still
            while the browser's own bars come and go. */}
        <section className="flex min-h-[100vh] flex-col supports-[height:100svh]:min-h-[100svh]">
          <div className="relative flex flex-1 flex-col overflow-hidden nav:min-h-[30rem]">
            <header className="relative z-10 flex items-center gap-2 pb-0.5 pl-3.5 pr-4 pt-[calc(var(--safe-top)+0.375rem)] nav:gap-3 nav:pl-[3.25rem] nav:pt-5">
              <Image src="/icon-192.png" alt="" width={60} height={60} loading="eager" className="crest h-[52px] w-[52px] nav:h-[60px] nav:w-[60px]" />
              <p className="text-[1.125rem] font-extrabold leading-6 nav:text-[1.25rem]">TCN Protocol</p>
            </header>
            <h1 className="relative z-10 mt-3 px-5 text-[length:min(3.0625rem,12.5vw)] font-extrabold leading-[1.02] tracking-[-0.03em] [text-wrap:wrap] nav:mt-5 nav:px-14 nav:text-[length:clamp(2.5rem,4.58vw,5.5rem)] nav:leading-[1.03] max-nav:[@media(max-height:749px)]:text-[length:min(2.75rem,12.5vw)]">
              Every guest,<br className="nav:hidden" /> met<br className="hidden nav:inline" /> and moved<br className="nav:hidden" /> on time.
            </h1>
            {/* On a phone the picture hangs from the headline, so its horizon stays under the last
                line on every size of screen: a short one loses wet tarmac at the foot, never the convoy. */}
            <div className="relative min-h-[64vw] flex-1 nav:static nav:min-h-0 max-nav:[@media(max-height:500px)]:min-h-[48vw]">
              <div className="absolute inset-x-0 -top-[110vw] bottom-0 nav:top-0">
                <Convoy />
              </div>
            </div>
          </div>

          <div className="relative z-10 bg-hood px-3 pb-[calc(1.25rem+var(--safe-bottom))] nav:flex nav:items-start nav:justify-between nav:gap-10 nav:px-14 nav:pb-6 max-nav:[@media(max-height:749px)]:pb-[calc(0.625rem+var(--safe-bottom))]">
            <span aria-hidden="true" className="absolute left-0 right-[176px] top-1 h-2 bg-hood-foreground nav:right-[610px]" />
            <div className="relative min-w-0">
              <p className="min-h-[96px] pb-[18px] pl-2 pr-[88px] pt-[30px] text-[1.0625rem] leading-6 text-foreground/90 nav:min-h-0 nav:max-w-[29rem] nav:p-0 nav:pt-[38px] nav:text-[1.125rem] nav:leading-[1.625rem]">
                One app for the protocol team of The Covenant Nation<span className="hidden nav:inline">, from the airport to the auditorium</span>.
              </p>
              <LineOnPhone />
            </div>
            <div className="relative flex flex-col gap-2.5 nav:shrink-0 nav:flex-row nav:gap-4 nav:pt-[30px]">
              <LineOnDesktop />
              <button
                type="button" onClick={() => void get(device ?? 'windows', 'hero')} disabled={busy === 'hero'} aria-busy={busy === 'hero' || undefined}
                className="relative flex min-h-16 items-center overflow-hidden rounded-[14px] bg-primary py-2 pl-5 pr-[76px] text-left text-[1.25rem] font-extrabold leading-6 text-primary-foreground transition-colors duration-fast hover:bg-primary-press active:bg-primary-press nav:min-h-[60px] nav:min-w-[252px] nav:pl-6 nav:pr-[84px] nav:text-[1.1875rem]"
              >
                {busy === 'hero' ? 'Opening' : heroLabel}
                <RingEnd />
              </button>
              <Link href="/login" className="flex min-h-[52px] items-center justify-center rounded-[14px] border-[1.5px] border-hood-foreground/80 px-6 text-[1.0625rem] font-bold leading-6 transition-colors duration-fast hover:bg-hood-2 active:bg-hood-2 nav:min-h-[60px] nav:min-w-[176px] nav:text-[1.125rem] max-nav:[@media(max-height:749px)]:min-h-[50px]">
                Sign in
              </Link>
            </div>
          </div>
        </section>

        <section id="download" aria-labelledby="download-title" className="mx-auto max-w-[88rem] scroll-mt-4 px-3 pt-14 nav:px-14 nav:pt-24">
          <div className="px-2 nav:px-0">
            <h2 id="download-title" className="text-[1.875rem] font-extrabold leading-[2.125rem] tracking-[-0.025em] nav:text-[2.5rem] nav:leading-[2.75rem]">Choose your device</h2>
            <p className="mt-2 max-w-xl text-[1.0625rem] leading-6 text-muted-foreground">
              {hasApp ? 'TCNP is already installed on this device. You can also open it from your apps.' : 'It takes under a minute. Sign in with the account you already have.'}
            </p>
          </div>
          <ul className="mt-6 divide-y divide-border rounded-xl bg-card px-4 nav:mt-8 nav:px-6">
            {offered.map(item => {
              const mine = item.id === device
              const installed = mine && hasApp && !native[item.id]
              return (
                <DownloadRow key={item.id} name={item.name} tag={installed ? 'Installed on this device' : mine ? 'Your device' : undefined} line={item.line} note={item.note}>
                  <Button type="button" variant={mine ? 'dark' : 'outline'} className={ROW_BUTTON} onClick={() => void get(item.id, item.id)} pending={busy === item.id}>
                    {busy !== item.id && (installed ? <ArrowRight aria-hidden="true" /> : <Download aria-hidden="true" />)}
                    {busy === item.id ? 'Opening' : installed ? 'Open TCNP' : item.action}
                  </Button>
                </DownloadRow>
              )
            })}
            {/* The web app is always on offer, whatever native downloads exist. */}
            <DownloadRow
              id="web-app" name="Web app" tag={hasApp ? 'Installed on this device' : undefined}
              line="Works on every device, with no store and no file. Install it from your browser and it opens like any other app and keeps itself up to date. Or just open it and sign in."
            >
              <Button type="button" variant={device ? 'outline' : 'dark'} className={ROW_BUTTON} onClick={() => void installWeb()} pending={busy === 'web'}>
                {busy !== 'web' && (hasApp ? <ArrowRight aria-hidden="true" /> : <Download aria-hidden="true" />)}
                {busy === 'web' ? 'Opening' : hasApp ? 'Open TCNP' : 'Install web app'}
              </Button>
              <Button asChild variant="ghost" className={ROW_BUTTON}><Link href="/login">Open in browser</Link></Button>
            </DownloadRow>
          </ul>
          <p className="mt-5 px-2 text-[1.0625rem] leading-6 text-muted-foreground nav:px-0">
            New to the team?{' '}
            <Link href="/login?mode=signup" className="inline-flex min-h-11 items-center font-bold text-foreground underline underline-offset-4">Request access</Link>
            <span className="block">Members only. Every account is approved by leadership.</span>
          </p>
        </section>

        <section aria-labelledby="work-title" className="mx-auto max-w-[88rem] px-5 pb-16 pt-14 nav:px-14 nav:pb-24 nav:pt-24">
          <h2 id="work-title" className="max-w-[22ch] text-[1.875rem] font-extrabold leading-[2.125rem] tracking-[-0.025em] nav:text-[2.5rem] nav:leading-[2.75rem]">From the first plan to the final report</h2>
          <div className="mt-8 grid gap-10 nav:mt-12 nav:grid-cols-3">
            {STAGES.map(stage => (
              <div key={stage.title}>
                <h3 className="text-title font-extrabold">{stage.title}</h3>
                <ul className="mt-3 space-y-2 text-body-lg text-muted-foreground">
                  {stage.points.map(point => <li key={point}>{point}</li>)}
                </ul>
              </div>
            ))}
          </div>
          <dl className="mt-12 grid gap-6 border-t pt-8 nav:grid-cols-3 nav:gap-10">
            {PROMISES.map(promise => (
              <div key={promise.title}>
                <dt className="text-body-lg font-bold">{promise.title}</dt>
                <dd className="mt-1 text-body-lg text-muted-foreground">{promise.body}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-[88rem] flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 pb-[calc(1.25rem+var(--safe-bottom))] pt-4 text-caption text-muted-foreground nav:px-14">
          <p>© {new Date().getFullYear()} The Covenant Nation Protocol, version {version}</p>
          <p className="flex gap-5">
            <a href="#download" className="inline-flex min-h-11 items-center font-semibold hover:text-foreground">Get the app</a>
            <Link href="/login" className="inline-flex min-h-11 items-center font-semibold hover:text-foreground">Sign in</Link>
          </p>
        </div>
      </footer>

      {steps && <PWAInstallModal platform={steps} onClose={() => setSteps(null)} />}
    </div>
  )
}

/** Full width on a phone; the words wrap when the text is enlarged. */
const ROW_BUTTON = 'h-auto min-h-11 w-full whitespace-normal py-2 nav:w-48'

/** One way to have the app: its name, what to expect, and its button. */
function DownloadRow({ id, name, tag, line, note, children }: { id?: string; name: string; tag?: string; line: string; note?: string; children: ReactNode }) {
  return (
    <li id={id} className="flex flex-col gap-4 py-5 nav:flex-row nav:items-center nav:gap-10">
      <div className="min-w-0 flex-1">
        <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-title-sm font-extrabold">
          {name}
          {tag && <span className="rounded-sm bg-muted px-2 py-[3px] text-caption font-semibold ring-1 ring-inset ring-border">{tag}</span>}
        </h3>
        <p className="mt-1 max-w-2xl text-body text-muted-foreground">{line}</p>
        {note && <p className="mt-2 max-w-2xl text-body">{note}</p>}
      </div>
      <div className="flex shrink-0 flex-col gap-1">{children}</div>
    </li>
  )
}

/** One picture for a phone, with more sky for the headline, and one for a wide screen. Only the right one is fetched. */
function Convoy() {
  const alt = 'Protocol officers walking a guest from a private jet to a waiting convoy at dusk'
  const wide = getImageProps({ alt, src: CONVOY, width: 2048, height: 2048, sizes: '100vw' }).props
  // The original is a small photograph, so a phone gains nothing from three pixels to the point.
  const { alt: words, ...tall } = getImageProps({ alt, src: CONVOY_TALL, width: 1280, height: 2450, sizes: '70vw', loading: 'eager', fetchPriority: 'high' }).props
  return (
    <picture>
      <source media="(min-width: 860px)" srcSet={wide.srcSet} sizes={wide.sizes} />
      <img {...tall} alt={words} className="h-full w-full object-cover object-top nav:object-[50%_47%]" />
    </picture>
  )
}

const AHEAD = 'hsl(var(--hood-muted) / 0.85)'

/** The last report: an orange marker, outlined in the ground it stands on so the line seems to pass behind it. */
function Marker({ x }: { x: number }) {
  return (
    <>
      <circle cx={x} cy="8" r="14.4" fill="hsl(var(--primary))" stroke="hsl(var(--hood))" strokeWidth="4" />
      <path d={`M${x - 2.9} 2.6l5.8 5.4l-5.8 5.4`} stroke="hsl(var(--primary-foreground))" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </>
  )
}

/* The road ahead. Both drawings are fixed to the right edge, over the ring in the
   button; only the white line behind the marker grows with the screen. */

function LineOnPhone() {
  return (
    <svg width="200" fill="none" aria-hidden="true" focusable="false" className="pointer-events-none absolute -right-3 top-0 h-full overflow-visible nav:hidden">
      <path d="M44.8 8H122a30 30 0 0 1 30 30" stroke={AHEAD} strokeWidth="8" strokeDasharray="14.94 8.97" />
      {/* The same dashes carried on, as far down as the words beside it reach. */}
      <line x1="152" y1="38" x2="152" y2="100%" stroke={AHEAD} strokeWidth="8" strokeDasharray="14.94 8.97" strokeDashoffset="4.8" />
      <Marker x={24} />
    </svg>
  )
}

function LineOnDesktop() {
  return (
    <svg width="640" height="30" fill="none" aria-hidden="true" focusable="false" className="pointer-events-none absolute -right-14 top-0 hidden overflow-visible nav:block">
      <path d="M50.8 8H334a18 18 0 0 1 18 18V30" stroke={AHEAD} strokeWidth="8" strokeDasharray="16.5 10.68" />
      <Marker x={30} />
    </svg>
  )
}

/** Where the line ends: two dashes over the button's edge, then the ring. */
function RingEnd() {
  return (
    <svg width="44" height="64" viewBox="0 0 44 64" fill="none" stroke="currentColor" aria-hidden="true" focusable="false" className="pointer-events-none absolute right-[14px] top-0 nav:-top-[3px] nav:right-[18px]">
      <path d="M22 0V21" strokeWidth="8" strokeDasharray="9 5" />
      <circle cx="22" cy="34" r="11.5" strokeWidth="4.2" />
      <circle cx="22" cy="34" r="4.3" fill="currentColor" stroke="none" />
    </svg>
  )
}
