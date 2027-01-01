"use client"

import { onlineManager, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useIsClient } from '@/hooks/useIsClient'
import { BOOT_RETRY_KEY } from '@/lib/boot-watchdog'
import { isConnected, subscribeConnection } from '@/lib/connection'
import { forgetRememberedUser, rememberedUserId } from '@/lib/remembered-user'
import { reportError } from '@/lib/monitoring/report-error'
import { createClient } from '@/lib/supabase/client'
import { isTransientNetworkError } from '@/lib/supabase/error-utils'

/**
 * Attempts for a read whose connection dropped. Mobile networks here drop
 * requests often enough that a single immediate retry tends to fail for the
 * same reason the first one did.
 */
const TRANSIENT_RETRY_LIMIT = 3

// The library pauses every read after an 'offline' event until an 'online' one.
// An iPhone can send the first by mistake and never the second, which left
// pages loading for ever. It follows the checked answer instead.
if (typeof window !== 'undefined') {
  onlineManager.setEventListener(setOnline => {
    setOnline(isConnected())
    return subscribeConnection(() => setOnline(isConnected()))
  })
}

/** What a query must set in `meta` to have its final failure reported. */
type SentryQueryMeta = {
  sentry?: { tags?: Record<string, string>; level?: 'warning' | 'error' }
}

/**
 * Retry only failures that a retry can actually fix. A permission denial or a
 * missing row returns the same answer however many times it is asked.
 */
const retryTransientReads = (failureCount: number, error: unknown) =>
  isTransientNetworkError(error) && failureCount < TRANSIENT_RETRY_LIMIT

/** 1s, 2s, 4s — capped, so a bad connection cannot stall a page indefinitely. */
const transientRetryDelay = (attemptIndex: number) =>
  Math.min(1000 * 2 ** attemptIndex, 4000)

export default function QueryProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        refetchOnWindowFocus: true,
        retry: retryTransientReads,
        retryDelay: transientRetryDelay,
      },
      mutations: {
        // The default ('online') pauses a save made offline: the button spins
        // with no message and the save is later dropped. 'always' lets it fail
        // straight away through the caller's notifyError path, which tells the
        // officer they are offline and keeps the form open with their input.
        networkMode: 'always',
      },
    },
    // Reporting here rather than inside each queryFn means a failure is
    // recorded ONCE, after the retries are exhausted — not once per attempt,
    // and not at all when a retry succeeds. Opt-in via `meta.sentry` so
    // adding a query does not silently start sending events.
    queryCache: new QueryCache({
      onError: (error, query) => {
        const meta = query.meta as SentryQueryMeta | undefined
        if (!meta?.sentry) return
        reportError(error, {
          level: meta.sentry.level ?? 'error',
          tags: meta.sentry.tags,
        })
      },
    }),
  }))
  // The loading screen is what the server sends; it goes as soon as the app's
  // code is running. It used to stay until the sign-in library had reported
  // the session, and that report waits on a lock and, after an hour away, on
  // a request to renew the session. When either never finished, officers were
  // left on the loading screen. Pages now open at once and each waits for the
  // session inside its own request, which is bounded (lib/supabase/client).
  const ready = useIsClient()
  // The public front page needs no session and no app code to be read, so the
  // server sends the page itself and a visitor on a weak line sees it at once.
  const publicPage = ['/', '/login'].includes(usePathname())
  useEffect(() => {
    // The app started: the next failed start may reload once again.
    try { sessionStorage.removeItem(BOOT_RETRY_KEY) } catch { /* Storage may be disabled. */ }
    try { localStorage.removeItem('REACT_QUERY_OFFLINE_CACHE') } catch { /* Storage may be disabled. */ }
    const clearRuntimeData = async () => {
      if (!('caches' in window)) return
      const retired = new Set(['start-url', 'next-data', 'static-data-assets', 'apis', 'pages-rsc-prefetch', 'pages-rsc', 'pages', 'cross-origin'])
      try { await Promise.all((await caches.keys()).filter(name => retired.has(name)).map(name => caches.delete(name))) }
      catch { /* Some private browsing modes disable Cache Storage. */ }
    }
    void clearRuntimeData()
    let previousUser: string | null | undefined
    const { data: { subscription } } = createClient().auth.onAuthStateChange((event, session) => {
      const userId = session?.user.id ?? null
      if (previousUser === undefined && event !== 'SIGNED_OUT') {
        // The first report after opening. Pages are already reading for this
        // person, so nothing is cleared; only a remembered profile that is
        // not theirs is dropped.
        if (rememberedUserId() !== userId) forgetRememberedUser()
      } else if (event === 'SIGNED_OUT' || previousUser !== userId) {
        forgetRememberedUser()
        queryClient.clear()
        void clearRuntimeData()
      }
      previousUser = userId
    })
    return () => subscription.unsubscribe()
  }, [queryClient])
  // A short drop that never became "offline" leaves the reads that failed in it
  // on their error. They are read again when the phone says it is back.
  useEffect(() => {
    const readAgain = () => { if (isConnected()) queryClient.getQueryCache().onOnline() }
    window.addEventListener('online', readAgain)
    return () => window.removeEventListener('online', readAgain)
  }, [queryClient])
  return <QueryClientProvider client={queryClient}>{ready || publicPage ? children : (
    <div role="status" data-boot-splash="" className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background px-6 text-center">
      {/* Plain <img>: this paints before the session exists, so it must not wait on the image optimizer. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/tcnp_logo.png" alt="" width={56} height={56} className="h-14 w-14 object-contain" />
      <div className="space-y-1">
        <p className="text-title-sm text-foreground">TCN Protocol</p>
        {/* No visible caption: the logo and bar say enough. If the app never
            starts, the page's own watchdog offers a reload (lib/boot-watchdog). */}
        <span className="sr-only">Loading</span>
      </div>
      <div className="h-1 w-40 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="boot-bar h-full w-2/5 rounded-full bg-primary" />
      </div>
    </div>
  )}</QueryClientProvider>
}
