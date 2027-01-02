"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import StarInput from "@/components/recognition/StarInput"
import { Stars } from "@/components/tango/DriverProfileDialog"
import { notifyError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"
import { todayInLagos } from "@/lib/lagos-date"
import { useProgrammes } from "@/lib/use-programmes"
import { RecognitionLoadError } from "@/components/recognition/RecognitionLoadError"
import { programmeToReview } from "@/components/recognition/recognition-logic"
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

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

  if (data.isError && !data.data) return <RecognitionLoadError query={data} title="Could not load the vendors" />
  if (programmesQuery.isError && !programmesQuery.data) return <RecognitionLoadError query={programmesQuery} title="Could not load the programmes" />
  if (!data.data || !programmesQuery.data) return <Skeleton className="h-48 w-full" />
  if (data.data.vendors.length === 0) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No vendors yet. The Den adds them on its Vendors tab.</p>

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {data.data.vendors.map((vendor) => (
        <VendorCard key={vendor.id} vendor={vendor} userId={userId!} programs={programmesQuery.programmes}
          summary={data.data.summary.get(vendor.id) ?? null}
          feedback={data.data.feedback.filter((f) => f.vendor_id === vendor.id)} />
      ))}
    </div>
  )
}

function VendorCard({ vendor, userId, programs, summary, feedback }: { vendor: Vendor; userId: string; programs: Programme[]; summary: { ratings: number; average: number } | null; feedback: Feedback[] }) {
  const appDefaultProgramme = useDefaultProgrammeId()
  // Worked out afresh until the officer picks one, so it follows the default programme once that has loaded.
  const [pickedProgramId, setProgramId] = useState<string | null>(null)
  const programId = pickedProgramId ?? programmeToReview(programs, todayInLagos(), appDefaultProgramme)
  const mine = feedback.find((f) => f.reviewer_id === userId && (f.program_id ?? "") === programId)
  const others = feedback.filter((f) => f.reviewer_id !== userId && f.comment)

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-base">{vendor.name}</CardTitle>
          <Stars value={summary?.average ?? null} label={`${vendor.name} average`} />
        </div>
        <CardDescription>{summary ? `${summary.ratings} review${summary.ratings === 1 ? "" : "s"}` : "No reviews yet"}{vendor.cuisine_note ? ` · ${vendor.cuisine_note}` : ""}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="space-y-1">
          <Label htmlFor={`vendor-programme-${vendor.id}`} className="text-xs">Programme</Label>
          <select id={`vendor-programme-${vendor.id}`} value={programId} onChange={(e) => setProgramId(e.target.value)} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="">General (no programme)</option>
            {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <FeedbackForm key={`${programId}:${mine?.id ?? "new"}`} vendor={vendor} userId={userId} programId={programId} mine={mine ?? null} />
        {others.length > 0 && (
          <div className="space-y-1.5 border-t pt-2">
            <p className="text-xs font-medium text-muted-foreground">What officers said</p>
            {others.slice(0, 10).map((f) => <p key={f.id} className="text-sm"><span className="font-medium tabular-nums">{f.rating}/5</span> · {f.comment}</p>)}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** One officer's feedback on one vendor for one programme. Opens on what they already sent, so correcting a star keeps the comment. */
function FeedbackForm({ vendor, userId, programId, mine }: { vendor: Vendor; userId: string; programId: string; mine: Feedback | null }) {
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
    },
    onError: (error) => notifyError(error, "Your feedback could not be saved"),
  })

  return (
    <div className="space-y-2">
      {mine && <p className="text-xs text-muted-foreground">You already rated this vendor for this programme. Saving replaces what you sent.</p>}
      <div className="space-y-1"><p className="text-xs font-medium">Overall</p><StarInput value={rating} onChange={setRating} label={`Rate ${vendor.name}`} /></div>
      {/* Five 44px stars need 228px: two rows of them side by side overlapped wherever the card is narrow. */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2">
        <div className="min-w-0 space-y-1"><p className="text-xs font-medium">Food quality</p><StarInput size="sm" value={food} onChange={setFood} label="Food quality" /></div>
        <div className="min-w-0 space-y-1"><p className="text-xs font-medium">On time</p><StarInput size="sm" value={timeliness} onChange={setTimeliness} label="On time" /></div>
      </div>
      <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder="Comment (optional)" aria-label={`Comment on ${vendor.name}`} className="min-h-[64px]" />
      <div className="flex justify-end"><Button type="button" size="sm" disabled={rating === 0} pending={save.isPending} onClick={() => save.mutate()}>{mine ? "Update my feedback" : "Send feedback"}</Button></div>
    </div>
  )
}
