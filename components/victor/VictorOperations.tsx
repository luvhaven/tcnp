"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Armchair, BookOpen, MapPin, Plus, Presentation, RefreshCw, ShieldCheck, Users } from "lucide-react"
import { UserFacingError } from '@/lib/notify'
import { useProgrammes } from "@/lib/use-programmes"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { DateTimePicker } from "@/components/ui/date-time-picker"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { VICTOR_OPS_KEY, endBeforeStart, useVictorAction, useVictorDesk, useVictorTheatres, victorOpsKeys, type Row } from "@/components/victor/victor-ops-data"
import VictorPosts from "@/components/victor/VictorPosts"
import VictorWelcome from "@/components/victor/VictorWelcome"
import VictorMinistry from "@/components/victor/VictorMinistry"
import VictorBooks from "@/components/victor/VictorBooks"
import { defaultProgrammeFirst } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

type Props = {
  canManage: boolean
  currentUserId: string | null
  selectedTheatreId?: string | null
}

const SECTIONS = [
  { value: "positions", label: "Posts A–F", icon: Armchair },
  { value: "welcome", label: "Welcome & entourage", icon: Users },
  { value: "ministry", label: "Guests & slides", icon: Presentation },
  { value: "books", label: "Book desk", icon: BookOpen },
] as const

/**
 * The venue to open on when none has been chosen: one on a programme that is
 * running, then one still being planned, then the latest.
 */
export function defaultVenue(venues: Row[], programmes: { id: string; status: string | null }[]): Row | undefined {
  const status = new Map(programmes.map((programme) => [programme.id, programme.status]))
  return venues.find((venue) => status.get(venue.program_id) === "active")
    ?? venues.find((venue) => status.get(venue.program_id) === "planning")
    ?? venues[0]
}

