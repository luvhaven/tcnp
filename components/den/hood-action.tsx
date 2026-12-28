"use client"

import { createContext, useContext, useEffect, useRef } from "react"

/** The one orange button of the Den's hood: what it says and what it opens. */
export type HoodAction = { label: string; open: () => void }

const HoodActionContext = createContext<((action: HoodAction | null) => void) | null>(null)

/** The Den page holds the hood; the open tab says what its button does. */
export const HoodActionProvider = HoodActionContext.Provider

/**
 * Puts this tab's next step in the hood while the tab is open. Pass null when
 * there is none, or when this officer may not take it.
 */
export function useHoodAction(label: string | null, open: () => void) {
  const setAction = useContext(HoodActionContext)
  const latest = useRef(open)
  useEffect(() => { latest.current = open })
  useEffect(() => {
    if (!setAction || !label) return
    setAction({ label, open: () => latest.current() })
    return () => setAction(null)
  }, [label, setAction])
}
