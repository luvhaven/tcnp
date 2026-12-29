'use client'

import { useCallback, useSyncExternalStore } from 'react'

/** Whether a media query matches. False on the server and in the first render. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const media = window.matchMedia(query)
    // Safari before 14 only has the older pair.
    if (!media.addEventListener) { media.addListener(changed); return () => media.removeListener(changed) }
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}
