import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** For a notice mounted elsewhere in the layout that belongs in this column. */
export const FLOATING_STACK_ID = "floating-stack"

/**
 * One request at a time. Several cards together covered most of a phone's
 * screen. Whichever comes first in this order is shown and the rest wait behind
 * it: duty assignment, location, notifications, profile, install. Reports that
 * are not sent yet and the live-location pill are not requests and always show.
 */
const ONE_REQUEST_AT_A_TIME = [
  "[&:has(.mission-assignment-alert)>:is([role=alert],.notification-reminder,.profile-prompt,.install-prompt)]:hidden",
  "[&:has(>[role=alert])>:is(.notification-reminder,.profile-prompt,.install-prompt)]:hidden",
  "[&:has(>.notification-reminder)>:is(.profile-prompt,.install-prompt)]:hidden",
  "[&:has(>.profile-prompt)>.install-prompt]:hidden",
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
 * Layer: over the page and the tab bar (z-30), under the header and distress bar
 * (z-40), the More menu (z-45) and dialogs (z-50). On a phone those all rise from
 * the bottom edge too, and the column used to cover their fields and Save.
 * The column itself ignores pointer events so it never blocks the page; each
 * child opts back in with `pointer-events-auto`.
 */
export function FloatingStack({ children }: { children: ReactNode }) {
  return (
    <div id={FLOATING_STACK_ID} className={cn("floating-stack pointer-events-none fixed inset-x-4 z-[35] flex flex-col items-stretch gap-2 sm:inset-x-auto sm:right-4 sm:w-full sm:max-w-sm", ONE_REQUEST_AT_A_TIME)}>
      {children}
    </div>
  )
}
