"use client"

import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { NativeSelect } from "@/components/journeys/FormParts"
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
import { mustSave } from "@/lib/save-check"
import { todayInLagos } from "@/lib/lagos-date"
import { useProgrammes } from "@/lib/use-programmes"
import { RecognitionLoadError } from "@/components/recognition/RecognitionLoadError"
import { programmeToReview } from "@/components/recognition/recognition-logic"

type Programme = { id: string; name: string; status: string | null; start_date: string | null; end_date: string | null }
type Vendor = { id: string; name: string; cuisine_note: string | null }
type Feedback = { id: string; vendor_id: string; program_id: string | null; reviewer_id: string; rating: number; food_quality: number | null; timeliness: number | null; comment: string | null; created_at: string }

/** Officers rate the caterers (vendors) who fed them; the Den, Nest and Welfare read the comments. */
export default function VendorFeedback({ userId }: { userId: string | null }) {
  const supabase = createClient()
  const programmesQuery = useProgrammes()
  const data = useQuery({
    queryKey: ["vendor-feedback", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const columns = "id, vendor_id, program_id, reviewer_id, rating, food_quality, timeliness, comment, created_at"
      const [vendors, mine, others, summary] = await Promise.all([
        (supabase as any).from("vendors").select("id, name, cuisine_note").eq("is_active", true).order("name"),
        // My own reviews apart from the latest comments: past the limit they
        // would be missing, and the form would open blank and refuse to save.
        (supabase as any).from("vendor_feedback").select(columns).eq("reviewer_id", userId),
        (supabase as any).from("vendor_feedback").select(columns).neq("reviewer_id", userId).not("comment", "is", null).order("created_at", { ascending: false }).limit(500),
        (supabase as any).rpc("vendor_rating_summary"),
      ])
      for (const read of [vendors, mine, others, summary]) if (read.error) throw read.error
      return {
        vendors: (vendors.data ?? []) as Vendor[],
        feedback: [...(mine.data ?? []), ...(others.data ?? [])] as Feedback[],
        summary: new Map<string, { ratings: number; average: number }>((summary.data ?? []).map((s: any) => [s.vendor_id, { ratings: Number(s.ratings), average: Number(s.average) }])),
      }
    },
  })

  const [ratingId, setRatingId] = useState<string | null>(null)

  if (data.isError && !data.data) return <RecognitionLoadError query={data} title="Could not load the vendors" />
  if (programmesQuery.isError && !programmesQuery.data) return <RecognitionLoadError query={programmesQuery} title="Could not load the programmes" />
  if (!data.data || !programmesQuery.data) return <div role="status"><span className="sr-only">Loading</span><Skeleton className="h-48 w-full rounded-xl" /></div>
  const { vendors, feedback, summary } = data.data
  if (vendors.length === 0) return <EmptyState title="No vendors yet" description="The Den adds them on its Vendors tab." />

  const open = vendors.find((vendor) => vendor.id === ratingId) ?? null
  return (
    <div className="space-y-6">
      {(data.isError || programmesQuery.isError) && <PanelNotice onRetry={() => { void data.refetch(); void programmesQuery.refetch() }} retrying={data.isFetching}>The vendors could not be refreshed and may be out of date.</PanelNotice>}
      <Section title="Vendors" count={vendors.length}>
        <Rows>
          {vendors.map((vendor) => {
            const average = summary.get(vendor.id) ?? null
            const about = feedback.filter((f) => f.vendor_id === vendor.id)
            return (
              <PanelRow key={vendor.id} className="py-3">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-row">{vendor.name}</p>
                    {vendor.cuisine_note && <p className="break-words text-caption text-muted-foreground">{vendor.cuisine_note}</p>}
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-caption text-muted-foreground">
                      <Stars value={average?.average ?? null} label={`${vendor.name} average`} />
                      {average && <span>{average.ratings} review{average.ratings === 1 ? "" : "s"}</span>}
                    </div>
                  </div>
                  <Button type="button" variant="outline" className="shrink-0" aria-label={`Give feedback on ${vendor.name}`} onClick={() => setRatingId(vendor.id)}>Rate</Button>
                </div>
                <Comments items={about.filter((f) => f.reviewer_id !== userId && f.comment).slice(0, 10).map((f) => ({ key: f.id, rating: f.rating, comment: f.comment! }))} />
              </PanelRow>
            )
          })}
        </Rows>
      </Section>
      {open && <VendorDialog key={open.id} vendor={open} userId={userId!} programs={programmesQuery.programmes} feedback={feedback.filter((f) => f.vendor_id === open.id)} onClose={() => setRatingId(null)} />}
    </div>
  )
}

