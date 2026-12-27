import * as React from "react"
import { cn } from "@/lib/utils"

/* The figure stays in the text colour. Amber is for late or blocked, red for
   Broken Arrow; the other tones are kept for the callers and look neutral. */
const TONES = {
  neutral: "text-foreground",
  primary: "text-foreground",
  success: "text-foreground",
  info: "text-foreground",
  warning: "text-warning-text",
  destructive: "text-destructive-text",
} as const

export type StatTone = keyof typeof TONES

export interface StatCardProps {
  label: React.ReactNode
  /** The figure. Pass a <CountUp> for animated numbers. */
  value: React.ReactNode
  /** One short line under the figure. */
  hint?: React.ReactNode
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: "true" }>
  tone?: StatTone
  /** Makes the card a filter toggle: it becomes a button and reports `selected`. */
  onClick?: () => void
  selected?: boolean
  /** For cards whose "figure" is a name rather than a number. */
  valueClassName?: string
  className?: string
}

/** The one summary figure used above lists and on the dashboard. As a filter it is a button and shows that it is chosen. */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "neutral",
  onClick,
  selected = false,
  valueClassName,
  className,
}: StatCardProps) {
  const body = (
    <>
      <p className="flex items-center justify-between gap-2 text-caption font-semibold text-muted-foreground">
        <span className="min-w-0">{label}</span>
        {Icon && <Icon className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />}
      </p>
      <p className={cn("stat-figure mt-1 text-title-lg", TONES[tone], valueClassName)}>{value}</p>
      {hint && <p className="mt-0.5 text-caption text-muted-foreground">{hint}</p>}
    </>
  )

  const base = "min-w-0 rounded-xl bg-card p-3.5 text-left text-card-foreground sm:p-4"

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selected}
        className={cn(
          base,
          "card-hover w-full",
          selected && "bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))]",
          className
        )}
      >
        {body}
      </button>
    )
  }

  return <div className={cn(base, className)}>{body}</div>
}

/** Two columns on phones, four from the `nav` breakpoint; `columns={3}` for three-figure rows. */
export function StatGrid({
  columns = 4,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { columns?: 3 | 4 }) {
  return (
    <div
      className={cn(
        "grid gap-3 sm:gap-4",
        columns === 3 ? "grid-cols-3 gap-2 sm:gap-4" : "grid-cols-2 nav:grid-cols-4",
        className
      )}
      {...props}
    />
  )
}
