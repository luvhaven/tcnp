"use client"

import { UserFacingError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelNotice, PanelRow, WarningText } from "@/components/units/panel-parts"
import { postHolders, useVictorOfficers, useVictorPosts, victorOpsKeys, type Row, type VictorAction } from "@/components/victor/victor-ops-data"

export type VictorSectionProps = {
  venue: Row
  canManage: boolean
  currentUserId: string | null
  action: VictorAction
  isBusy: (key: string) => boolean
}

const POST_CODES = ["A", "B", "C", "D", "E", "F"] as const

/**
 * Puts an officer on a post, or clears it. The new officer goes on first and
 * the old one comes off after, so a signal lost in between leaves the post with
 * two names, never with none. Relief and support officers stay where they are.
 */
export async function reassignPost(db: any, post: { id: string; code: string }, userId: string | null, assignedBy: string | null) {
  if (userId) {
    const { error } = await db.from("operational_post_assignments").upsert(
      { post_id: post.id, user_id: userId, assignment_role: "primary", assigned_by: assignedBy, assigned_at: new Date().toISOString() },
      { onConflict: "post_id,user_id" },
    )
    if (error) throw error
  }
  let previous = db.from("operational_post_assignments").delete().eq("post_id", post.id).eq("assignment_role", "primary")
  if (userId) previous = previous.neq("user_id", userId)
  if (!userId) {
    await mustSave(previous.select("id"))
    return
  }
  const { error } = await previous
  if (error) throw new UserFacingError(`The new officer is on position ${post.code}, but the previous one could not be taken off. Take them off below.`)
}

