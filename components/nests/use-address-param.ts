"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { resolveAddressTab } from "@/components/units/unit-work-tabs"

/**
 * useAddressTab for the rows of tabs inside a page: the page's own row owns
 * ?tab=, and each inner row keeps its choice under its own name, so a refresh
 * or a shared link opens the same place. Callers sit under a Suspense boundary.
 */
export function useAddressParam<T extends string>(name: string, tabs: readonly T[]): [T, (next: string) => void] {
  const address = useSearchParams().get(name)
  const [requested, setRequested] = useState<string | null>(address)
  const [seen, setSeen] = useState<string | null>(address)
  if (seen !== address) {
    setSeen(address)
    setRequested(address)
  }
  const select = (next: string) => {
    setRequested(next)
    try {
      const url = new URL(window.location.href)
      if (next === tabs[0]) url.searchParams.delete(name)
      else url.searchParams.set(name, next)
      window.history.replaceState(window.history.state, "", url)
    } catch {
      // The tab still changes; only the shareable address is skipped.
    }
  }
  return [resolveAddressTab(requested, tabs), select]
}
