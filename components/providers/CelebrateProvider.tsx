"use client"

import { createContext, lazy, Suspense, useContext, useRef, useState, useCallback, type ReactNode } from "react"
import { ErrorBoundary } from "@/components/ErrorBoundary"

type CelebrateContextType = (message?: string) => void

const CelebrateContext = createContext<CelebrateContextType>(() => {})

// The overlay brings the animation library with it. It is fetched the first
// time there is something to celebrate, not with every page.
const Celebration = lazy(() => import("@/components/providers/Celebration"))

const CELEBRATE_DURATION_MS = 1800

export function CelebrateProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<{ message?: string; key: number } | null>(null)
  const [everFired, setEverFired] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const celebrate = useCallback((message?: string) => {
    clearTimeout(timer.current)
    setEverFired(true)
    setActive({ message, key: Date.now() })
    timer.current = setTimeout(() => setActive(null), CELEBRATE_DURATION_MS)
  }, [])

  return (
    <CelebrateContext.Provider value={celebrate}>
      {children}
      {everFired && (
        <ErrorBoundary name="Celebration" fallback={null}>
          <Suspense fallback={null}><Celebration active={active} /></Suspense>
        </ErrorBoundary>
      )}
    </CelebrateContext.Provider>
  )
}

export const useCelebrate = () => useContext(CelebrateContext)
