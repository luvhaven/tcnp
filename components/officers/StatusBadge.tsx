import { Badge, type BadgeProps } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

type Look = { label: string; variant: BadgeProps["variant"] }

// Amber is for what still waits on somebody. A decision already made is grey:
// red is kept for Broken Arrow, deleting and a failed send.
const ACCOUNT: Record<string, Look> = {
  active: { label: "Active", variant: "success" },
  pending: { label: "Awaiting approval", variant: "warning" },
  declined: { label: "Declined", variant: "secondary" },
  inactive: { label: "Inactive", variant: "secondary" },
}

const RESET: Record<string, Look> = {
  pending: { label: "Waiting for approval", variant: "warning" },
  approved: { label: "Approved, waiting for officer", variant: "secondary" },
  completed: { label: "Completed", variant: "success" },
  rejected: { label: "Rejected", variant: "secondary" },
  expired: { label: "Expired", variant: "secondary" },
}

/** One look for an officer's account status and for a password reset's. */
export function StatusBadge({ status, kind = "account", className }: {
  status: string
  kind?: "account" | "reset"
  className?: string
}) {
  const { label, variant } = (kind === "reset" ? RESET : ACCOUNT)[status] ?? { label: status, variant: "secondary" }
  // "Awaiting approval" may take two lines: on one it ran over the button beside it on a phone.
  return <Badge variant={variant} className={cn("whitespace-normal text-left", className)}>{label}</Badge>
}
