"use client"

import { ShieldCheck, Users } from "lucide-react"
import { toast } from "sonner"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { useOscarTeam, useSetOscarSubLead, type OscarTeamMember } from "@/hooks/useOscarTeam"
import { notifyError } from "@/lib/notify"
import type { UnitAccessLevel, UnitSlug } from "@/lib/unit-access"

const LEVEL_LABEL: Record<UnitAccessLevel, string> = { head: "Team Lead", sub_lead: "Sub-Team Lead", member: "Team Member" }
const LEVEL_BADGE: Record<UnitAccessLevel, "default" | "secondary" | "outline"> = { head: "default", sub_lead: "secondary", member: "outline" }

function initials(name: string | null) {
  return (name ?? "").split(" ").filter(Boolean).map(part => part[0]).join("").toUpperCase().slice(0, 2) || "??"
}

/**
 * An Oscar's team: who leads, who assists, who serves. The Team Lead, admins
 * and the Head of Command choose and remove Sub-Team Leads here; the HOP of an
 * open programme can remove one. The Den has its own
 * version of this list (DenTeam).
 */
export default function UnitTeam({ unitSlug, className }: { unitSlug: UnitSlug; className?: string }) {
  const team = useOscarTeam(unitSlug)
  const setSubLead = useSetOscarSubLead(unitSlug)
  // Not on this database yet.
  if (team.data === null) return null

  const members = team.data ?? []
  const canChoose = members.some(member => member.can_change)

  const change = (member: OscarTeamMember) => {
    const makeSubLead = member.access_level !== "sub_lead"
    const name = member.full_name ?? "The officer"
    setSubLead.mutate({ userId: member.user_id, makeSubLead }, {
      onSuccess: () => toast.success(makeSubLead ? `${name} is now a Sub-Team Lead` : `${name} is no longer a Sub-Team Lead`),
      onError: error => notifyError(error, "Could not change this officer's level"),
    })
  }

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Users className="h-5 w-5" aria-hidden="true" />
          Team
          {members.length > 0 && <Badge variant="outline">{members.length}</Badge>}
        </CardTitle>
        <CardDescription>
          {canChoose
            ? "Choose who assists the Team Lead. A Sub-Team Lead helps run the unit, and is on every open programme and in every chat group."
            : "The Team Lead chooses Sub-Team Leads. Admins and the Head of Command can choose and remove them in any unit."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ListState
          query={team}
          isEmpty={members.length === 0}
          errorTitle="Could not load the team"
          empty={<EmptyState icon={Users} title="No members yet" description="Officers appear here once they are added to the unit." className="py-8" />}
        >
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {members.map(member => {
              const subLead = member.access_level === "sub_lead"
              const name = member.full_name ?? "Officer"
              return (
                <li key={member.user_id} className="flex items-center gap-3 rounded-xl border bg-card p-2.5">
                  <Avatar className="h-9 w-9 shrink-0">
                    {member.photo_url && <AvatarImage src={member.photo_url} alt="" />}
                    <AvatarFallback className="text-xs">{initials(member.full_name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{name}</p>
                    <Badge variant={LEVEL_BADGE[member.access_level] ?? "outline"} className="mt-0.5">
                      {member.access_level === "head" && <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />}
                      {LEVEL_LABEL[member.access_level] ?? member.access_level}
                    </Badge>
                    {member.set_by_leadership && <p className="mt-0.5 text-xs text-muted-foreground">Set by leadership</p>}
                  </div>
                  {member.can_change && (
                    <Button
                      variant="ghost"
                      className="h-11 shrink-0 px-3 text-xs"
                      aria-label={subLead ? `Remove ${name} as Sub-Team Lead` : `Make ${name} a Sub-Team Lead`}
                      pending={setSubLead.isPending && setSubLead.variables?.userId === member.user_id}
                      disabled={setSubLead.isPending}
                      onClick={() => change(member)}
                    >
                      {subLead ? "Remove sub-lead" : "Make sub-lead"}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </ListState>
      </CardContent>
    </Card>
  )
}
