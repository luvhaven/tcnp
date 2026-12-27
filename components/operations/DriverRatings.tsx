"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Car, CheckCircle2, ChevronRight } from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import StarInput from "@/components/recognition/StarInput"
import { notifyError } from "@/lib/notify"

type CompletedJourney = { id: string; origin?: string | null; destination?: string | null; papa_id?: string | null; papas?: { full_name?: string | null; title?: string | null } | null }

/**
 * After every trip, the DO rates the driver of the Cheetah that carried the
 * Papa. Writes driver_feedback; the database fills in the driver from the
 * journey's vehicle booking and accepts only the journey's own DOs.
 * `pendingOnly` lists just the trips not yet rated (each disappears once sent).
 * One form is open at a time: three finished trips used to push the next
 * mission more than a screen down.
 */
export default function DriverRatings({ journeys, userId, pendingOnly = false }: { journeys: CompletedJourney[]; userId: string | null; pendingOnly?: boolean }) {
  const supabase = createClient()
  const ids = journeys.map((j) => j.id)
  const [openId, setOpenId] = useState<string | null>(null)
  const data = useQuery({
    queryKey: ["do-driver-ratings", userId, ids.join(",")],
    enabled: Boolean(userId) && ids.length > 0,
    queryFn: async () => {
      const [allocations, rated] = await Promise.all([
        (supabase as any).from("journey_cheetahs").select("journey_id, cheetah_id, driver_name, assignment_role, status").in("journey_id", ids).neq("status", "cancelled"),
        (supabase as any).from("driver_feedback").select("journey_id, cheetah_id, rating").in("journey_id", ids).eq("reviewer_id", userId),
      ])
      if (allocations.error) throw allocations.error
      // Without it, trips already rated would be asked again.
      if (rated.error) throw rated.error
      return { allocations: allocations.data ?? [], rated: rated.data ?? [] }
    },
  })

  if (!userId || ids.length === 0) return null
  if (data.isError && !data.data) {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3 text-sm">
        <p className="min-w-0 flex-1 text-muted-foreground">Could not check which drivers you still have to rate.</p>
        <Button type="button" variant="outline" className="min-h-11" pending={data.isRefetching} onClick={() => void data.refetch()}>Try again</Button>
      </div>
    )
  }
  if (!data.data) return null
  const items = journeys.flatMap((journey) => {
    const allocation = data.data.allocations.find((row: any) => row.journey_id === journey.id && row.assignment_role === "primary")
      ?? data.data.allocations.find((row: any) => row.journey_id === journey.id)
    if (!allocation) return []
    const done = data.data.rated.find((row: any) => row.journey_id === journey.id && row.cheetah_id === allocation.cheetah_id)
    if (pendingOnly && done) return []
    return [{ journey, allocation, done }]
  })
  if (items.length === 0) return null
  const waiting = items.filter((item) => !item.done)
  const open = waiting.find((item) => item.journey.id === openId) ?? waiting[0]

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Car className="h-4 w-4" aria-hidden="true" />Rate your driver</CardTitle>
        <CardDescription>{pendingOnly ? `Rate the driver of each trip you have finished${items.length > 1 ? ` (${items.length} to rate)` : ''}.` : 'How was the driver of your Cheetah?'} Tango sees your rating, and the driver profile shows the average.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.map(({ journey, allocation, done }) => <div key={journey.id}>
          {/* Hidden, not removed: opening another trip must not lose what was typed here. */}
          <div hidden={!done && journey.id !== open?.journey.id}>
            <DriverRatingRow journey={journey} allocation={allocation} done={done} userId={userId} />
          </div>
          {!done && journey.id !== open?.journey.id && <button
            type="button"
            onClick={() => setOpenId(journey.id)}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0 flex-1 truncate">Rate {allocation.driver_name || "the driver"} · {papaOf(journey)}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>}
        </div>)}
      </CardContent>
    </Card>
  )
}

const papaOf = (journey: CompletedJourney) => [journey.papas?.title, journey.papas?.full_name].filter(Boolean).join(" ") || "the Papa"

function DriverRatingRow({ journey, allocation, done, userId }: { journey: CompletedJourney; allocation: any; done: any; userId: string }) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const [rating, setRating] = useState(0)
  const [safety, setSafety] = useState(0)
  const [punctuality, setPunctuality] = useState(0)
  const [cleanliness, setCleanliness] = useState(0)
  const [notes, setNotes] = useState("")
  const driver = allocation.driver_name || "the driver"
  const papa = papaOf(journey)

  const submit = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).from("driver_feedback").insert({
        journey_id: journey.id,
        cheetah_id: allocation.cheetah_id,
        papa_id: journey.papa_id ?? null,
        reviewer_id: userId,
        rating,
        safety_rating: safety || null,
        punctuality_rating: punctuality || null,
        cleanliness_rating: cleanliness || null,
        notes: notes.trim() || null,
        status: "submitted",
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success(`Thank you. Your rating of ${driver} is with Tango.`)
      void queryClient.invalidateQueries({ queryKey: ["do-driver-ratings"] })
    },
    onError: (error) => notifyError(error, "Your rating could not be sent"),
  })

  if (done) {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 p-3 text-sm">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
        You rated {driver} {done.rating}/5 for {papa} ({journey.origin} → {journey.destination}).
      </p>
    )
  }

  return (
    <div className="space-y-3 rounded-xl border p-3">
      <p className="text-sm font-medium">{driver} · {papa} · {journey.origin} → {journey.destination}</p>
      <div className="space-y-1">
        <Label>Overall</Label>
        <StarInput value={rating} onChange={setRating} label={`Overall rating for ${driver}`} />
      </div>
      {/* The rest is optional, so it waits until the one star that is needed is given. */}
      {rating > 0 && <><div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1"><Label className="text-caption">Safety</Label><StarInput size="sm" value={safety} onChange={setSafety} label="Safety" /></div>
        <div className="space-y-1"><Label className="text-caption">Punctuality</Label><StarInput size="sm" value={punctuality} onChange={setPunctuality} label="Punctuality" /></div>
        <div className="space-y-1"><Label className="text-caption">Cleanliness</Label><StarInput size="sm" value={cleanliness} onChange={setCleanliness} label="Cleanliness" /></div>
      </div>
      <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Anything Tango should know (optional)" aria-label="Comment for Tango" />
      <div className="flex justify-end">
        <Button type="button" disabled={rating === 0} pending={submit.isPending} onClick={() => submit.mutate()}>Send rating</Button>
      </div></>}
    </div>
  )
}
