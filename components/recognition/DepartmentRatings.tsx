"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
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

  if (data.isPending) return <Skeleton className="h-48 w-full" />
  if (data.isError) return <RecognitionLoadError query={data} title="Could not load the departments" />

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Optional. Rate how other departments served you in {year}. You cannot rate your own. Department heads read the comments; everyone sees the averages.</p>
      <div className="grid gap-3 md:grid-cols-2">
        {data.data.units.map((unit) => (
          <UnitCard key={unit.id} unit={unit} year={year} userId={userId!}
            own={data.data.myUnits.has(unit.id)}
            summary={data.data.summary.get(unit.id) ?? null}
            mine={data.data.ratings.find((r) => r.unit_id === unit.id && r.rater_id === userId) ?? null}
            others={data.data.ratings.filter((r) => r.unit_id === unit.id && r.rater_id !== userId && r.comment)} />
        ))}
      </div>
    </div>
  )
}

function UnitCard({ unit, year, userId, own, summary, mine, others }: { unit: Unit; year: number; userId: string; own: boolean; summary: { ratings: number; average: number } | null; mine: Rating | null; others: Rating[] }) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const [rating, setRating] = useState(mine?.rating ?? 0)
  const [comment, setComment] = useState(mine?.comment ?? "")

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).from("unit_ratings").upsert(
        { unit_id: unit.id, rater_id: userId, year, rating, comment: comment.trim() || null, updated_at: new Date().toISOString() },
        { onConflict: "unit_id,rater_id,year" })
      if (error) throw error
    },
    onSuccess: () => { toast.success(`Your rating of ${unit.name} is saved`); void queryClient.invalidateQueries({ queryKey: ["unit-ratings", year] }) },
    onError: (error) => notifyError(error, "Your rating could not be saved"),
  })

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-base">{unit.name}</CardTitle>
          <Stars value={summary?.average ?? null} label={`${unit.name} average`} />
        </div>
        <CardDescription>{summary ? `${summary.ratings} rating${summary.ratings === 1 ? "" : "s"}` : "Not rated yet"}{unit.description ? ` · ${unit.description}` : ""}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {own ? (
          <Badge variant="secondary">Your department</Badge>
        ) : (
          <>
            <StarInput value={rating} onChange={setRating} label={`Rate ${unit.name}`} />
            <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder="What went well, what could be better (optional)" aria-label={`Comment on ${unit.name}`} className="min-h-[64px]" />
            <div className="flex justify-end"><Button type="button" size="sm" disabled={rating === 0} pending={save.isPending} onClick={() => save.mutate()}>{mine ? "Update rating" : "Save rating"}</Button></div>
          </>
        )}
        {others.length > 0 && (
          <div className="space-y-1.5 border-t pt-2">
            <p className="text-caption font-medium text-muted-foreground">What officers said</p>
            {others.map((r, i) => <p key={i} className="text-sm"><span className="font-medium tabular-nums">{r.rating}/5</span> · {r.comment}</p>)}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
