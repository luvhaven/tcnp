"use client"

import { useMemo } from "react"
import { ArrowRight, BedDouble, CalendarClock, ChevronDown, Plane, ShieldAlert, Utensils } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { formatRoomDate, groupArrivals, statusLabel, type ArrivalGroup } from "@/components/nests/room-state"
import { todayInLagos } from "@/lib/lagos-date"
import { dietaryNotes } from "@/lib/papa-meal-orders"

type Props = {
  papas: any[]
  /** Papas already checked in to a room. */
  inHouse: ReadonlySet<string>
  /** The room line for one Papa; null leaves it out for viewers who cannot read rooms. */
  roomFor: (papaId: string) => { text: string; status?: string | null } | null
}

const GROUPS: { key: ArrivalGroup; title: string }[] = [
  { key: "today", title: "Arriving today" },
  { key: "next", title: "Arriving next" },
  { key: "here", title: "Staying now" },
]

/** The flight legs on file, or the single flight typed on the Papa's own form. */
function flightLegs(papa: any) {
  const legs = (papa.flight_itineraries ?? [])
    .filter((itinerary: any) => itinerary.status !== "cancelled")
    .flatMap((itinerary: any) => itinerary.flight_legs ?? [])
    .sort((a: any, b: any) => Number(a.leg_order || 0) - Number(b.leg_order || 0))
  if (legs.length > 0 || !papa.flight_number) return legs
  return [{
    id: `form-${papa.id}`,
    flight_number: papa.flight_number,
    arrival_airport: [papa.arrival_city, papa.arrival_country].filter(Boolean).join(", "),
    scheduled_arrival: papa.flight_arrival_time || papa.arrival_date,
    status: "scheduled",
  }]
}

/** Papa arrivals grouped by when they matter; those who have left are folded away. */
export default function NestArrivals({ papas, inHouse, roomFor }: Props) {
  const today = todayInLagos()
  const groups = useMemo(() => groupArrivals(papas, today, inHouse), [papas, today, inHouse])
  const card = (papa: any) => <ArrivalCard key={papa.id} papa={papa} room={roomFor(papa.id)} />
  const nobodyDue = groups.today.length + groups.next.length + groups.here.length === 0

  return (
    <div className="space-y-6">
      {nobodyDue && <p className="rounded-xl border border-dashed py-8 text-center text-sm text-muted-foreground">No Papa is due or staying now.</p>}
      {GROUPS.filter(({ key }) => groups[key].length > 0).map(({ key, title }) => (
        <section key={key} className="space-y-3">
          <h3 className="text-sm font-semibold">{title} ({groups[key].length})</h3>
          {groups[key].map(card)}
        </section>
      ))}
      {groups.past.length > 0 && (
        <details className="group rounded-xl border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            Past ({groups.past.length})
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-3 border-t p-3">{groups.past.map(card)}</div>
        </details>
      )}
    </div>
  )
}

function ArrivalCard({ papa, room }: { papa: any; room: ReturnType<Props["roomFor"]> }) {
  const legs = flightLegs(papa)
  return (
    <article className="rounded-xl border bg-card p-4">
      <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h4 className="break-words text-lg font-semibold">{[papa.title, papa.full_name].filter(Boolean).join(" ")}</h4>
          <p className="mt-1 flex items-center gap-2 text-caption text-muted-foreground"><CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />Arrival {formatRoomDate(papa.flight_arrival_time || papa.arrival_date)}</p>
          {room && (
            <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
              <BedDouble className="h-4 w-4 text-primary" aria-hidden="true" />{room.text}
              {room.status && <Badge variant={room.status === "ready" ? "success" : room.status === "out_of_service" ? "destructive" : "secondary"}>{statusLabel(room.status)}</Badge>}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2"><Badge variant="outline">{papa.entourage_count ?? papa.entourage_size ?? 0} entourage</Badge>{papa.arrival_city && <Badge variant="secondary">{papa.arrival_city}</Badge>}</div>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-[.8fr_1.2fr]">
        <div className="space-y-3 rounded-lg bg-muted/30 p-3">
          <div className="flex items-start gap-2"><Utensils className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><div className="min-w-0"><p className="text-caption font-medium">Dietary and allergy notes</p><p className="mt-1 whitespace-pre-line break-words text-sm text-muted-foreground">{dietaryNotes(papa)}</p></div></div>
          {papa.special_requirements && <div className="flex items-start gap-2"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" /><div className="min-w-0"><p className="text-caption font-medium">Special requirements</p><p className="mt-1 whitespace-pre-line break-words text-sm text-muted-foreground">{papa.special_requirements}</p></div></div>}
        </div>
        <div className="space-y-2">
          {legs.length === 0 ? (
            <p className="rounded-lg border border-dashed p-5 text-center text-caption text-muted-foreground"><Plane className="mx-auto mb-2 h-4 w-4" aria-hidden="true" />Flight itinerary pending</p>
          ) : legs.map((leg: any, index: number) => (
            <div key={leg.id || index} className="rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2"><p className="font-mono text-sm font-semibold">{leg.flight_number || leg.adsb_callsign || "Flight pending"}</p><Badge variant={leg.status === "landed" ? "success" : leg.status === "cancelled" ? "destructive" : leg.status === "delayed" ? "warning" : "secondary"}>{statusLabel(leg.status, "Scheduled")}</Badge></div>
              <div className="mt-2 flex items-center gap-2 text-caption"><span>{leg.departure_airport || "Origin pending"}</span><ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" /><span className="sr-only">to</span><span>{leg.arrival_airport || "Destination pending"}</span></div>
              <p className="mt-2 text-caption text-muted-foreground">{leg.actual_arrival ? "Arrived" : "Arrives"} {formatRoomDate(leg.actual_arrival || leg.scheduled_arrival)}</p>
            </div>
          ))}
        </div>
      </div>
    </article>
  )
}
