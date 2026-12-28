"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Rows, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { Comments } from "@/components/recognition/Comments"
import StarInput from "@/components/recognition/StarInput"
import { Stars } from "@/components/tango/DriverProfileDialog"
import { notifyError } from "@/lib/notify"
import { RecognitionLoadError } from "@/components/recognition/RecognitionLoadError"

type Unit = { id: string; slug: string; name: string; description: string | null }
type Rating = { unit_id: string; rater_id: string; rating: number; comment: string | null }

/** Officers rate departments other than their own, once a year (they can change it). Optional. */
export default function DepartmentRatings({ year, userId }: { year: number; userId: string | null }) {
  const supabase = createClient()
  const data = useQuery({
    queryKey: ["unit-ratings", year, userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const [units, mine, visible, summary] = await Promise.all([
        (supabase as any).from("units").select("id, slug, name, description").eq("is_active", true).order("name"),
        (supabase as any).from("unit_memberships").select("unit_id").eq("user_id", userId).eq("status", "active"),
        (supabase as any).from("unit_ratings").select("unit_id, rater_id, rating, comment").eq("year", year),
        (supabase as any).rpc("unit_rating_summary", { target_year: year }),
      ])
      // The error itself, not a stand-in: only a dropped connection is tried again by itself.
      for (const read of [units, mine, visible, summary]) if (read.error) throw read.error
      return {
        units: (units.data ?? []) as Unit[],
        myUnits: new Set<string>((mine.data ?? []).map((m: any) => m.unit_id)),
        ratings: (visible.data ?? []) as Rating[],
        summary: new Map<string, { ratings: number; average: number }>((summary.data ?? []).map((s: any) => [s.unit_id, { ratings: Number(s.ratings), average: Number(s.average) }])),
      }
    },
  })

  const [ratingId, setRatingId] = useState<string | null>(null)

  if (data.isPending) return <div role="status"><span className="sr-only">Loading</span><Skeleton className="h-48 w-full rounded-xl" /></div>
  if (data.isError && !data.data) return <RecognitionLoadError query={data} title="Could not load the departments" />

  const { units, myUnits, ratings, summary } = data.data
  const mineOf = (unitId: string) => ratings.find((r) => r.unit_id === unitId && r.rater_id === userId) ?? null
  const open = units.find((unit) => unit.id === ratingId) ?? null
  const toRate = units.filter((unit) => !myUnits.has(unit.id))
  const rated = toRate.filter((unit) => mineOf(unit.id)).length

  return (
    <div className="space-y-6">
      {data.isError && <PanelNotice onRetry={() => { void data.refetch() }} retrying={data.isFetching}>The ratings could not be refreshed and may be out of date.</PanelNotice>}
      <Section title="Departments" count={units.length}>
        <p className="mb-2.5 max-w-prose px-2 text-caption text-muted-foreground nav:px-0">
          You have rated {rated} of {toRate.length} for {year}. Rating is optional. Department heads read the comments; everyone sees the averages.
        </p>
        {units.length === 0 ? <EmptyState title="No departments to rate" /> : (
          <Rows>
            {units.map((unit) => {
              const own = myUnits.has(unit.id)
              const mine = mineOf(unit.id)
              const average = summary.get(unit.id) ?? null
              return (
                <PanelRow key={unit.id} className="py-3">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-row">{unit.name}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-caption text-muted-foreground">
                        <Stars value={average?.average ?? null} label={`${unit.name} average`} />
                        {average && <span>{average.ratings} rating{average.ratings === 1 ? "" : "s"}</span>}
                      </div>
                      {mine && !own && <p className="mt-0.5 text-caption">You gave {mine.rating} of 5</p>}
                    </div>
                    {own
                      ? <span className="shrink-0 text-caption text-muted-foreground">Your department</span>
                      : <Button type="button" variant="outline" className="shrink-0" aria-label={`${mine ? "Change your rating of" : "Rate"} ${unit.name}`} onClick={() => setRatingId(unit.id)}>{mine ? "Change" : "Rate"}</Button>}
                  </div>
                  <Comments open={own} items={ratings.filter((r) => r.unit_id === unit.id && r.rater_id !== userId && r.comment).map((r) => ({ key: r.rater_id, rating: r.rating, comment: r.comment! }))} />
                </PanelRow>
              )
            })}
          </Rows>
        )}
      </Section>
      {open && <RateDialog key={open.id} unit={open} year={year} userId={userId!} mine={mineOf(open.id)} onClose={() => setRatingId(null)} />}
    </div>
  )
}

function RateDialog({ unit, year, userId, mine, onClose }: { unit: Unit; year: number; userId: string; mine: Rating | null; onClose: () => void }) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const [rating, setRating] = useState(mine?.rating ?? 0)
  const [comment, setComment] = useState(mine?.comment ?? "")
  const changed = rating !== (mine?.rating ?? 0) || comment !== (mine?.comment ?? "")

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).from("unit_ratings").upsert(
        { unit_id: unit.id, rater_id: userId, year, rating, comment: comment.trim() || null, updated_at: new Date().toISOString() },
        { onConflict: "unit_id,rater_id,year" })
      if (error) throw error
    },
    onSuccess: () => { toast.success(`Your rating of ${unit.name} is saved`); void queryClient.invalidateQueries({ queryKey: ["unit-ratings", year] }); onClose() },
    onError: (error) => notifyError(error, "Your rating could not be saved"),
  })

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !save.isPending) onClose() }} dirty={changed}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rate {unit.name}</DialogTitle>
          <DialogDescription>{unit.description || `How this department served you in ${year}.`}</DialogDescription>
        </DialogHeader>
        <form className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); if (rating > 0) save.mutate() }}>
          <StarInput value={rating} onChange={setRating} label={`Rate ${unit.name}`} />
          <Field label={`Comment on ${unit.name}`}>
            {(control) => <Textarea {...control} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder="What went well, what could be better" />}
          </Field>
          <DialogFooter>
            <DialogClose size="lg">Cancel</DialogClose>
            <Button type="submit" size="lg" disabled={rating === 0} pending={save.isPending}>{mine ? "Update rating" : "Save rating"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
