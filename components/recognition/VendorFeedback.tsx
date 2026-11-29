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
import { NOT_READY } from "@/components/recognition/AwardsPanel"

type Vendor = { id: string; name: string; cuisine_note: string | null }
type Feedback = { id: string; vendor_id: string; program_id: string | null; reviewer_id: string; rating: number; food_quality: number | null; timeliness: number | null; comment: string | null; created_at: string }

/** Officers rate the caterers (vendors) who fed them; the Den, Nest and Welfare read the comments. */
export default function VendorFeedback({ userId }: { userId: string | null }) {
  const supabase = createClient()
  const data = useQuery({
    queryKey: ["vendor-feedback", userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const [vendors, programs, visible, summary] = await Promise.all([
        (supabase as any).from("vendors").select("id, name, cuisine_note").eq("is_active", true).order("name"),
        (supabase as any).from("programs").select("id, name, status").order("start_date", { ascending: false }).limit(30),
        (supabase as any).from("vendor_feedback").select("id, vendor_id, program_id, reviewer_id, rating, food_quality, timeliness, comment, created_at").order("created_at", { ascending: false }).limit(500),
        (supabase as any).rpc("vendor_rating_summary"),
      ])
      if (vendors.error) throw vendors.error
      if (visible.error || summary.error) throw new Error("not-ready")
      return {
        vendors: (vendors.data ?? []) as Vendor[],
        programs: (programs.data ?? []) as Array<{ id: string; name: string }>,
        feedback: (visible.data ?? []) as Feedback[],
        summary: new Map<string, { ratings: number; average: number }>((summary.data ?? []).map((s: any) => [s.vendor_id, { ratings: Number(s.ratings), average: Number(s.average) }])),
      }
    },
  })

  if (data.isPending) return <Skeleton className="h-48 w-full" />
  if (data.isError) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{NOT_READY}</p>
  if (data.data.vendors.length === 0) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No vendors yet. The Den adds them on its Vendors tab.</p>

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {data.data.vendors.map((vendor) => (
        <VendorCard key={vendor.id} vendor={vendor} userId={userId!} programs={data.data.programs}
          summary={data.data.summary.get(vendor.id) ?? null}
          feedback={data.data.feedback.filter((f) => f.vendor_id === vendor.id)} />
      ))}
    </div>
  )
}

function VendorCard({ vendor, userId, programs, summary, feedback }: { vendor: Vendor; userId: string; programs: Array<{ id: string; name: string }>; summary: { ratings: number; average: number } | null; feedback: Feedback[] }) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const [programId, setProgramId] = useState(programs[0]?.id ?? "")
  const [rating, setRating] = useState(0)
  const [food, setFood] = useState(0)
  const [timeliness, setTimeliness] = useState(0)
  const [comment, setComment] = useState("")
  const mine = feedback.find((f) => f.reviewer_id === userId && (f.program_id ?? "") === programId)
  const others = feedback.filter((f) => f.reviewer_id !== userId && f.comment)

  const save = useMutation({
    mutationFn: async () => {
      const row = { vendor_id: vendor.id, program_id: programId || null, reviewer_id: userId, rating, food_quality: food || null, timeliness: timeliness || null, comment: comment.trim() || null, updated_at: new Date().toISOString() }
      const { error } = mine
        ? await (supabase as any).from("vendor_feedback").update(row).eq("id", mine.id)
        : await (supabase as any).from("vendor_feedback").insert(row)
      if (error) throw error
    },
    onSuccess: () => {
      toast.success(`Thank you. Your feedback on ${vendor.name} is saved.`)
      setRating(0); setFood(0); setTimeliness(0); setComment("")
      void queryClient.invalidateQueries({ queryKey: ["vendor-feedback"] })
    },
    onError: (error) => notifyError(error, "Your feedback could not be saved"),
  })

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
        {mine && <p className="text-xs text-muted-foreground">You rated this {mine.rating}/5 for this programme. Sending again replaces it.</p>}
        <div className="space-y-1"><Label className="text-xs">Overall</Label><StarInput value={rating} onChange={setRating} label={`Rate ${vendor.name}`} /></div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label className="text-xs">Food quality</Label><StarInput size="sm" value={food} onChange={setFood} label="Food quality" /></div>
          <div className="space-y-1"><Label className="text-xs">On time</Label><StarInput size="sm" value={timeliness} onChange={setTimeliness} label="On time" /></div>
        </div>
        <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder="Comment (optional)" aria-label={`Comment on ${vendor.name}`} className="min-h-[64px]" />
        <div className="flex justify-end"><Button type="button" size="sm" disabled={rating === 0} pending={save.isPending} onClick={() => save.mutate()}>{mine ? "Replace my feedback" : "Send feedback"}</Button></div>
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
