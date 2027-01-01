'use client'

import { useEffect } from 'react'
import { reportError } from '@/lib/monitoring/report-error'
import { useMissingFileReload } from '@/hooks/useMissingFileReload'
import { reloadPage } from '@/lib/missing-file'

const DARK = '--background: #101419; --foreground: #F3F5F7; --muted: #AEB8C2; --line: #84909C; --press: #FF8040; color-scheme: dark;'

/**
 * Next renders this page instead of the root layout, without globals.css, so it
 * carries its own styles: Tailwind classes and tokens do nothing here. The
 * colours are copies of those in globals.css, and the layout is the one of
 * public/offline.html.
 */
const STYLES = `
  :root { --background: #ECF0F4; --foreground: #12161B; --muted: #4C5762; --line: #7B8590; --press: #E85A0C; color-scheme: light; }
  :root[data-theme="dark"] { ${DARK} }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK} } }
  * { box-sizing: border-box; }
  body { display: flex; min-height: 100vh; min-height: 100dvh; flex-direction: column; margin: 0; background: #06080B; color: var(--foreground); font: 400 1rem/1.375 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  header { padding: calc(1.25rem + env(safe-area-inset-top, 0px)) 1.25rem 1.25rem; color: #fff; font-size: 0.9375rem; font-weight: 700; }
  main { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; padding: 2.5rem 1.25rem calc(2.5rem + env(safe-area-inset-bottom, 0px)); border-radius: 28px 28px 0 0; background: var(--background); text-align: center; }
  h1 { margin: 1.25rem 0 0; font-size: 1.5rem; font-weight: 800; line-height: 1.17; letter-spacing: -0.015em; }
  p { max-width: 24rem; margin: 0.5rem 0 0; color: var(--muted); }
  button { width: 100%; max-width: 20rem; min-height: 56px; margin-top: 1.5rem; padding: 0.5rem 1.5rem; border: 0; border-radius: 10px; background: #FF6A1A; color: #14100D; font: inherit; font-size: 1.0625rem; font-weight: 700; cursor: pointer; }
  button:active { background: var(--press); }
  button:focus-visible { outline: 3px solid var(--foreground); outline-offset: 3px; }
  small { max-width: 100%; margin-top: 1rem; color: var(--muted); font-size: 0.875rem; overflow-wrap: anywhere; }
`

export default function GlobalError({ error }: { error: (Error & { digest?: string }) | null }) {
    const { missingFile, reloading } = useMissingFileReload(error)
    const title = reloading ? 'Loading the latest TCNP' : missingFile ? 'TCNP needs a reload' : 'TCNP stopped working'

    useEffect(() => {
        console.error('Global Error:', error)
        // The root layout itself failed. This is the most severe class of
        // crash and the one users can least describe, so always report it.
        reportError(error, { tags: { boundary: 'global-error' } })
    }, [error])

    // The officer's own choice of theme, as lib/theme.ts keeps it. Without one the phone decides.
    useEffect(() => {
        try {
            const theme = localStorage.getItem('tcnp-theme')
            if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
        } catch { /* The phone's own setting stands. */ }
    }, [])

    return (
        <html lang="en">
            <head>
                <title>{title}</title>
                <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
                <meta name="theme-color" content="#06080B" />
                <style dangerouslySetInnerHTML={{ __html: STYLES }} />
            </head>
            <body>
                <header>TCN Protocol</header>
                <main role="alert">
                    {/* The road with a bar across it, as in components/route/EmptyRoad. */}
                    <svg aria-hidden="true" focusable="false" width="180" height="24" viewBox="0 0 180 24" fill="none">
                        <circle cx="8" cy="12" r="6.5" fill="var(--foreground)" />
                        <path d="M8 12H78" stroke="var(--foreground)" strokeWidth="4.5" strokeLinecap="round" />
                        <rect x="84" y="2" width="6" height="20" rx="1.5" fill="var(--foreground)" />
                        <path d="M102 12H160" stroke="var(--line)" strokeWidth="4" strokeDasharray="10 6" />
                        <circle cx="172" cy="12" r="6" stroke="var(--line)" strokeWidth="2.6" />
                    </svg>
                    <h1>{title}</h1>
                    <p>
                        {missingFile && 'Part of the app couldn’t be downloaded. It was probably just updated, or the connection dropped. '}
                        {reloading ? 'Reloading now…' : 'Reload to carry on.'} Reports saved on this phone are kept.
                    </p>
                    <button type="button" onClick={reloadPage}>Reload</button>
                    {error?.digest && <small>Reference: {error.digest}</small>}
                </main>
            </body>
        </html>
    )
}
