"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, ChevronRight } from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Section } from "@/components/route/PageParts"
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
      <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-card px-4 py-3 text-body text-card-foreground">
        <p className="min-w-0 flex-[1_1_10rem]">Could not check which drivers you still have to rate.</p>
        <Button type="button" variant="outline" pending={data.isRefetching} onClick={() => void data.refetch()}>Try again</Button>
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
    <Section title="Rate your driver" count={items.length > 1 ? items.length : null}>
      <ul role="list" className="divide-y divide-border rounded-xl bg-card px-3.5 text-card-foreground [--sf:var(--card)]">
        {items.map(({ journey, allocation, done }) => <li key={journey.id}>
          {/* Hidden, not removed: opening another trip must not lose what was typed here. */}
          <div hidden={!done && journey.id !== open?.journey.id}>
            <DriverRatingRow journey={journey} allocation={allocation} done={done} userId={userId} />
          </div>
          {!done && journey.id !== open?.journey.id && <button
            type="button"
            onClick={() => setOpenId(journey.id)}
            className="flex min-h-14 w-full items-center gap-3 py-2 text-left text-row"
          >
            <span className="min-w-0 flex-1 break-words">Rate {allocation.driver_name || "the driver"} · {papaOf(journey)}</span>
            <ChevronRight className="size-5 shrink-0" aria-hidden="true" />
          </button>}
        </li>)}
      </ul>
      <p className="mt-2 px-2 text-caption text-muted-foreground nav:px-0">{pendingOnly ? 'Each trip you have finished is rated on its own.' : 'How was the driver of your Cheetah?'} Tango sees your rating, and the driver profile shows the average.</p>
    </Section>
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
      <p className="flex items-start gap-2 py-3 text-body">
        <Check className="size-5 shrink-0 text-success-text" aria-hidden="true" />
        <span className="min-w-0">You rated {driver} {done.rating}/5 for {papa}, {journey.origin} to {journey.destination}.</span>
      </p>
    )
  }

  return (
    <div className="space-y-3 py-3.5">
      <div>
        <p className="break-words text-row">{driver}</p>
        <p className="break-words text-caption text-muted-foreground">{papa}, {journey.origin} to {journey.destination}</p>
      </div>
      <div className="space-y-1">
        <Label>Overall</Label>
        <StarInput value={rating} onChange={setRating} label={`Overall rating for ${driver}`} />
      </div>
      {/* The rest is optional, so it waits until the one star that is needed is given. */}
      {rating > 0 && <><div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1"><Label>Safety</Label><StarInput size="sm" value={safety} onChange={setSafety} label="Safety" /></div>
        <div className="space-y-1"><Label>Punctuality</Label><StarInput size="sm" value={punctuality} onChange={setPunctuality} label="Punctuality" /></div>
        <div className="space-y-1"><Label>Cleanliness</Label><StarInput size="sm" value={cleanliness} onChange={setCleanliness} label="Cleanliness" /></div>
      </div>
      <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Anything Tango should know (optional)" aria-label="Comment for Tango" />
      <div className="flex sm:justify-end">
        <Button type="button" variant="dark" className="w-full sm:w-auto" disabled={rating === 0} pending={submit.isPending} onClick={() => submit.mutate()}>Send rating</Button>
      </div></>}
    </div>
  )
}
