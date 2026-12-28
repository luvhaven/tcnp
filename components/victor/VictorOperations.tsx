"use client"

import { useReloadOnDeletion } from "@/hooks/useDashboardDeletions"
import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Plus, RefreshCw } from "lucide-react"
import { UserFacingError } from '@/lib/notify'
import { useProgrammes } from "@/lib/use-programmes"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { DateTimePicker } from "@/components/ui/date-time-picker"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Rows, Section, Toolbar } from "@/components/route/PageParts"
import { PanelRow } from "@/components/units/panel-parts"
import { cn } from "@/lib/utils"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { VICTOR_OPS_KEY, endBeforeStart, useVictorAction, useVictorDesk, useVictorTheatres, victorOpsKeys, type Row } from "@/components/victor/victor-ops-data"
import VictorPosts from "@/components/victor/VictorPosts"
import VictorWelcome from "@/components/victor/VictorWelcome"
import VictorMinistry from "@/components/victor/VictorMinistry"
import VictorBooks from "@/components/victor/VictorBooks"

type Props = {
  canManage: boolean
  currentUserId: string | null
  selectedTheatreId?: string | null
}

const SECTIONS = [
  { value: "positions", label: "Posts" },
  { value: "welcome", label: "Welcome and entourage" },
  { value: "ministry", label: "Guests and slides" },
  { value: "books", label: "Book desk" },
] as const

