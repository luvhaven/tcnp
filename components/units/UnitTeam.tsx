"use client"

import { toast } from "sonner"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { useOscarTeam, useSetOscarSubLead, type OscarTeamMember } from "@/hooks/useOscarTeam"
import { notifyError } from "@/lib/notify"
import type { UnitAccessLevel, UnitSlug } from "@/lib/unit-access"

const LEVEL_LABEL: Record<UnitAccessLevel, string> = { head: "Team Lead", sub_lead: "Sub-Team Lead", member: "Team Member" }

function initials(name: string | null) {
  return (name ?? "").split(" ").filter(Boolean).map(part => part[0]).join("").toUpperCase().slice(0, 2) || "??"
}

/**
 * An Oscar's team: who leads, who assists, who serves. The Team Lead, admins
 * and the Head of Command choose Sub-Team Leads here. The Den has its own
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
      onSuccess: () => toast.success(`${name} is now a ${makeSubLead ? "Sub-Team Lead" : "Team Member"}`),
      onError: error => notifyError(error, "Could not change this officer's level"),
    })
  }

  return (
    <Section title="Team" count={team.data ? members.length : undefined} className={className}>
      <p className="mb-3 max-w-prose px-2 text-body text-muted-foreground nav:px-0">
        {canChoose
          ? "Choose who assists the Team Lead. A Sub-Team Lead helps run the unit, and is on every open programme and in every chat group."
          : "The Team Lead chooses Sub-Team Leads. Admins and the Head of Command have the final say."}
      </p>
      <ListState
        query={team}
        isEmpty={members.length === 0}
        errorTitle="The team did not load"
        empty={<EmptyState title="No members yet" description="Officers appear here once they are added to the unit." />}
      >
        <Rows>
          {members.map(member => {
            const subLead = member.access_level === "sub_lead"
            const name = member.full_name ?? "Officer"
            const level = LEVEL_LABEL[member.access_level] ?? member.access_level
            return (
              <Row
                key={member.user_id}
                title={name}
                detail={member.set_by_leadership ? <>{level}<span className="block">Set by leadership</span></> : level}
                leading={(
                  <Avatar>
                    {member.photo_url && <AvatarImage src={member.photo_url} alt="" />}
                    <AvatarFallback>{initials(member.full_name)}</AvatarFallback>
                  </Avatar>
                )}
                menu={member.can_change && (
                  <Button
                    type="button" variant="outline" size="sm" className="mr-2"
                    aria-label={subLead ? `Make ${name} a Team Member` : `Make ${name} a Sub-Team Lead`}
                    pending={setSubLead.isPending && setSubLead.variables?.userId === member.user_id}
                    disabled={setSubLead.isPending}
                    onClick={() => change(member)}
                  >
                    {subLead ? "Make member" : "Make sub-lead"}
                  </Button>
                )}
              />
            )
          })}
        </Rows>
      </ListState>
    </Section>
  )
}
