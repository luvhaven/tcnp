"use client"

import { useMemo } from "react"
import { ChevronDown } from "lucide-react"
import { PanelRow, StateBadge } from "@/components/nests/parts"
import { formatRoomDate, groupArrivals, statusLabel, type ArrivalGroup } from "@/components/nests/room-state"
import { Rows, Section } from "@/components/route/PageParts"
import { formatLagosDate, formatLagosTime, todayInLagos } from "@/lib/lagos-date"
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
  const row = (papa: any) => <ArrivalRow key={papa.id} papa={papa} room={roomFor(papa.id)} />
  const nobodyDue = groups.today.length + groups.next.length + groups.here.length === 0

  return (
    <div className="space-y-6">
      {nobodyDue && <p className="rounded-xl bg-card px-3.5 py-4 text-body text-muted-foreground">No Papa is due or staying now.</p>}
      {GROUPS.filter(({ key }) => groups[key].length > 0).map(({ key, title }) => (
        <Section key={key} title={title} count={groups[key].length}>
          <Rows>{groups[key].map(row)}</Rows>
        </Section>
      ))}
      {groups.past.length > 0 && (
        <details className="group overflow-hidden rounded-xl bg-card">
          <summary className="flex min-h-[3.25rem] cursor-pointer list-none items-center justify-between gap-3 px-3.5 text-row focus-visible:outline-offset-[-3px] [&::-webkit-details-marker]:hidden">
            <span>Past <span className="font-semibold tabular-nums text-muted-foreground">{groups.past.length}</span></span>
            <ChevronDown className="h-5 w-5 shrink-0 group-open:rotate-180" aria-hidden="true" />
          </summary>
          <Rows className="rounded-none border-t border-border">{groups.past.map(row)}</Rows>
        </details>
      )}
    </div>
  )
}

/** One fact of an arrival: its name on the left, what it is on the right. */
function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 whitespace-pre-line break-words text-foreground">{children}</dd>
    </>
  )
}

/** One Papa: when, which room, how he comes, what he may not eat. */
function ArrivalRow({ papa, room }: { papa: any; room: ReturnType<Props["roomFor"]> }) {
  const legs = flightLegs(papa)
  const arrival = papa.flight_arrival_time || papa.arrival_date
  // Midnight on the arrival date stands for "that day", not for an hour anybody gave.
  const time = papa.flight_arrival_time || /T(?!00:00)/.test(String(papa.arrival_date ?? "")) ? formatLagosTime(arrival) : ""
  const entourage = Number(papa.entourage_count ?? papa.entourage_size ?? 0)
  return (
    <PanelRow className="py-3.5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="break-words text-row">{[papa.title, papa.full_name].filter(Boolean).join(" ")}</h3>
          <p className="mt-0.5 break-words text-caption text-muted-foreground">
            {[entourage > 0 ? `Entourage of ${entourage}` : "No entourage", papa.arrival_city].filter(Boolean).join(", ")}
          </p>
        </div>
        <p className="shrink-0 text-right tabular-nums">
          <span className="sr-only">Arrival </span>
          {time && <span className="block text-title">{time} </span>}
          <span className={time ? "text-caption text-muted-foreground" : "text-row"}>{arrival ? formatLagosDate(arrival) : "No date yet"}</span>
        </p>
      </div>
      <dl className="mt-2.5 grid grid-cols-[3.75rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-caption min-[1100px]:grid-cols-[3.75rem_minmax(0,1fr)_3.75rem_minmax(0,1fr)] min-[1100px]:gap-x-4">
        {room && (
          <Line name="Room">
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="min-w-0 break-words font-semibold">{room.text}</span>
              {room.status && <StateBadge status={room.status}>{statusLabel(room.status)}</StateBadge>}
            </span>
          </Line>
        )}
        <Line name="Flight">
          {legs.length === 0 ? <span className="text-muted-foreground">No flight on file yet</span> : (
            <ul className="space-y-1.5">
              {legs.map((leg: any, index: number) => (
                <li key={leg.id || index}>
                  <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="font-semibold tabular-nums">{leg.flight_number || leg.adsb_callsign || "Flight not known"}</span>
                    {/* Amber is for a flight that is late or will not come; landed is a tick. */}
                    <StateBadge status={leg.status === "landed" ? "ready" : leg.status === "delayed" || leg.status === "cancelled" ? "attention" : leg.status}>{statusLabel(leg.status, "Scheduled")}</StateBadge>
                  </span>
                  <span className="mt-0.5 block text-muted-foreground">
                    {leg.departure_airport || "Origin not known"} to {leg.arrival_airport || "destination not known"}, {leg.actual_arrival ? "arrived" : "arrives"} {formatRoomDate(leg.actual_arrival || leg.scheduled_arrival, "at a time not known")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Line>
        <Line name="Food">{dietaryNotes(papa)}</Line>
        {papa.special_requirements && <Line name="Needs">{papa.special_requirements}</Line>}
      </dl>
    </PanelRow>
  )
}