export default function VictorOperations({ canManage: legacyCanManage, currentUserId, selectedTheatreId }: Props) {
  const db = createClient() as any
  const queryClient = useQueryClient()
  const victorAccess = useUnitAccess("victor")
  // Every write here is RLS can_manage_unit('victor') (the Victor head or a
  // platform admin; Command is not in those policies). The answer comes from
  // the shared membership query (useUnitAccess), the same one rule the page
  // uses; the page's own `canManage` is the same flag, so either is enough.
  // The database still enforces every write.
  const canManage = legacyCanManage || victorAccess.canManage
  const { action, isBusy } = useVictorAction(canManage)

  const desk = useVictorDesk()
  const theatres = useVictorTheatres()
  const { programmes, isPending: programmesPending } = useProgrammes()
  const appDefaultProgramme = useDefaultProgrammeId()
  const venues = desk.data?.venues ?? []
  // The default programme's venues are looked at first when the desk picks one itself.
  const venuesToPickFrom = defaultProgrammeFirst(venues, appDefaultProgramme, (venue) => venue.program_id)
  const victorUnitId = desk.data?.victorUnitId ?? null

  const [chosenVenueId, setChosenVenueId] = useState("")
  const [followedTheatre, setFollowedTheatre] = useState<string | null | undefined>(undefined)
  // A theatre picked elsewhere on the page moves the desk to its venue, once.
  if (desk.data && followedTheatre !== (selectedTheatreId ?? null)) {
    setFollowedTheatre(selectedTheatreId ?? null)
    const linked = selectedTheatreId ? venuesToPickFrom.find((venue) => venue.theatre_id === selectedTheatreId) : null
    if (linked) setChosenVenueId(linked.id)
  }
  const selectedVenue = venues.find((venue) => venue.id === chosenVenueId) ?? (programmesPending ? undefined : defaultVenue(venuesToPickFrom, programmes))

  const [showVenueForm, setShowVenueForm] = useState(false)
  const [venueForm, setVenueForm] = useState({ programId: "", theatreId: "", label: "", startsAt: "", endsAt: "" })
  const venueTimeError = endBeforeStart(venueForm.startsAt, venueForm.endsAt)

  const [section, setSection] = useState<string>("positions")
  // A section reads its data when first opened, and then stays, so what is
  // half typed in one is still there after looking at another.
  const [opened, setOpened] = useState<readonly string[]>(["positions"])
  const openSection = (next: string) => {
    setSection(next)
    setOpened((current) => current.includes(next) ? current : [...current, next])
  }

  const refreshAll = () => { void queryClient.invalidateQueries({ queryKey: VICTOR_OPS_KEY }) }
  useReloadOnDeletion(['users', 'papas', 'operational_post_assignments', 'welcome_party_members'], refreshAll)

  const programmeName = (id: string) => programmes.find((programme) => programme.id === id)?.name || "Programme"
  const theatreName = (id: string | null) => theatres.data?.find((theatre) => theatre.id === id)?.name
  const deploymentOf = (venueId: string) => desk.data?.deployments.find((item) => item.program_venue_id === venueId)

  const createProgramVenue = (event: FormEvent) => {
    event.preventDefault()
    void action("venue:new", "Theatre added to the programme.", async () => {
      const label = venueForm.label.trim() || theatreName(venueForm.theatreId)
      if (!venueForm.programId || !venueForm.theatreId || !label) throw new UserFacingError("Choose a programme and a theatre.")
      if (venueTimeError) throw new UserFacingError(venueTimeError)
      const { error } = await db.from("program_venues").insert({
        program_id: venueForm.programId,
        theatre_id: venueForm.theatreId,
        label,
        timezone: "Africa/Lagos",
        starts_at: venueForm.startsAt || null,
        ends_at: venueForm.endsAt || null,
        status: "planned",
        is_primary: false,
        created_by: currentUserId,
      })
      if (error) throw error
      setShowVenueForm(false)
      setVenueForm({ programId: "", theatreId: "", label: "", startsAt: "", endsAt: "" })
    }, [victorOpsKeys.desk])
  }

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <CardHeader className="border-b pb-4">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></div>
              <div><CardTitle className="text-lg">Victor Operations Desk</CardTitle><CardDescription className="mt-0.5 text-xs">Posts, welcome parties, presentations and books for each programme venue.</CardDescription></div>
            </div>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
              <Select value={selectedVenue?.id ?? ""} onValueChange={setChosenVenueId}>
                <SelectTrigger aria-label="Programme venue" className="h-9 min-w-0 bg-background text-xs sm:w-[22rem]"><SelectValue placeholder="Select a programme venue" /></SelectTrigger>
                <SelectContent>
                  {venues.map((venue) => (
                    <SelectItem key={venue.id} value={venue.id}>{venue.label} · {programmeName(venue.program_id)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5 text-xs" onClick={refreshAll} pending={desk.isFetching}>{!desk.isFetching && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}Refresh</Button>
              {canManage && (
                <Button type="button" size="sm" className="h-9 gap-1.5 text-xs" aria-expanded={showVenueForm} onClick={() => setShowVenueForm((value) => !value)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />Add theatre
                </Button>
              )}
            </div>
          </div>
          {selectedVenue && (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="outline" className="gap-1 bg-background"><MapPin className="h-3 w-3" aria-hidden="true" />{theatreName(selectedVenue.theatre_id) || selectedVenue.label}</Badge>
              <Badge variant="outline" className="bg-background">{programmeName(selectedVenue.program_id)}</Badge>
              <Badge variant="outline" className="bg-background">{selectedVenue.status || "planned"}</Badge>
              {!canManage && <Badge variant="secondary">Read-only member view</Badge>}
            </div>
          )}
        </CardHeader>
        {canManage && showVenueForm && (
          <form onSubmit={createProgramVenue} className="grid gap-3 border-b bg-muted/10 p-4 md:grid-cols-3">
            <Field label="Programme" required>{(control) => (
              <Select value={venueForm.programId} onValueChange={(value) => setVenueForm({ ...venueForm, programId: value })}>
                <SelectTrigger {...control}><SelectValue placeholder="Choose a programme" /></SelectTrigger>
                <SelectContent>{programmes.map((programme) => <SelectItem key={programme.id} value={programme.id}>{programme.name}</SelectItem>)}</SelectContent>
              </Select>
            )}</Field>
            <Field label="Theatre" required error={theatres.isError && !theatres.data ? "The theatres could not be loaded." : undefined}>{(control) => (
              <Select value={venueForm.theatreId} onValueChange={(value) => setVenueForm({ ...venueForm, theatreId: value })}>
                <SelectTrigger {...control}><SelectValue placeholder="Choose a theatre" /></SelectTrigger>
                <SelectContent>{(theatres.data ?? []).map((theatre) => <SelectItem key={theatre.id} value={theatre.id}>{theatre.name}{theatre.city ? ` · ${theatre.city}` : ""}</SelectItem>)}</SelectContent>
              </Select>
            )}</Field>
            <Field label="Display name" hint="Leave blank to use the theatre's name.">{(control) => <Input {...control} value={venueForm.label} onChange={(event) => setVenueForm({ ...venueForm, label: event.target.value })} />}</Field>
            <Field label="Starts">{(control) => <DateTimePicker {...control} value={venueForm.startsAt} onChange={(value) => setVenueForm((current) => ({ ...current, startsAt: value }))} />}</Field>
            <Field label="Ends" error={venueTimeError}>{(control) => <DateTimePicker {...control} value={venueForm.endsAt} onChange={(value) => setVenueForm((current) => ({ ...current, endsAt: value }))} />}</Field>
            <div className="flex items-end gap-2">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setShowVenueForm(false)}>Cancel</Button>
              <Button type="submit" className="flex-1" pending={isBusy("venue:new")} disabled={Boolean(venueTimeError)}>Add theatre</Button>
            </div>
          </form>
        )}
      </Card>

      <ListState
        query={desk}
        isEmpty={venues.length === 0}
        errorTitle="Victor Operations could not be loaded"
        empty={<Card><CardContent className="flex min-h-56 flex-col items-center justify-center text-center"><MapPin className="h-8 w-8 text-muted-foreground/40" aria-hidden="true" /><p className="mt-3 text-sm font-semibold">No programme venues yet</p><p className="mt-1 max-w-md text-xs text-muted-foreground">{canManage ? "Use Add theatre to link a programme to a theatre and open its posts, welcome parties and book desk." : "The Victor head links each programme to its theatres here."}</p></CardContent></Card>}
      >
        {venues.length > 1 && (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label="Readiness of each venue">
            {venues.map((venue) => {
              const deployment = deploymentOf(venue.id)
              const active = venue.id === selectedVenue?.id
              return (
                <button
                  key={venue.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setChosenVenueId(venue.id)}
                  className={cn(
                    "rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "border-primary/40 bg-primary/5" : "bg-card hover:border-primary/25 hover:bg-muted/20"
                  )}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold">{venue.label}</span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">{programmeName(venue.program_id)}</span>
                    </span>
                    <Badge variant="outline" className="shrink-0 text-xs">{deployment?.status || "not set"}</Badge>
                  </span>
                  <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <span className="block h-full rounded-full bg-success" style={{ width: `${deployment?.readiness || 0}%` }} />
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">{deployment?.readiness || 0}% estimated readiness</span>
                </button>
              )
            })}
          </div>
        )}

        {selectedVenue && (
          <Tabs value={section} onValueChange={openSection} className="space-y-4">
            <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1 md:grid-cols-4">
              {SECTIONS.map(({ value, label, icon: Icon }) => <TabsTrigger key={value} value={value} className="gap-1.5 text-xs"><Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}</TabsTrigger>)}
            </TabsList>
            {/* Each section is keyed by its venue, so nothing typed for one venue is saved to another. */}
            {SECTIONS.map(({ value }) => (
              <TabsContent key={value} value={value} forceMount={opened.includes(value) || undefined} className="space-y-4 data-[state=inactive]:hidden">
                {value === "positions" && <VictorPosts key={selectedVenue.id} venue={selectedVenue} deployment={deploymentOf(selectedVenue.id)} unitId={victorUnitId} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
                {value === "welcome" && <VictorWelcome key={selectedVenue.id} venue={selectedVenue} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
                {value === "ministry" && <VictorMinistry key={selectedVenue.id} venue={selectedVenue} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
                {value === "books" && <VictorBooks key={selectedVenue.id} venue={selectedVenue} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
              </TabsContent>
            ))}
          </Tabs>
        )}
      </ListState>
    </div>
  )
}