export default function VictorPosts({ venue, deployment, unitId, canManage, currentUserId, action, isBusy }: VictorSectionProps & { deployment: Row | undefined; unitId: string | null }) {
  const db = createClient() as any
  const postsQuery = useVictorPosts(venue.id, unitId)
  const officers = useVictorOfficers()
  const posts = postsQuery.data ?? []
  const nameOf = (userId: string) => officers.data?.find((officer) => officer.id === userId)?.full_name || "An officer"

  const initialiseVenue = () => action("initialise", "Positions A to F are ready.", async () => {
    if (!unitId) throw new UserFacingError("The Victor unit is not set up yet.")
    const { error: deploymentError } = await db.from("unit_deployments").upsert({
      program_venue_id: venue.id,
      unit_id: unitId,
      status: "planned",
      readiness: 0,
      lead_user_id: currentUserId,
      created_by: currentUserId,
    }, { onConflict: "program_venue_id,unit_id", ignoreDuplicates: true })
    if (deploymentError) throw deploymentError
    const missing = POST_CODES.filter((code) => !posts.some((post) => post.code === code)).map((code) => ({
      program_venue_id: venue.id,
      unit_id: unitId,
      code,
      label: `Priority Position ${code}`,
      capacity: 1,
      status: "open",
      created_by: currentUserId,
    }))
    if (missing.length > 0) {
      const { error } = await db.from("operational_posts").insert(missing)
      if (error) throw error
    }
  }, [victorOpsKeys.posts(venue.id), victorOpsKeys.desk])

  const assignPost = (post: Row, value: string) => {
    const userId = value === "unassigned" ? null : value
    return action(`post:${post.id}`, userId ? `Position ${post.code} is now ${nameOf(userId)}.` : `Position ${post.code} cleared.`,
      () => reassignPost(db, { id: post.id, code: post.code }, userId, currentUserId), [victorOpsKeys.posts(venue.id)])
  }

  const takeOff = (post: Row, assignment: Row) => action(`post:${post.id}`, `${nameOf(assignment.user_id)} was taken off position ${post.code}.`, async () => {
    await mustSave(db.from("operational_post_assignments").delete().eq("id", assignment.id).select("id"))
  }, [victorOpsKeys.posts(venue.id)])

  const updateDeployment = (patch: Row) => action("deployment", "Venue readiness updated.", async () => {
    if (!deployment) throw new UserFacingError("Set up positions A to F for this venue first.")
    await mustSave(db.from("unit_deployments").update(patch).eq("id", deployment.id).select("id"))
  }, [victorOpsKeys.desk])

  // Without the unit's record the posts are never read, which would look like endless loading.
  if (!unitId) return <EmptyState title="The Victor unit is not set up yet" description="Ask an administrator to add it." />

  const uncovered = posts.filter((post) => !postHolders(post.assignments).primary).length

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <Section title="Priority positions A to F" actions={uncovered > 0 && <WarningText>{uncovered} without an officer</WarningText>}>
        <ListState
          query={postsQuery}
          isEmpty={posts.length === 0}
          errorTitle="The posts could not be loaded"
          empty={<EmptyState title="No positions here yet" description={canManage ? "Set up positions A to F, then choose who covers each one." : "The Victor head sets up the positions for this venue."} />}
        >
          {officers.isError && !officers.data && (
            <PanelNotice role="alert" className="mb-3" onRetry={() => void officers.refetch()} retrying={officers.isFetching}>The officers&apos; names could not be loaded.</PanelNotice>
          )}
          <Rows>
            {posts.map((post) => {
              const { primary, others } = postHolders(post.assignments)
              const listed = (officers.data ?? []).some((officer) => officer.id === primary?.user_id)
              return (
                <PanelRow key={post.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
                    <span className="w-6 shrink-0 text-center text-title">{post.code}</span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-row">{post.label}</p>
                      {!primary
                        ? <WarningText>Nobody assigned</WarningText>
                        : !canManage
                          && <p className="break-words text-caption text-muted-foreground">{nameOf(primary.user_id)}</p>}
                      {post.status && post.status !== "open" && <p className="text-caption text-muted-foreground">{post.status.charAt(0).toUpperCase() + post.status.slice(1)}</p>}
                    </div>
                    {canManage && (
                      <div className="w-full sm:w-64 sm:shrink-0">
                        <Select value={primary?.user_id || "unassigned"} onValueChange={(value) => void assignPost(post, value)} disabled={isBusy(`post:${post.id}`)}>
                          <SelectTrigger aria-label={`Officer on position ${post.code}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="unassigned">Nobody assigned</SelectItem>
                            {/* Someone no longer active still holds the post until it is given away. */}
                            {primary && !listed && <SelectItem value={primary.user_id}>{nameOf(primary.user_id)}</SelectItem>}
                            {(officers.data ?? []).map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || "Unnamed officer"}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                  {others.length > 0 && (
                    <ul className="mt-2 space-y-1 text-caption text-muted-foreground sm:pl-9" aria-label={`Also on position ${post.code}`}>
                      {others.map((other) => (
                        <li key={other.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 break-words">{nameOf(other.user_id)} ({other.assignment_role === "primary" ? "previous officer" : other.assignment_role})</span>
                          {canManage && other.assignment_role === "primary" && <Button type="button" size="sm" variant="outline" pending={isBusy(`post:${post.id}`)} onClick={() => void takeOff(post, other)}>Take off</Button>}
                        </li>
                      ))}
                    </ul>
                  )}
                </PanelRow>
              )
            })}
          </Rows>
        </ListState>
        {canManage && postsQuery.data !== undefined && posts.length < 6 && (
          <Button type="button" variant="dark" className="mt-3" onClick={() => void initialiseVenue()} pending={isBusy("initialise")}>{posts.length === 0 ? "Set up A to F" : "Add the missing positions"}</Button>
        )}
      </Section>

      <Section title="Venue readiness">
        {deployment ? (
          <div className="space-y-4 rounded-xl bg-card p-4 [--sf:var(--card)]">
            <div>
              <p className="flex items-baseline justify-between gap-3"><span className="text-body">Estimated readiness</span><strong className="text-title tabular-nums">{deployment.readiness || 0}%</strong></p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-foreground" style={{ width: `${deployment.readiness || 0}%` }} /></div>
            </div>
            {canManage && (
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="Estimated readiness">
                {[25, 75, 100].map((value) => <Button key={value} type="button" variant={deployment.readiness === value ? "dark" : "outline"} aria-pressed={deployment.readiness === value} disabled={isBusy("deployment")} onClick={() => void updateDeployment({ readiness: value })}>{value}%</Button>)}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="victor-venue-status">Operational status</Label>
              <Select value={deployment.status || "planned"} onValueChange={(value) => void updateDeployment({ status: value })} disabled={!canManage || isBusy("deployment")}>
                <SelectTrigger id="victor-venue-status"><SelectValue /></SelectTrigger>
                <SelectContent>{["planned", "briefing", "ready", "live", "complete", "blocked"].map((value) => <SelectItem key={value} value={value}>{value.charAt(0).toUpperCase() + value.slice(1)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <p className="text-caption text-muted-foreground">The Victor head&apos;s estimate. Check the required tasks before calling the venue ready.</p>
          </div>
        ) : <p className="px-2 text-body text-muted-foreground nav:px-0">Set up positions A to F to start tracking this venue.</p>}
      </Section>
    </div>
  )
}