function VendorDialog({ vendor, userId, programs, feedback, onClose }: { vendor: Vendor; userId: string; programs: Programme[]; feedback: Feedback[]; onClose: () => void }) {
  const [programId, setProgramId] = useState(() => programmeToReview(programs, todayInLagos()))
  const [state, setState] = useState({ dirty: false, saving: false })
  const mine = feedback.find((f) => f.reviewer_id === userId && (f.program_id ?? "") === programId)

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !state.saving) onClose() }} dirty={state.dirty}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rate {vendor.name}</DialogTitle>
          <DialogDescription>{mine ? "You already rated this vendor for this programme. Saving replaces what you sent." : "The Den, the Nest and Welfare read the comments."}</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-4">
          <Field id={`vendor-programme-${vendor.id}`} label="Programme">
            {(control) => (
              <NativeSelect {...control} value={programId} disabled={state.saving} onChange={(e) => setProgramId(e.target.value)}>
                <option value="">General (no programme)</option>
                {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </NativeSelect>
            )}
          </Field>
          <FeedbackForm key={`${programId}:${mine?.id ?? "new"}`} vendor={vendor} userId={userId} programId={programId} mine={mine ?? null} onState={setState} onSaved={onClose} />
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** One officer's feedback on one vendor for one programme. Opens on what they already sent, so correcting a star keeps the comment. */
function FeedbackForm({ vendor, userId, programId, mine, onState, onSaved }: {
  vendor: Vendor
  userId: string
  programId: string
  mine: Feedback | null
  /** Tells the dialog around it whether something typed would be lost, and whether a save is running. */
  onState: (state: { dirty: boolean; saving: boolean }) => void
  onSaved: () => void
}) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const [rating, setRating] = useState(mine?.rating ?? 0)
  const [food, setFood] = useState(mine?.food_quality ?? 0)
  const [timeliness, setTimeliness] = useState(mine?.timeliness ?? 0)
  const [comment, setComment] = useState(mine?.comment ?? "")

  const save = useMutation({
    mutationFn: async () => {
      const row = { vendor_id: vendor.id, program_id: programId || null, reviewer_id: userId, rating, food_quality: food || null, timeliness: timeliness || null, comment: comment.trim() || null, updated_at: new Date().toISOString() }
      if (mine) {
        await mustSave((supabase as any).from("vendor_feedback").update(row).eq("id", mine.id).select("id"))
        return
      }
      const { error } = await (supabase as any).from("vendor_feedback").insert(row)
      if (error) throw error
    },
    onSuccess: async () => {
      toast.success(`Thank you. Your feedback on ${vendor.name} is saved.`)
      // Waited for, so the button cannot send a second first-time review.
      await queryClient.invalidateQueries({ queryKey: ["vendor-feedback"] })
      onSaved()
    },
    onError: (error) => notifyError(error, "Your feedback could not be saved"),
  })

  const dirty = rating !== (mine?.rating ?? 0) || food !== (mine?.food_quality ?? 0) || timeliness !== (mine?.timeliness ?? 0) || comment !== (mine?.comment ?? "")
  const saving = save.isPending
  useEffect(() => { onState({ dirty, saving }) }, [dirty, saving, onState])

  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (rating > 0) save.mutate() }}>
      <div><p className="text-label">Overall</p><StarInput value={rating} onChange={setRating} label={`Rate ${vendor.name}`} /></div>
      {/* Five 44px stars need 220px: two rows of them side by side overlapped wherever the form is narrow. */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0"><p className="text-label">Food quality</p><StarInput size="sm" value={food} onChange={setFood} label="Food quality" /></div>
        <div className="min-w-0"><p className="text-label">On time</p><StarInput size="sm" value={timeliness} onChange={setTimeliness} label="On time" /></div>
      </div>
      <Field label={`Comment on ${vendor.name}`}>
        {(control) => <Textarea {...control} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />}
      </Field>
      <DialogFooter>
        <DialogClose size="lg">Cancel</DialogClose>
        <Button type="submit" size="lg" disabled={rating === 0} pending={saving}>{mine ? "Update my feedback" : "Send feedback"}</Button>
      </DialogFooter>
    </form>
  )
}
