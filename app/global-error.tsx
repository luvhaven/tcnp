'use client'

import { useEffect } from 'react'
import { reportError } from '@/lib/monitoring/report-error'
import { useMissingFileReload } from '@/hooks/useMissingFileReload'
import { reloadPage } from '@/lib/missing-file'

/**
 * Next renders this page instead of the root layout, without globals.css, so it
 * carries its own styles: Tailwind classes and tokens do nothing here.
 */
const STYLES = `
  :root { color-scheme: light dark; }
  body { margin: 0; background: #f8fafc; color: #0f172a; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { box-sizing: border-box; display: flex; min-height: 100vh; flex-direction: column; align-items: center; justify-content: center; max-width: 26rem; margin: 0 auto; padding: 1.5rem; text-align: center; }
  h1 { margin: 0; font-size: 1.375rem; line-height: 1.3; }
  p { margin: 0.75rem 0 1.5rem; font-size: 1rem; line-height: 1.5; }
  button { box-sizing: border-box; width: 100%; min-height: 48px; border: 0; border-radius: 0.5rem; background: #a5400d; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  button:focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }
  small { margin-top: 1rem; opacity: 0.8; }
  @media (prefers-color-scheme: dark) { body { background: #0d1017; color: #f1f5f9; } }
`

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
    const { missingFile, reloading } = useMissingFileReload(error)
    const title = reloading ? 'Loading the latest TCNP' : missingFile ? 'TCNP needs a reload' : 'TCNP stopped working'

    useEffect(() => {
        console.error('Global Error:', error)
        // The root layout itself failed. This is the most severe class of
        // crash and the one users can least describe, so always report it.
        reportError(error, { tags: { boundary: 'global-error' } })
    }, [error])

    return (
        <html lang="en">
            <head>
                <title>{title}</title>
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <style dangerouslySetInnerHTML={{ __html: STYLES }} />
            </head>
            <body>
                <main role="alert">
                    <h1>{title}</h1>
                    <p>
                        {missingFile && 'Part of the app couldn’t be downloaded. It was probably just updated, or the connection dropped. '}
                        {reloading ? 'Reloading now…' : 'Reload to carry on.'} Reports saved on this phone are kept.
                    </p>
                    <button type="button" onClick={reloadPage}>Reload</button>
                    {error.digest && <small>Reference: {error.digest}</small>}
                </main>
            </body>
        </html>
    )
}
