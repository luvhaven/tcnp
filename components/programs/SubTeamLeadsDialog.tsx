"use client"

import { Users } from "lucide-react"
import { toast } from "sonner"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { useOscarSubLeads, useRemoveOscarSubLead, type OscarSubLead } from "@/hooks/useOscarTeam"
import { notifyError } from "@/lib/notify"

function initials(name: string | null) {
  return (name ?? "").split(" ").filter(Boolean).map(part => part[0]).join("").toUpperCase().slice(0, 2) || "??"
}

/**
 * The Sub-Team Leads of every Oscar, each with a Remove button. They are on
 * every open programme automatically, and a programme's HOP cannot open the
 * Oscars' own pages, so the HOP removes one here. Administrators, executives
 * and the Head of Command see the same list. The database decides who is
 * listed and checks every removal (oscar_sub_leads, set_oscar_sub_lead).
 */
export default function SubTeamLeadsDialog({ program, onClose }: {
  /** The programme it was opened from; null keeps the dialog closed. */
  program: { id: string; name: string } | null
  onClose: () => void
}) {
  const confirm = useConfirm()
  const subLeads = useOscarSubLeads(Boolean(program))
  const remove = useRemoveOscarSubLead()
  const rows = subLeads.data ?? []

  const removeOne = async (row: OscarSubLead) => {
    const name = row.full_name ?? "This officer"
    const oscar = row.unit_name ?? "their Oscar"
    if (!await confirm({
      title: `Remove ${name} as Sub-Team Lead?`,
      message: `${name} becomes a Team Member of ${oscar} again, and comes off every open Programme and chat group they were on only as a Sub-Team Lead.`,
      confirmText: "Remove",
      variant: "destructive",
    })) return
    remove.mutate({ unitSlug: row.unit_slug, userId: row.user_id }, {
      onSuccess: () => toast.success(`${name} is no longer a Sub-Team Lead`),
      onError: error => notifyError(error, "Could not remove this Sub-Team Lead"),
    })
  }

  return (
    <Dialog open={Boolean(program)} onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" aria-hidden="true" />
            Sub-Team Leads
          </DialogTitle>
          <DialogDescription>
            Every Sub-Team Lead is on {program?.name ?? "this Programme"} and in its chat groups automatically. Removing one makes them a Team Member of their Oscar again.
          </DialogDescription>
        </DialogHeader>
        {subLeads.data === null ? (
          <p className="py-6 text-center text-sm text-muted-foreground">This is not available yet. Please try again later.</p>
        ) : (
          <ListState
            query={subLeads}
            isEmpty={rows.length === 0}
            errorTitle="Could not load the Sub-Team Leads"
            empty={<EmptyState icon={Users} title="No Sub-Team Leads" description="No Oscar has a Sub-Team Lead at the moment." className="py-8" />}
          >
            <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
              {rows.map(row => {
                const name = row.full_name ?? "Officer"
                return (
                  <li key={`${row.unit_slug}:${row.user_id}`} className="flex items-center gap-3 rounded-xl border bg-card p-2.5">
                    <Avatar className="h-9 w-9 shrink-0">
                      {row.photo_url && <AvatarImage src={row.photo_url} alt="" />}
                      <AvatarFallback className="text-xs">{initials(row.full_name)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {row.unit_name ?? row.unit_slug}{row.set_by_leadership ? " · Set by leadership" : ""}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      className="h-11 shrink-0 px-3 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                      aria-label={`Remove ${name} as Sub-Team Lead of ${row.unit_name ?? row.unit_slug}`}
                      pending={remove.isPending && remove.variables?.userId === row.user_id && remove.variables?.unitSlug === row.unit_slug}
                      disabled={remove.isPending}
                      onClick={() => { void removeOne(row) }}
                    >
                      Remove
                    </Button>
                  </li>
                )
              })}
            </ul>
          </ListState>
        )}
      </DialogContent>
    </Dialog>
  )
}
