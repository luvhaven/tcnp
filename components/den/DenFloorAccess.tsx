"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { ListState } from "@/components/ui/list-state"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import ChooseProgramme from "@/components/den/ChooseProgramme"
import { FormWindow, PanelRow } from "@/components/nests/parts"
import { Rows, Section } from "@/components/route/PageParts"
import { initialsOf } from "@/components/den/DenTeam"
import { useDenTeam, type DenTeamMember } from "@/hooks/useDenTeam"
import { DEN_FLOOR_GRANTS_KEY, DEN_UNIT_SLUG, describeProgrammeStanding, type DenFloorCandidate } from "@/lib/den"
import { notifyError, UserFacingError } from "@/lib/notify"
import { PROGRAM_ADDITIONS_KEY } from "@/lib/program-additions"
import { createClient } from "@/lib/supabase/client"

type Props = {
  selectedProgram: string // 'all' or a program id
  programName: string | null
  currentUserId: string | null
}

/**
 * The Den's team for one programme, in the order the work happens:
 *   1. an officer is added to the programme — at once if they accepted its
 *      availability request, otherwise after leadership approves;
 *   2. once on the programme, the Den head switches on floor access (publish
 *      menus, take a Papa's order) for the officers who need it.
 * The database enforces both steps; this card only makes them easy to do.
 */
