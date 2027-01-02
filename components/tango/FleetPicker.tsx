"use client"

import { useMemo, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { Car, Plus, Search, UserRound } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { createClient } from "@/lib/supabase/client"
import { notifyError } from "@/lib/notify"
import { isOpenProgramme, useProgrammes } from "@/lib/use-programmes"
import {
  knownDrivers, matchesFleetSearch, putCheetahsOnProgramme, rosterKnownDrivers, usualCheetah,
  type FleetCheetah, type FleetDriver, type KnownDriver, type RosterRow,
} from "@/lib/fleet-reuse"
import { cheetahName } from "@/lib/cheetah-name"
import { onlyOrDefault } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

/** Rows drawn at once. Typing narrows the list, so a long list stays quick on a phone. */
const SHOWN = 40

type Programme = { id: string; name: string }

type PickerItem = {
  key: string
  title: string
  detail: string
  /** Everything a search looks through. */
  text: string
  photo?: string | null
  /** On the chosen programme already. */
  added: boolean
  /** Why it cannot be chosen, in a word or two. */
  blocked?: string | null
}

type FleetPickerProps = {
  one: string
  many: string
  placeholder: string
  note: string
  icon: typeof Car
  programmes: readonly Programme[]
  startProgrammeId?: string
  itemsFor: (programmeId: string) => PickerItem[]
  saving: boolean
  onAdd: (keys: string[], programmeId: string) => void
  onCreateNew: (search: string, programmeId: string) => void
}

/** Choose the programme, then tick whoever or whatever is already on record. */
function FleetPicker({ one, many, placeholder, note, icon: Icon, programmes, startProgrammeId, itemsFor, saving, onAdd, onCreateNew }: FleetPickerProps) {
  const [chosenProgrammeId, setProgrammeId] = useState<string | null>(null)
  const appDefaultProgramme = useDefaultProgrammeId()
  const suggested = programmes.some((programme) => programme.id === startProgrammeId) ? startProgrammeId! : onlyOrDefault(programmes, appDefaultProgramme)?.id ?? ""
  const programmeId = chosenProgrammeId ?? suggested
  const [search, setSearch] = useState("")
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())

  const items = itemsFor(programmeId)
  const found = items.filter((item) => matchesFleetSearch(item.text, search))
  // Counted over everything, so a row ticked before the search changed still goes.
  const chosen = items.filter((item) => picked.has(item.key) && !item.added && !item.blocked)

  const toggle = (key: string) => setPicked((current) => {
    const next = new Set(current)
    if (!next.delete(key)) next.add(key)
    return next
  })

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (programmeId && chosen.length > 0 && !saving) onAdd(chosen.map((item) => item.key), programmeId)
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="fleet-picker-programme">Programme</Label>
          <select
            id="fleet-picker-programme"
            value={programmeId}
            onChange={(event) => setProgrammeId(event.target.value)}
            className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:h-10 sm:text-sm"
          >
            <option value="">Select programme</option>
            {programmes.map((programme) => <option key={programme.id} value={programme.id}>{programme.name}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="fleet-picker-search">Find a {one}</Label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="fleet-picker-search"
              type="search"
              autoComplete="off"
              placeholder={placeholder}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              // Enter while typing must not add whatever is already ticked.
              onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault() }}
              className="h-11 pl-9 text-base sm:h-10 sm:text-sm"
            />
          </div>
        </div>
      </div>

      {found.length === 0 ? (
        <p role="status" className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No {one} on record matches &ldquo;{search.trim()}&rdquo;. Create a new {one} to add one.
        </p>
      ) : (
        <ul aria-label={`${many} on record`} className="max-h-[45vh] divide-y overflow-y-auto rounded-lg border">
          {found.slice(0, SHOWN).map((item) => {
            const off = item.added || Boolean(item.blocked)
            return (
              <li key={item.key}>
                <label className={`flex min-h-14 items-center gap-3 px-3 py-2 ${off ? "opacity-60" : "cursor-pointer hover:bg-muted/50 has-[:checked]:bg-primary/5"}`}>
                  <input type="checkbox" className="h-5 w-5 shrink-0" checked={picked.has(item.key) && !off} disabled={off || saving} onChange={() => toggle(item.key)} />
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground" aria-hidden="true">
                    {item.photo
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={item.photo} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                      : <Icon className="h-5 w-5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium">{item.title}</span>
                    <span className="block break-words text-xs text-muted-foreground">{item.detail}</span>
                    {/* Under the details: beside them, a long reason leaves no room on a small phone. */}
                    {off && <Badge variant="secondary" className="mt-1 whitespace-normal">{item.added ? "Already added" : item.blocked}</Badge>}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      {found.length > SHOWN && (
        <p className="text-xs text-muted-foreground">Showing {SHOWN} of {found.length}. Type to narrow the list.</p>
      )}

      <p className="text-xs text-muted-foreground">{note}</p>

      <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-between">
        <Button type="button" variant="outline" onClick={() => onCreateNew(search.trim(), programmeId)} disabled={saving} className="min-h-11 sm:min-h-10">
          <Plus aria-hidden="true" />
          Create new {one}
        </Button>
        <Button type="submit" disabled={!programmeId || chosen.length === 0} pending={saving} className="min-h-11 sm:min-h-10">
          {chosen.length === 0 ? "Add to programme" : !programmeId ? "Select a programme first" : `Add ${chosen.length} ${chosen.length === 1 ? one : many}`}
        </Button>
      </div>
    </form>
  )
}

const callSignOf = (cheetah: FleetCheetah) => cheetah.call_sign || cheetah.registration_number || cheetah.reg_no || "Cheetah"

type CheetahRecord = FleetCheetah & { papa_name?: string | null; make?: string | null; model?: string | null; color?: string | null; driver_name?: string | null }

/** Puts Cheetahs already in the fleet on a programme. */
export function KnownCheetahPicker({ cheetahs, programmes, asMember, onAdded, onCreateNew }: {
  cheetahs: readonly CheetahRecord[]
  /** The open programmes this officer may add to. */
  programmes: readonly Programme[]
  /** A plain Tango member, saving through the database function for members. */
  asMember?: boolean
  onAdded: () => void
  onCreateNew: (start: { registration_number: string; program_id: string }) => void
}) {
  const supabase = createClient()
  const { programmes: everyProgramme } = useProgrammes()
  const names = useMemo(() => new Map(everyProgramme.map((programme) => [programme.id, programme.name])), [everyProgramme])
  const open = new Set(everyProgramme.filter(isOpenProgramme).map((programme) => programme.id))

  const add = useMutation({
    mutationFn: async ({ keys, programmeId }: { keys: string[]; programmeId: string }) =>
      ({ asked: keys, changed: await putCheetahsOnProgramme(supabase as any, keys, programmeId, asMember), programmeId }),
    onSuccess: ({ asked, changed, programmeId }) => {
      const one = asked.length === 1 ? cheetahs.find((cheetah) => cheetah.id === asked[0]) : undefined
      toast.success(`${one ? callSignOf(one) : `${changed} Cheetah${changed === 1 ? "" : "s"}`} added to ${names.get(programmeId) ?? "the programme"}.`)
      if (changed < asked.length) toast.info(`${asked.length - changed} could not be added. They may have been deleted.`)
      onAdded()
    },
    onError: (error) => notifyError(error, "The Cheetahs could not be added. Nothing was saved, so you can try again."),
  })

  return (
    <FleetPicker
      one="Cheetah"
      many="Cheetahs"
      placeholder="Call sign, plate, make or driver"
      note="Each car keeps its call sign, mileage, checks and driver. A Cheetah is on one programme at a time, and its past journeys stay as they were. Moving it clears its Papa."
      icon={Car}
      programmes={programmes}
      saving={add.isPending}
      onAdd={(keys, programmeId) => add.mutate({ keys, programmeId })}
      onCreateNew={(search, programmeId) => onCreateNew({ registration_number: /\d/.test(search) ? search : "", program_id: programmeId })}
      itemsFor={(programmeId) => cheetahs.map((cheetah) => {
        const plate = cheetah.registration_number || cheetah.reg_no
        const programme = cheetah.program_id ? names.get(cheetah.program_id) : undefined
        const car = [cheetah.make, cheetah.model].filter(Boolean).join(" ")
        return {
          key: cheetah.id,
          title: cheetahName(cheetah),
          detail: [
            car, plate, cheetah.driver_name,
            programme && `${open.has(cheetah.program_id!) ? "Now on" : "Last on"} ${programme}`,
            cheetah.status === "maintenance" && "In maintenance",
          ].filter(Boolean).join(" · "),
          text: [cheetah.call_sign, plate, car, cheetah.color, cheetah.driver_name, cheetah.papa_name, programme].filter(Boolean).join(" "),
          added: Boolean(programmeId) && cheetah.program_id === programmeId,
          blocked: cheetah.status === "retired" ? "Retired" : null,
        }
      })}
    />
  )
}

/** Puts drivers already on record on a programme's roster. */
export function KnownDriverPicker<T extends FleetDriver>({ drivers, cheetahs, assignments, programmes, startProgrammeId, userId, asMember, photoById, blockerFor, describeError, onAdded, onCreateNew }: {
  drivers: readonly T[]
  cheetahs: readonly FleetCheetah[]
  assignments: readonly RosterRow[]
  /** The open programmes this officer may add to. */
  programmes: readonly Programme[]
  startProgrammeId?: string
  userId: string
  /** A plain Tango member, saving through the database function for members. */
  asMember?: boolean
  photoById?: ReadonlyMap<string, string>
  /** Why the driver cannot work on that programme ('' = none chosen yet), or null. */
  blockerFor: (driver: T, programmeId: string) => string | null
  /** Turns a refusal by the database into one the officer can read. */
  describeError: (error: unknown) => unknown
  onAdded: (programmeId: string) => void
  onCreateNew: (start: { full_name: string; phone: string; program_id: string }) => void
}) {
  const supabase = createClient()
  const { programmes: everyProgramme } = useProgrammes()
  const names = useMemo(() => new Map(everyProgramme.map((programme) => [programme.id, programme.name])), [everyProgramme])
  const openProgrammeIds = everyProgramme.filter(isOpenProgramme).map((programme) => programme.id)
  const people = knownDrivers(drivers, (driver) => !blockerFor(driver, ""))

  const add = useMutation({
    mutationFn: async ({ chosen, programmeId }: { chosen: KnownDriver<T>[]; programmeId: string }) =>
      ({ ...await rosterKnownDrivers(supabase as any, chosen, programmeId, { userId, cheetahs, openProgrammeIds, asMember }), programmeId }),
    onSuccess: ({ added, skipped, programmeId }) => {
      const programme = names.get(programmeId) ?? "the programme"
      if (added.length > 0) toast.success(`${added.length === 1 ? added[0].driver.full_name : `${added.length} drivers`} added to ${programme}.`)
      if (skipped.length > 0) toast.info(`Already on ${programme}: ${skipped.map((person) => person.driver.full_name).join(", ")}.`)
      onAdded(programmeId)
    },
    onError: (error) => notifyError(describeError(error), "The drivers could not be added. Nothing was saved, so you can try again."),
  })

  return (
    <FleetPicker
      one="driver"
      many="drivers"
      placeholder="Name, phone or past programme"
      note="Phone, licence, photo and ratings stay with each driver. They bring their usual Cheetah when it is free, and past rosters stay as they were."
      icon={UserRound}
      programmes={programmes}
      startProgrammeId={startProgrammeId}
      saving={add.isPending}
      onAdd={(keys, programmeId) => add.mutate({ chosen: people.filter((person) => keys.includes(person.key)), programmeId })}
      onCreateNew={(search, programmeId) => {
        const phone = /^[\d\s()+-]{5,}$/.test(search)
        onCreateNew({ full_name: phone || /\d/.test(search) ? "" : search, phone: phone ? search : "", program_id: programmeId })
      }}
      itemsFor={(programmeId) => people.map((person) => {
        const { driver, ids } = person
        const mine = assignments.filter((row) => ids.includes(row.driver_id))
        const added = mine.some((row) => row.program_id === programmeId && (row.status === "assigned" || row.status === "confirmed"))
        const past = [...new Set(mine.filter((row) => row.program_id !== programmeId).map((row) => names.get(row.program_id)).filter(Boolean))].join(", ")
        const reason = blockerFor(driver, programmeId)
        const car = added || reason || !programmeId ? undefined : usualCheetah(ids, programmeId, cheetahs, { rows: assignments, openProgrammeIds })
        return {
          key: person.key,
          title: driver.full_name,
          detail: [driver.phone, driver.status === "off_duty" && "Off duty", car && `With ${callSignOf(car)}`, past].filter(Boolean).join(" · "),
          text: [driver.full_name, driver.phone, past].filter(Boolean).join(" "),
          photo: ids.map((id) => photoById?.get(id)).find(Boolean),
          added,
          blocked: reason && reason.charAt(0).toUpperCase() + reason.slice(1),
        }
      })}
    />
  )
}
