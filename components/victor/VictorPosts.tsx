"use client"

import { Sparkles } from "lucide-react"
import { UserFacingError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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

  const initialiseVenue = () => action("initialise", "Posts A–F are ready.", async () => {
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
    if (!deployment) throw new UserFacingError("Set up posts A–F for this venue first.")
    await mustSave(db.from("unit_deployments").update(patch).eq("id", deployment.id).select("id"))
  }, [victorOpsKeys.desk])

  // Without the unit's record the posts are never read, which would look like endless loading.
  if (!unitId) return <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">The Victor unit is not set up yet. Ask an administrator to add it.</p>

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
          <div><CardTitle className="text-base">Priority positions A–F</CardTitle><CardDescription className="text-caption">{canManage ? "Choose the officer covering each position at this theatre." : "The officer covering each position at this theatre."}</CardDescription></div>
          {canManage && postsQuery.data !== undefined && posts.length < 6 && <Button size="sm" className="gap-1.5 text-caption" onClick={() => void initialiseVenue()} pending={isBusy("initialise")}>{!isBusy("initialise") && <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}Set up A–F</Button>}
        </CardHeader>
        <CardContent>
          <ListState query={postsQuery} isEmpty={posts.length === 0} errorTitle="The posts could not be loaded" empty={<div className="rounded-xl border border-dashed p-8 text-center text-caption text-muted-foreground">Priority positions have not been set up for this venue.</div>}>
            {officers.isError && !officers.data && <p role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-caption text-destructive">The officers&apos; names could not be loaded.<Button type="button" size="sm" variant="outline" pending={officers.isFetching} onClick={() => void officers.refetch()}>Retry</Button></p>}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {posts.map((post) => {
                const { primary, others } = postHolders(post.assignments)
                const listed = (officers.data ?? []).some((officer) => officer.id === primary?.user_id)
                return (
                  <div key={post.id} className="rounded-xl border bg-muted/10 p-3">
                    <div className="flex items-center justify-between"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-primary">{post.code}</span><Badge variant="outline" className="text-caption">{post.status || "open"}</Badge></div>
                    <p className="mt-2 text-caption font-semibold">{post.label}</p>
                    <Select value={primary?.user_id || "unassigned"} onValueChange={(value) => void assignPost(post, value)} disabled={!canManage || isBusy(`post:${post.id}`)}>
                      <SelectTrigger aria-label={`Officer on position ${post.code}`} className="mt-3 h-9 text-caption"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unassigned">Nobody assigned</SelectItem>
                        {/* Someone no longer active still holds the post until it is given away. */}
                        {primary && !listed && <SelectItem value={primary.user_id}>{nameOf(primary.user_id)}</SelectItem>}
                        {(officers.data ?? []).map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || "Unnamed officer"}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {others.length > 0 && (
                      <ul className="mt-2 space-y-1 text-caption text-muted-foreground" aria-label={`Also on position ${post.code}`}>
                        {others.map((other) => (
                          <li key={other.id} className="flex flex-wrap items-center justify-between gap-2">
                            <span>{nameOf(other.user_id)} ({other.assignment_role === "primary" ? "previous officer" : other.assignment_role})</span>
                            {canManage && other.assignment_role === "primary" && <Button type="button" size="sm" variant="outline" className="text-caption" pending={isBusy(`post:${post.id}`)} onClick={() => void takeOff(post, other)}>Take off</Button>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          </ListState>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-sm">Venue readiness</CardTitle><CardDescription className="text-caption">The Victor head&apos;s estimate. Check the required tasks before calling the venue ready.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {deployment ? (
            <>
              <div>
                <div className="mb-1.5 flex items-center justify-between text-caption"><span className="text-muted-foreground">Estimated readiness</span><strong>{deployment.readiness || 0}%</strong></div>
                <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-success transition-all" style={{ width: `${deployment.readiness || 0}%` }} /></div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="victor-venue-status" className="text-caption">Operational status</Label>
                <Select value={deployment.status || "planned"} onValueChange={(value) => void updateDeployment({ status: value })} disabled={!canManage || isBusy("deployment")}>
                  <SelectTrigger id="victor-venue-status" className="h-9 text-caption"><SelectValue /></SelectTrigger>
                  <SelectContent>{["planned", "briefing", "ready", "live", "complete", "blocked"].map((value) => <SelectItem key={value} value={value}>{value.charAt(0).toUpperCase() + value.slice(1)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {canManage && <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Estimated readiness">{[25, 75, 100].map((value) => <Button key={value} type="button" size="sm" variant="outline" className="text-caption" aria-pressed={deployment.readiness === value} disabled={isBusy("deployment")} onClick={() => void updateDeployment({ readiness: value })}>{value}%</Button>)}</div>}
            </>
          ) : <div className="rounded-xl border border-dashed p-5 text-center text-caption text-muted-foreground">Set up posts A–F to start tracking this venue.</div>}
        </CardContent>
      </Card>
    </div>
  )
}