const BLANK_LINK = { programId: "", theatreId: "", label: "", startsAt: "", endsAt: "" }
/** "live", "not set": as a word at the start of a line. */
const statusWord = (value: string | null | undefined) => { const text = value || "not set up"; return text.charAt(0).toUpperCase() + text.slice(1) }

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
  const venues = desk.data?.venues ?? []
  const victorUnitId = desk.data?.victorUnitId ?? null

  const [chosenVenueId, setChosenVenueId] = useState("")
  const [followedTheatre, setFollowedTheatre] = useState<string | null | undefined>(undefined)
  // A theatre picked elsewhere on the page moves the desk to its venue, once.
  if (desk.data && followedTheatre !== (selectedTheatreId ?? null)) {
    setFollowedTheatre(selectedTheatreId ?? null)
    const linked = selectedTheatreId ? venues.find((venue) => venue.theatre_id === selectedTheatreId) : null
    if (linked) setChosenVenueId(linked.id)
  }
  const selectedVenue = venues.find((venue) => venue.id === chosenVenueId) ?? (programmesPending ? undefined : defaultVenue(venues, programmes))

  const [showVenueForm, setShowVenueForm] = useState(false)
  const [venueForm, setVenueForm] = useState(BLANK_LINK)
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
      setVenueForm(BLANK_LINK)
    }, [victorOpsKeys.desk])
  }

  return (
    <div className="space-y-5">
      <div>
        <Toolbar className="gap-x-2">
          <Select value={selectedVenue?.id ?? ""} onValueChange={setChosenVenueId}>
            <SelectTrigger aria-label="Programme venue" className="h-12 w-full bg-card text-row sm:h-11 sm:w-auto sm:min-w-[18rem] sm:max-w-md"><SelectValue placeholder="Choose a programme venue" /></SelectTrigger>
            <SelectContent>
              {venues.map((venue) => (
                <SelectItem key={venue.id} value={venue.id}>{venue.label}, {programmeName(venue.program_id)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" onClick={refreshAll} pending={desk.isFetching}>{!desk.isFetching && <RefreshCw aria-hidden="true" />}Refresh</Button>
          {canManage && <Button type="button" className="ml-auto" onClick={() => setShowVenueForm(true)}><Plus aria-hidden="true" />Add theatre</Button>}
        </Toolbar>
        {selectedVenue && (
          <p className="mt-2 px-2 text-caption text-muted-foreground nav:px-0">
            {theatreName(selectedVenue.theatre_id) || selectedVenue.label}, {programmeName(selectedVenue.program_id)}. {statusWord(selectedVenue.status || "planned")}.
            {!canManage && " Read only: the Victor head makes changes here."}
          </p>
        )}
      </div>

      <ListState
        query={desk}
        isEmpty={venues.length === 0}
        errorTitle="Victor Operations could not be loaded"
        empty={<EmptyState title="No programme venues yet" description={canManage ? "Use Add theatre to link a programme to a theatre and open its posts, welcome parties and book desk." : "The Victor head links each programme to its theatres here."} />}
      >
        {selectedVenue && (
          <Tabs value={section} onValueChange={openSection} className="space-y-5">
            <TabsList aria-label="Operations at this venue">
              {SECTIONS.map(({ value, label }) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
            </TabsList>
            {/* Each section is keyed by its venue, so nothing typed for one venue is saved to another. */}
            {SECTIONS.map(({ value }) => (
              <TabsContent key={value} value={value} forceMount={opened.includes(value) || undefined} className="mt-0 space-y-6 data-[state=inactive]:hidden">
                {value === "positions" && <VictorPosts key={selectedVenue.id} venue={selectedVenue} deployment={deploymentOf(selectedVenue.id)} unitId={victorUnitId} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
                {value === "welcome" && <VictorWelcome key={selectedVenue.id} venue={selectedVenue} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
                {value === "ministry" && <VictorMinistry key={selectedVenue.id} venue={selectedVenue} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
                {value === "books" && <VictorBooks key={selectedVenue.id} venue={selectedVenue} canManage={canManage} currentUserId={currentUserId} action={action} isBusy={isBusy} />}
              </TabsContent>
            ))}
          </Tabs>
        )}

        {venues.length > 1 && (
          <Section title="Every venue" count={venues.length} className="mt-6">
            <Rows aria-label="Readiness of each venue">
              {venues.map((venue) => {
                const deployment = deploymentOf(venue.id)
                const active = venue.id === selectedVenue?.id
                return (
                  <PanelRow key={venue.id} className={cn("px-0", active && "bg-primary-wash [--sf:var(--primary-wash)]")}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setChosenVenueId(venue.id)}
                      className="flex min-h-[60px] w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-row">{venue.label}</span>
                        <span className={cn("mt-0.5 block break-words text-caption", !active && "text-muted-foreground")}>{programmeName(venue.program_id)}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-row">{statusWord(deployment?.status)}</span>
                        {deployment && <span className={cn("block text-caption tabular-nums", !active && "text-muted-foreground")}>{deployment.readiness || 0}% ready</span>}
                      </span>
                    </button>
                  </PanelRow>
                )
              })}
            </Rows>
          </Section>
        )}
      </ListState>

      <Dialog open={canManage && showVenueForm} onOpenChange={(open) => { setShowVenueForm(open); if (!open) setVenueForm(BLANK_LINK) }} dirty={JSON.stringify(venueForm) !== JSON.stringify(BLANK_LINK)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add a theatre to a programme</DialogTitle>
            <DialogDescription>It opens the posts, welcome parties and book desk for that theatre.</DialogDescription>
          </DialogHeader>
          <form onSubmit={createProgramVenue} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Programme" required>{(control) => (
                <Select value={venueForm.programId} onValueChange={(value) => setVenueForm({ ...venueForm, programId: value })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose a programme" /></SelectTrigger>
                  <SelectContent>{programmes.map((programme) => <SelectItem key={programme.id} value={programme.id}>{programme.name}</SelectItem>)}</SelectContent>
                </Select>
              )}</Field>
              <Field label="Theatre" required error={theatres.isError && !theatres.data ? "The theatres could not be loaded." : undefined}>{(control) => (
                <Select value={venueForm.theatreId} onValueChange={(value) => setVenueForm({ ...venueForm, theatreId: value })}>
                  <SelectTrigger {...control}><SelectValue placeholder="Choose a theatre" /></SelectTrigger>
                  <SelectContent>{(theatres.data ?? []).map((theatre) => <SelectItem key={theatre.id} value={theatre.id}>{theatre.name}{theatre.city ? `, ${theatre.city}` : ""}</SelectItem>)}</SelectContent>
                </Select>
              )}</Field>
              <Field label="Starts">{(control) => <DateTimePicker {...control} value={venueForm.startsAt} onChange={(value) => setVenueForm((current) => ({ ...current, startsAt: value }))} />}</Field>
              <Field label="Ends" error={venueTimeError}>{(control) => <DateTimePicker {...control} value={venueForm.endsAt} onChange={(value) => setVenueForm((current) => ({ ...current, endsAt: value }))} />}</Field>
            </div>
            <Field label="Display name" hint="Leave it empty to use the theatre's name.">{(control) => <Input {...control} value={venueForm.label} onChange={(event) => setVenueForm({ ...venueForm, label: event.target.value })} />}</Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={isBusy("venue:new")} disabled={Boolean(venueTimeError)}>Add theatre</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