export default function DenFloorAccess({ selectedProgram, programName, currentUserId }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const teamQuery = useDenTeam()
  const team = teamQuery.data
  const scoped = selectedProgram !== "all"
  const programLabel = programName ?? "this programme"

  const [needsReason, setNeedsReason] = useState<DenTeamMember | null>(null)
  const [reason, setReason] = useState("")

  const candidates = useQuery({
    queryKey: [...DEN_FLOOR_GRANTS_KEY, "candidates", selectedProgram],
    enabled: scoped,
    queryFn: async () => {
      const { data, error } = await db.rpc("den_floor_candidates", { target_program: selectedProgram })
      if (error) throw error
      return new Map<string, DenFloorCandidate>((data ?? []).map((row: DenFloorCandidate) => [row.user_id, row]))
    },
  })

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: DEN_FLOOR_GRANTS_KEY })
    queryClient.invalidateQueries({ queryKey: PROGRAM_ADDITIONS_KEY })
  }

  const addToProgramme = useMutation({
    mutationFn: async ({ member, why }: { member: DenTeamMember; why?: string }) => {
      const res = await fetch("/api/program-additions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ program_id: selectedProgram, user_id: member.id, unit_slug: DEN_UNIT_SLUG, reason: why }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new UserFacingError(body.error || "Could not add this officer to the programme")
      return { member, outcome: body.outcome as "added" | "pending", already: body.already === true, chatRestored: body.chat_restored === true }
    },
    onSuccess: ({ member, outcome, already, chatRestored }) => {
      refresh()
      setNeedsReason(null)
      setReason("")
      const name = member.full_name ?? "Officer"
      toast.success(outcome === "added"
        ? already
          ? `${name} is already on ${programLabel}.${chatRestored ? " They are back in the programme chat." : ""}`
          : `${name} is now on ${programLabel}`
        : `Sent for approval: ${name} will join ${programLabel} once leadership approves`)
    },
    onError: (error) => notifyError(error, "Could not add this officer to the programme"),
  })

  const setGrant = useMutation({
    mutationFn: async ({ userId, grant }: { userId: string; name: string; grant: boolean }) => {
      if (grant) {
        const { error } = await db.from("den_floor_grants").insert([{
          program_id: selectedProgram,
          user_id: userId,
          granted_by: currentUserId,
        }])
        if (error) throw error
      } else {
        const { data, error } = await db.from("den_floor_grants")
          .delete()
          .eq("program_id", selectedProgram)
          .eq("user_id", userId)
          .select("id")
        if (error) throw error
        if (!data?.length) throw new UserFacingError("You are not allowed to change this officer's access.")
      }
    },
    onSuccess: (_result, { name, grant }) => {
      refresh()
      toast.success(grant ? `${name} can now do floor work for ${programLabel}` : `Floor access removed for ${name}`)
    },
    onError: (error) => notifyError(error, "Could not change this officer's access"),
  })

  // The head already has full Den access through their role; listing them
  // would only offer controls that change nothing.
  const members = (team?.members ?? []).filter(member => member.level !== "head")
  const availableMembers = members.filter(member => describeProgrammeStanding(candidates.data?.get(member.id)).state === "available")

  const addAllAvailable = useMutation({
    mutationFn: async () => {
      let added = 0
      for (const member of availableMembers) {
        const res = await fetch("/api/program-additions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ program_id: selectedProgram, user_id: member.id, unit_slug: DEN_UNIT_SLUG }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new UserFacingError(`${member.full_name ?? "An officer"}: ${body.error || "could not be added"}`)
        added += 1
      }
      return added
    },
    onSuccess: (added) => { refresh(); toast.success(`${added} ${added === 1 ? "officer" : "officers"} added to ${programLabel}`) },
    // Officers before the failing one were added; refresh so the list shows them.
    onError: (error) => { refresh(); notifyError(error, "Not everyone could be added") },
  })

  return (
    <Section
      title="On this programme"
      actions={scoped && availableMembers.length > 1 && (
        <Button type="button" size="sm" variant="outline" pending={addAllAvailable.isPending} disabled={addToProgramme.isPending} onClick={() => addAllAvailable.mutate()}>
          Add all {availableMembers.length} available
        </Button>
      )}
    >
      {!scoped ? (
        <ChooseProgramme description="The team is set one programme at a time." className="rounded-xl bg-card" />
      ) : (
        // Both lists are needed: without the team, "No Den officers to add" would be a guess.
        <ListState
          query={team === undefined ? teamQuery : candidates}
          isEmpty={members.length === 0}
          errorTitle="The programme team did not load"
          empty={<EmptyState title="No Den officers to add yet" />}
        >
          <p className="mb-2 px-2 text-caption text-muted-foreground nav:px-0">Add the officers this programme needs. Then switch on floor access for those who publish menus and take meal orders.</p>
          <Rows>
            {members.map(member => {
              const candidate = candidates.data?.get(member.id)
              const standing = describeProgrammeStanding(candidate)
              const granted = Boolean(candidate?.granted)
              const name = member.full_name ?? "Officer"
              const adding = addToProgramme.isPending && addToProgramme.variables?.member.id === member.id
              return (
                <PanelRow key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
                    <Avatar>
                      {member.photo_url && <AvatarImage src={member.photo_url} alt="" />}
                      <AvatarFallback>{initialsOf(member.full_name)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="break-words text-row">{name}</p>
                      <p className="mt-0.5 break-words text-caption text-muted-foreground">{standing.label}</p>
                    </div>
                  </div>
                  {standing.state === "on_programme" && (
                    <label className="ml-auto flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 text-caption">
                      Floor access
                      <Switch
                        aria-label={`Floor access for ${name}`}
                        checked={granted}
                        disabled={setGrant.isPending && setGrant.variables?.userId === member.id}
                        onCheckedChange={(next) => setGrant.mutate({ userId: member.id, name, grant: next })}
                      />
                    </label>
                  )}
                  {standing.state === "pending" && <Badge variant="secondary" className="ml-auto">Awaiting approval</Badge>}
                  {standing.state === "available" && (
                    <Button type="button" size="sm" variant="dark" className="ml-auto" pending={adding} disabled={addToProgramme.isPending} onClick={() => addToProgramme.mutate({ member })}>Add to programme</Button>
                  )}
                  {standing.state === "not_available" && (
                    <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={addToProgramme.isPending} onClick={() => { setNeedsReason(member); setReason("") }}>Ask to add</Button>
                  )}
                </PanelRow>
              )
            })}
          </Rows>
        </ListState>
      )}

      <FormWindow
        open={Boolean(needsReason)}
        onClose={() => setNeedsReason(null)}
        title={`Add ${needsReason?.full_name ?? "this officer"} to ${programLabel}`}
        description="They did not say they were available, so an executive, an admin or the Head of Command must approve. If you are one of them, the officer is added straight away."
        dirty={Boolean(reason.trim())}
        onSubmit={() => { if (needsReason && reason.trim()) addToProgramme.mutate({ member: needsReason, why: reason.trim() }) }}
        pending={addToProgramme.isPending}
        disabled={!reason.trim()}
        submitLabel="Send for approval"
      >
        <Field label="Why are they needed?" required id="den-addition-reason">
          {control => (
            <Textarea {...control} required maxLength={500} placeholder="We are two officers short for the Saturday evening service." value={reason} onChange={(event) => setReason(event.target.value)} />
          )}
        </Field>
      </FormWindow>
    </Section>
  )
}
