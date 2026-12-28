import * as React from "react"
import { MoreVertical, Trash2 } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button, type ButtonProps } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Cell } from "@/components/journeys/GroupedList"
import { StatusBadge } from "@/components/officers/StatusBadge"
import { cn, privilegedAccessLabel } from "@/lib/utils"
import { officerAccountStatus, officerRoleLabel, type DirectoryOfficer } from "@/lib/officer-directory"

/* What the officer lists share: the face, the four columns and the row. */

export type ListedOfficer = DirectoryOfficer & { photo_url?: string | null; is_team_head?: boolean | null }

/** Officer, role, team, status. On a phone a row is the name, one line and the status. */
export const OFFICER_COLUMNS = "nav:grid-cols-[minmax(0,1.7fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)]"
export const OFFICER_HEADINGS = [{ label: "Officer" }, { label: "Role" }, { label: "Team" }, { label: "Status" }]

export function officerInitials(name: string | null | undefined) {
  if (!name?.trim()) return "??"
  return name.trim().split(/\s+/).map(part => part[0]).join("").toUpperCase().slice(0, 2)
}

export function teamLabel(team: string | null | undefined) {
  if (!team) return null
  return team === "executive" ? "Executive" : `Team ${team.charAt(0).toUpperCase()}${team.slice(1)}`
}

export const officerName = (officer: { full_name: string | null; email: string }) => officer.full_name || officer.email

/** Admin access on top of a role that does not say so itself. */
export const extraAccess = (officer: Pick<DirectoryOfficer, "role" | "has_admin_access">) =>
  officer.role === "admin" ? "" : privilegedAccessLabel(officer.role, officer.has_admin_access)

/** A plain circle, 40 px in a row: the photo, or the initials. */
export function OfficerFace({ officer, className }: { officer: { full_name: string | null; email?: string | null; photo_url?: string | null }; className?: string }) {
  return (
    <Avatar className={cn("h-10 w-10 shrink-0", className)}>
      {officer.photo_url
        ? <AvatarImage src={officer.photo_url} alt="" />
        : <AvatarFallback aria-hidden="true">{officerInitials(officer.full_name || officer.email)}</AvatarFallback>}
    </Avatar>
  )
}

/** The account's status when it is not simply active, and whether they have the app open. */
export function OfficerPresence({ officer }: { officer: ListedOfficer }) {
  const status = officerAccountStatus(officer)
  if (status !== "Active") return <StatusBadge status={status.toLowerCase()} />
  return officer.is_online
    ? <span className="text-row">Online</span>
    : <span className="text-caption text-muted-foreground max-nav:sr-only">Offline</span>
}

/** The four cells of an officer, for a `ListRow` or the row below. */
export function OfficerCells({ officer }: { officer: ListedOfficer }) {
  const role = officerRoleLabel(officer.role)
  const team = teamLabel(officer.team)
  const access = extraAccess(officer)
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <OfficerFace officer={officer} />
        <span className="min-w-0">
          <span className="block break-words text-row">{officer.full_name || "No name"}</span>
          <span className="block break-words text-caption text-muted-foreground nav:hidden">
            {[role, access, team && (officer.is_team_head ? `${team}, Team Head` : team)].filter(Boolean).join(", ")}
          </span>
          <span className="hidden break-all text-caption text-muted-foreground nav:block">{officer.email}</span>
        </span>
      </span>
      <Cell className="hidden nav:block" title={role} detail={access || undefined} />
      <Cell className="hidden nav:block" title={team ?? undefined} detail={officer.is_team_head ? "Team Head" : team ? undefined : "No team"} />
      <span className="max-w-[45%] shrink-0 text-right nav:max-w-none nav:text-left"><OfficerPresence officer={officer} /></span>
    </>
  )
}

/** An officer who can be ticked, opened and acted on. The three stand beside each other, none inside another. */
export function OfficerPickRow({ officer, checked, onCheck, onOpen, children }: {
  officer: ListedOfficer
  checked: boolean
  onCheck: (checked: boolean) => void
  onOpen: () => void
  /** Its buttons, 44 by 44. */
  children: React.ReactNode
}) {
  return (
    <li className={cn(
      "relative flex min-w-0 items-center before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden nav:before:inset-x-4",
      checked && "bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))] [--sf:var(--primary-wash)]",
    )}>
      <TickBox label={`Select ${officerName(officer)}`} checked={checked} onCheck={onCheck} className="ml-1" />
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "flex min-h-[64px] w-full min-w-0 flex-1 items-center gap-3 py-2.5 pr-1 text-left focus-visible:outline-offset-[-3px] nav:grid nav:min-h-[60px] nav:gap-x-4 nav:py-2",
          !checked && "hover:bg-muted/50 active:bg-muted",
          OFFICER_COLUMNS,
        )}
      >
        <OfficerCells officer={officer} />
      </button>
      <div className="flex shrink-0 items-center gap-2 pr-1.5 nav:w-[11.5rem] nav:justify-end nav:pr-3">{children}</div>
    </li>
  )
}

/** A tick box whose whole 44 by 44 square takes the tap. */
export function TickBox({ label, checked, onCheck, className }: { label: string; checked: boolean; onCheck: (checked: boolean) => void; className?: string }) {
  return (
    <label className={cn("grid h-11 w-11 shrink-0 cursor-pointer place-items-center", className)}>
      <input type="checkbox" aria-label={label} checked={checked} onChange={event => onCheck(event.target.checked)} className="h-5 w-5 accent-foreground" />
    </label>
  )
}

/** A line of its own at the top of a group. */
export function GroupNote({ children }: { children: React.ReactNode }) {
  return <li className="px-3.5 py-2.5 text-caption text-muted-foreground nav:px-4">{children}</li>
}

export type OfficerMenuItem = {
  label: string
  run: () => void
  disabled?: boolean
  /** Deleting: red, with its bin. */
  danger?: boolean
  /** Left out where the row has room for a button of its own. */
  phoneOnly?: boolean
}

/**
 * "More for Ada": what can be done with one officer.
 *
 * Nearly every choice opens a dialog. It is started once the menu has gone and
 * the button has the focus back: started earlier, the closing menu took the
 * focus out of the dialog again, and the dialog had nowhere to return it.
 */
export function OfficerMenu({ name, items, pending = false, variant = "ghost", className }: {
  name: string
  items: (OfficerMenuItem | false | null | undefined)[]
  pending?: boolean
  variant?: ButtonProps["variant"]
  className?: string
}) {
  const trigger = React.useRef<HTMLButtonElement>(null)
  const chosen = React.useRef<(() => void) | null>(null)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant={variant} size="icon" className={className} aria-label={`More for ${name}`} pending={pending}>
          {!pending && <MoreVertical aria-hidden="true" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={event => {
          const run = chosen.current
          chosen.current = null
          if (!run) return
          event.preventDefault()
          trigger.current?.focus()
          run()
        }}
      >
        {items.map(item => item && (
          <DropdownMenuItem
            key={item.label}
            aria-label={`${item.label} ${name}`}
            disabled={item.disabled}
            className={cn(item.phoneOnly && "nav:hidden", item.danger && "text-destructive-text focus:text-destructive-text")}
            onSelect={() => { chosen.current = item.run }}
          >
            {item.danger && <Trash2 className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
