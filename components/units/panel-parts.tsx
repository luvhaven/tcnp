"use client"

import * as React from "react"
import { Check, RefreshCw, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/* Small parts the movement pages (Tango, Alpha, Victor) and the unit panels share. */

/** One item of `Rows` that holds more than `Row` can: a select, a phone number, several lines. The line above it is the same. */
export function PanelRow({ className, ...props }: React.LiHTMLAttributes<HTMLLIElement>) {
  return <li className={cn("relative min-w-0 px-3.5 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden", className)} {...props} />
}

/** Late, missing or blocked, in words: amber with a triangle, never the colour alone. */
export function WarningText({ className, children, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cn("inline-flex min-w-0 items-start gap-1.5 text-caption font-semibold text-warning-text", className)} {...props}>
      <TriangleAlert className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  )
}

/** The square of a checklist item. The button around it says whether it is ticked. */
export function TickBox({ ticked, className }: { ticked: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-sm border-[1.5px]", ticked ? "border-foreground bg-foreground text-card" : "border-input bg-card", className)}>
      {ticked && <Check className="h-4 w-4" strokeWidth={3} />}
    </span>
  )
}

/** One line on amber about something that did not load, with a retry when there is one. */
export function PanelNotice({ onRetry, retrying = false, retryLabel = "Retry", className, children, ...props }: React.HTMLAttributes<HTMLDivElement> & {
  onRetry?: () => void
  retrying?: boolean
  retryLabel?: string
}) {
  return (
    <div role="status" className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground", className)} {...props}>
      <TriangleAlert className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} pending={retrying}>
          {!retrying && <RefreshCw aria-hidden="true" />}
          {retryLabel}
        </Button>
      )}
    </div>
  )
}
