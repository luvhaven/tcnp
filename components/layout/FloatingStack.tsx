"use client"

import { useEffect, useRef, type ReactNode } from "react"
import { cn } from "@/lib/utils"

/** For a notice mounted elsewhere in the layout that belongs in this column. */
export const FLOATING_STACK_ID = "floating-stack"

/**
 * One request at a time. Several cards together covered most of a phone's
 * screen. Whichever comes first in this order is shown and the rest wait behind
 * it: duty assignment, location, notifications, profile, install. Reports that
 * are not sent yet and the live-location pill are not requests and always show.
 *
 * The column says which one is first in `data-asking`; iOS 15 has no `:has()`
 * to let the stylesheet find out by itself.
 */
const REQUESTS = [
  { name: "assignment", find: ".mission-assignment-alert" },
  { name: "location", find: ":scope > [role=alert]" },
  { name: "reminder", find: ":scope > .notification-reminder" },
  { name: "profile", find: ":scope > .profile-prompt" },
]
const ONE_REQUEST_AT_A_TIME = [
  "[&[data-asking=assignment]>:is([role=alert],.notification-reminder,.profile-prompt,.install-prompt)]:hidden",
  "[&[data-asking=location]>:is(.notification-reminder,.profile-prompt,.install-prompt)]:hidden",
  "[&[data-asking=reminder]>:is(.profile-prompt,.install-prompt)]:hidden",
  "[&[data-asking=profile]>.install-prompt]:hidden",
]

/**
 * One bottom-anchored column for every floating notice (mission requests,
 * notification/PWA prompts, sync status, the live-location pill).
 *
 * Each of those used to be its own `fixed bottom-4 …` element, so whenever two
 * were visible they sat on top of each other, and none of them cleared the
 * iPhone home indicator or the mobile tab bar. Stacking them in normal flow
 * here fixes both: they can never overlap, and the column's offset
 * (`.floating-stack` in globals.css) already accounts for
 * env(safe-area-inset-bottom) and the bottom tab bar height.
 *
 * Phones: full width minus a 16px gutter. sm+: a max-w-sm column on the right.
 * Layer: over the page and the tab bar (z-30), under the title strip and the distress
 * bar (z-40), the More menu (z-45) and dialogs (z-50). On a phone those all rise from
 * the bottom edge too, and the column used to cover their fields and Save.
 * The column itself ignores pointer events so it never blocks the page; each
 * child opts back in with `pointer-events-auto`.
 */
export function FloatingStack({ children }: { children: ReactNode }) {
  const column = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = column.current
    if (!node || typeof MutationObserver === "undefined") return
    const choose = () => {
      const first = REQUESTS.find(({ find }) => node.querySelector(find))?.name
      if (first) node.dataset.asking = first
      else delete node.dataset.asking
    }
    choose()
    // It answers before the next frame is drawn, so two cards are never seen together.
    const watcher = new MutationObserver(choose)
    watcher.observe(node, { childList: true, subtree: true })
    return () => watcher.disconnect()
  }, [])

  return (
    <div ref={column} id={FLOATING_STACK_ID} className={cn("floating-stack pointer-events-none fixed inset-x-4 z-[35] flex flex-col items-stretch gap-2 sm:inset-x-auto sm:right-4 sm:w-full sm:max-w-sm", ONE_REQUEST_AT_A_TIME)}>
      {children}
    </div>
  )
}
