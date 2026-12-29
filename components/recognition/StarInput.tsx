"use client"

import { Star } from "lucide-react"
import { starForKey } from "@/components/recognition/recognition-logic"
import { cn } from "@/lib/utils"

/** A 1–5 star picker that works with a keyboard (one Tab stop, then the arrow keys) and a thumb (44px targets). */
export default function StarInput({ value, onChange, label, size = "md" }: {
  value: number
  onChange: (value: number) => void
  label: string
  size?: "sm" | "md"
}) {
  const icon = size === "sm" ? "h-5 w-5" : "h-7 w-7"
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n === 1 ? "" : "s"}`}
          tabIndex={n === (value || 1) ? 0 : -1}
          onClick={() => onChange(n)}
          onKeyDown={(event) => {
            const next = starForKey(event.key, value)
            if (next === null) return
            event.preventDefault()
            onChange(next)
            ;(event.currentTarget.parentElement?.children[next - 1] as HTMLElement | undefined)?.focus()
          }}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:min-w-9"
        >
          <Star className={cn(icon, n <= value ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}
