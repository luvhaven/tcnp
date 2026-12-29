import { AlertCircle, Check, CheckCircle2, Clock, X, type LucideIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

type Tone = "success" | "warning" | "info" | "destructive" | "muted"

// Token text on a light tint of the same token: readable in light and dark.
const TONES: Record<Tone, string> = {
  success: "border-success/30 bg-success/10 text-success",
  warning: "border-warning/30 bg-warning/10 text-warning",
  info: "border-info/30 bg-info/10 text-info",
  destructive: "border-destructive/30 bg-destructive/10 text-destructive",
  muted: "border-border bg-muted text-muted-foreground",
}

const ACCOUNT = {
  active: { label: "Active", tone: "success", icon: Check },
  pending: { label: "Awaiting approval", tone: "warning", icon: Clock },
  declined: { label: "Declined", tone: "destructive", icon: X },
  inactive: { label: "Inactive", tone: "muted", icon: AlertCircle },
} satisfies Record<string, { label: string; tone: Tone; icon: LucideIcon }>

const RESET = {
  pending: { label: "Waiting for approval", tone: "warning", icon: Clock },
  approved: { label: "Approved, waiting for officer", tone: "info", icon: CheckCircle2 },
  completed: { label: "Completed", tone: "success", icon: Check },
  rejected: { label: "Rejected", tone: "destructive", icon: X },
  expired: { label: "Expired", tone: "muted", icon: AlertCircle },
} satisfies Record<string, { label: string; tone: Tone; icon: LucideIcon }>

/** One look for an officer's account status and for a password reset's. */
export function StatusBadge({ status, kind = "account", className }: {
  status: string
  kind?: "account" | "reset"
  className?: string
}) {
  const known = (kind === "reset" ? RESET : ACCOUNT) as Record<string, { label: string; tone: Tone; icon: LucideIcon }>
  const entry = known[status]
  if (!entry) return <Badge variant="outline" className={className}>{status}</Badge>
  const Icon = entry.icon
  return (
    <Badge variant="outline" className={cn("w-fit gap-1", TONES[entry.tone], className)}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{entry.label}</span>
    </Badge>
  )
}
