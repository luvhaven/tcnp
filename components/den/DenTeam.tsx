"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { DEN_TEAM_QUERY_KEY, useDenTeam, type DenTeamMember } from "@/hooks/useDenTeam"
import { DEN_ACCESS_LABEL } from "@/lib/den"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"

type Props = {
  /** Head of November (Den) or a platform admin: may appoint Sub-Team Leads. */
  canManage: boolean
  onOpenProfile: (member: DenTeamMember) => void
}

export function initialsOf(name: string | null | undefined) {
  if (!name) return "??"
  return name.split(" ").filter(Boolean).map(part => part[0]).join("").toUpperCase().slice(0, 2)
}

/**
 * The Den team at a glance: who leads, who coordinates, who serves. The head
 * appoints Sub-Team Leads here; the level is stored on the unit membership,
 * never on the officer's role.
 */
export default function DenTeam({ canManage, onOpenProfile }: Props) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const teamQuery = useDenTeam()
  const { data } = teamQuery

  const setLevel = useMutation({
    mutationFn: async ({ member, level }: { member: DenTeamMember; level: "member" | "sub_lead" }) => {
      if (!member.membershipId) throw new UserFacingError("This officer has no Den membership record yet.")
      const { data: updated, error } = await (supabase as any)
        .from("unit_memberships")
        .update({ access_level: level })
        .eq("id", member.membershipId)
        .select("id")
      if (error) throw error
      // RLS filters rather than errors: no row back means nothing was changed.
      if (!updated?.length) throw new UserFacingError("You are not allowed to change this officer's level.")
      return { member, level }
    },
    onSuccess: ({ member, level }) => {
      queryClient.invalidateQueries({ queryKey: DEN_TEAM_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: ["unit-access"] })
      toast.success(
        level === "sub_lead"
          ? `${member.full_name ?? "Officer"} is now a Sub-Team Lead`
          : `${member.full_name ?? "Officer"} is now a Team Member`,
      )
    },
    onError: (error) => notifyError(error, "Could not change this officer's level"),
  })

  const members = data?.members ?? []

  return (
    <Section title="Den team" count={data ? members.length : undefined}>
      <ListState
        query={teamQuery}
        isEmpty={members.length === 0}
        errorTitle="The Den team did not load"
        empty={<EmptyState title="No Den officers yet" description="Officers appear here once they are registered under November (Den)." />}
      >
        <Rows>
          {members.map(member => {
            const canChange = canManage && data?.unitRegistered && member.membershipId && member.level !== "head"
            const pending = setLevel.isPending && setLevel.variables?.member.id === member.id
            return (
              <Row
                key={member.id}
                title={member.full_name ?? "Unnamed officer"}
                detail={DEN_ACCESS_LABEL[member.level]}
                leading={(
                  <Avatar>
                    {member.photo_url && <AvatarImage src={member.photo_url} alt="" />}
                    <AvatarFallback>{initialsOf(member.full_name)}</AvatarFallback>
                  </Avatar>
                )}
                onOpen={() => onOpenProfile(member)}
                menu={canChange && (
                  <Button
                    type="button" variant="outline" size="sm" className="mr-2"
                    pending={pending}
                    disabled={setLevel.isPending}
                    onClick={() => setLevel.mutate({ member, level: member.level === "sub_lead" ? "member" : "sub_lead" })}
                  >
                    {member.level === "sub_lead" ? "Make member" : "Make sub-lead"}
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
