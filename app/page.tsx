import type { Metadata, Viewport } from 'next'
import { Overpass, Special_Gothic_Expanded_One } from 'next/font/google'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { LandingPage } from '@/components/landing/LandingPage'
import packageInfo from '@/package.json'
import './landing.css'

/** Both are built into the site at deploy time: no visitor's browser asks Google for them. */
const display = Special_Gothic_Expanded_One({ weight: '400', subsets: ['latin'], display: 'swap', adjustFontFallback: false, variable: '--font-display' })
const text = Overpass({ subsets: ['latin'], display: 'swap', variable: '--font-text' })

export const viewport: Viewport = { themeColor: '#ff7426' }

export const metadata: Metadata = {
  title: { absolute: 'TCNP Central: the central app for The Covenant Nation Protocol team' },
  description: 'Programmes, guests, every unit’s workspace, live operations, chat and reports for The Covenant Nation Protocol team, in one app on Android, iPhone, Windows and Mac.',
  metadataBase: new URL('https://tcnp.vercel.app'),
  // What WhatsApp and the rest show when someone shares the link
  openGraph: {
    type: 'website', url: '/', siteName: 'TCNP Central', title: 'TCNP Central',
    description: 'Flights, cars, rooms, seats and reports for The Covenant Nation Protocol team, in one app.',
    images: [{ url: '/noprecache/site/share.jpg', width: 1200, height: 630, alt: 'Make it look effortless. A miniature orange city with a white jet and five black cars.' }],
  },
  twitter: { card: 'summary_large_image' },
}

/** Only a real https link is ever offered as a download. */
const downloadLink = (value: string | undefined) => value && /^https:\/\//.test(value) ? value : null

/**
 * The Windows installer built from desktop/ and published as a GitHub release.
 * Its file name never changes, so this address always serves the newest one.
 */
const WINDOWS_INSTALLER = 'https://github.com/luvhaven/tcnp/releases/latest/download/TCNP-Central-Setup.exe'

/**
 * The Android app built from mobile/ and published in the same release as the
 * Windows installer. "latest" serves files from one release only, so both
 * files must be attached to every release or one of the links breaks.
 */
const ANDROID_APP = 'https://github.com/luvhaven/tcnp/releases/latest/download/TCNP-Central.apk'

/**
 * The public front door. Signed-in officers go straight to their dashboard;
 * everyone else sees the download page. (proxy.ts already sends installed
 * native-app sessions and signed-in visitors on before this renders.)
 */
export default async function HomePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) redirect('/dashboard')

  return (
    <div className={`${display.variable} ${text.variable}`}>
      <LandingPage
        androidUrl={downloadLink(process.env.NEXT_PUBLIC_ANDROID_APP_URL) ?? ANDROID_APP}
        iosUrl={downloadLink(process.env.NEXT_PUBLIC_IOS_APP_URL)}
        windowsUrl={downloadLink(process.env.NEXT_PUBLIC_WINDOWS_APP_URL) ?? WINDOWS_INSTALLER}
        macUrl={downloadLink(process.env.NEXT_PUBLIC_MAC_APP_URL)}
        version={packageInfo.version}
      />
    </div>
  )
}
