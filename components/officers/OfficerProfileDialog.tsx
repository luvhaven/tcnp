'use client'
import { officerAccountStatus, officerRoleLabel } from '@/lib/officer-directory'

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Check, Circle, Copy, Mail, Phone } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { callName } from "@/lib/call-name"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Field } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { Fact, Facts } from "@/components/route/PageParts"
import { computeProfileCompletion } from "@/lib/profile-completion"
import { normalizeOscarLabel } from "@/lib/utils"
import { SECOND_OSCAR_SLUGS, oscarLabel, unitSlugForOscarLabel } from "@/lib/second-oscar"
import { OfficerMenu, officerInitials, officerName, teamLabel } from "@/components/officers/OfficerRows"
import { StatusBadge } from "@/components/officers/StatusBadge"
import { formatLagosDate, formatLagosDateTime } from "@/lib/lagos-date"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'

export type OfficerProfileData = {
  id: string
  email: string
  full_name: string | null
  phone: string | null
  oscar: string | null
  role: string
  unit: string | null
  current_title_id: string | null
  is_active: boolean
  is_online?: boolean
  activation_status: string
  photo_url?: string | null
  team?: string | null
  is_team_head?: boolean | null
  created_at: string
  date_of_birth?: string | null
  gender?: string | null
  address?: string | null
  local_government_area?: string | null
  state?: string | null
  nearest_bus_stop_landmark?: string | null
  city?: string | null
  bio?: string | null
  profile_completed_at?: string | null
  last_seen?: string | null
  updated_at?: string | null
}

interface OfficerProfileDialogProps {
  officer: OfficerProfileData | null
  open: boolean
  onOpenChange: (open: boolean) => void
  canManage?: boolean
  onEdit?: (officer: OfficerProfileData) => void
  onAssignTitle?: (officer: OfficerProfileData) => void
  onToggleActivation?: (officer: OfficerProfileData) => void
  onDelete?: (officer: OfficerProfileData) => void
  onAssignmentUpdated?: (officerId: string, assignment: { oscar: string; team: string | null }) => void
}

type SecondOscar = { slug: string; access_level: string }
const NO_SECOND_OSCAR = "none"

const OSCAR_UNITS = ["Command", "Alpha Oscar", "Compliance Oscar", "November (Den)", "November (Nest)", "Serial Oscar", "Tango Oscar", "Training Oscar", "Victor Oscar", "Welfare Oscar"]
const PROTOCOL_TEAMS = [
  { value: "strength", label: "Team Strength" },
  { value: "wisdom", label: "Team Wisdom" },
  { value: "swift", label: "Team Swift" },
]

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
]

export function OfficerProfileDialog({
  officer,
  open,
  onOpenChange,
  canManage = false,
  onEdit,
  onAssignTitle,
  onToggleActivation,
  onDelete,
  onAssignmentUpdated
}: OfficerProfileDialogProps) {
  const [assignmentDraft, setAssignmentDraft] = useState({ oscar: "", team: "" })
  // null until the officer's details have loaded: nothing is sent before then.
  const [secondDraft, setSecondDraft] = useState<string | null>(null)
  const [savingAssignment, setSavingAssignment] = useState(false)

  useEffect(() => {
    setAssignmentDraft({ oscar: officer?.oscar || "", team: officer?.team || "" })
  }, [officer?.id, officer?.oscar, officer?.team])

  const saveAssignment = async () => {
    if (!officer || !assignmentDraft.oscar) return
    setSavingAssignment(true)
    try {
      const response = await fetch(`/api/officers/${officer.id}/assignment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          oscar: assignmentDraft.oscar,
          team: assignmentDraft.team || null,
          // Only when it was changed; left out, the second Oscar is not touched.
          ...(secondChanged ? { second_oscar: secondDraft === NO_SECOND_OSCAR ? null : secondDraft } : {}),
        }),
      })
      const result = await response.json().catch(() => ({}))
      // The Oscar and team may have been saved even when the second Oscar was refused.
      if (result.officer) onAssignmentUpdated?.(officer.id, { oscar: result.officer.oscar, team: result.officer.team })
      // Read the second Oscar back as it now stands, saved or refused.
      if (secondChanged) void refetchDetails()
      if (!response.ok) throw new UserFacingError(result.error || "Failed to update officer assignment")
      toast.success("Officer assignment updated")
    } catch (error) {
      notifyError(error, "Failed to update officer assignment")
    } finally {
      setSavingAssignment(false)
    }
  }
  // Query full assignment and operational data when dialog is opened
  const { data: details, isLoading: loadingDetails, isFetching: fetchingDetails, refetch: refetchDetails } = useQuery({
    queryKey: ['officer-details', officer?.id],
    queryFn: async () => {
      if (!officer?.id) return null
      const res = await fetch(`/api/officers/${officer.id}/details`)
      if (!res.ok) throw new UserFacingError('Failed to load officer details')
      return res.json()
    },
    enabled: open && !!officer?.id,
    staleTime: 30 * 1000
  })

  const secondOscars: SecondOscar[] = useMemo(() => (details?.secondOscars ?? []) as SecondOscar[], [details])
  const savedSecond = secondOscars[0]?.slug ?? NO_SECOND_OSCAR
  const detailsLoaded = Boolean(details)
  useEffect(() => {
    setSecondDraft(detailsLoaded && !details?.secondOscarFailed ? savedSecond : null)
  }, [officer?.id, detailsLoaded, details?.secondOscarFailed, savedSecond])
  const secondChanged = secondDraft !== null && secondDraft !== savedSecond
  const firstOscarSlug = unitSlugForOscarLabel(assignmentDraft.oscar)

  const mergedOfficer: OfficerProfileData | null = useMemo(() => {
    if (!officer) return null
    if (details?.officer) {
      return {
        ...officer,
        ...details.officer,
        is_active: officer.is_active,
        is_online: officer.is_online,
        activation_status: officer.activation_status,
        role: officer.role,
      }
    }
    return officer
  }, [officer, details])

  const completion = useMemo(() => {
    if (!mergedOfficer) return { percent: 0, isComplete: false, missing: [], missingRequired: [] }
    return computeProfileCompletion({
      role: mergedOfficer.role,
      full_name: mergedOfficer.full_name,
      photo_url: mergedOfficer.photo_url,
      phone: mergedOfficer.phone,
      oscar: mergedOfficer.oscar,
      team: mergedOfficer.team,
      date_of_birth: mergedOfficer.date_of_birth,
      gender: mergedOfficer.gender,
      local_government_area: mergedOfficer.local_government_area,
      state: mergedOfficer.state,
      nearest_bus_stop_landmark: mergedOfficer.nearest_bus_stop_landmark,
      city: mergedOfficer.city,
      bio: mergedOfficer.bio,
    })
  }, [mergedOfficer])

  if (!mergedOfficer) return null

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied`)
    } catch {
      toast.error(`${label} could not be copied. Press and hold it to copy.`)
    }
  }

  // Format birthday (Month + Day only, no year)
  let birthdayFormatted = null
  if (mergedOfficer.date_of_birth) {
    try {
      const raw = mergedOfficer.date_of_birth.trim()
      const parts = raw.split('-')
      if (parts.length === 3) {
        // YYYY-MM-DD
        const m = parseInt(parts[1], 10) - 1
        const d = parseInt(parts[2], 10)
        if (!isNaN(m) && !isNaN(d) && m >= 0 && m < 12 && d > 0 && d <= 31) {
          birthdayFormatted = `${MONTH_NAMES[m]} ${d}`
        }
      } else if (parts.length === 2) {
        // MM-DD
        const m = parseInt(parts[0], 10) - 1
        const d = parseInt(parts[1], 10)
        if (!isNaN(m) && !isNaN(d) && m >= 0 && m < 12 && d > 0 && d <= 31) {
          birthdayFormatted = `${MONTH_NAMES[m]} ${d}`
        }
      }
      if (!birthdayFormatted) {
        const dob = new Date(raw.includes('T') ? raw : raw + 'T00:00:00')
        if (!isNaN(dob.getTime())) {
          birthdayFormatted = `${MONTH_NAMES[dob.getUTCMonth()]} ${dob.getUTCDate()}`
        }
      }
    } catch {
      birthdayFormatted = mergedOfficer.date_of_birth
    }
  }

  const formattedJoinDate = mergedOfficer.created_at ? formatLagosDate(mergedOfficer.created_at) : "Not recorded"
  const formattedLastSeen = mergedOfficer.is_online ? "Online now" : mergedOfficer.last_seen ? formatLagosDateTime(mergedOfficer.last_seen) : "Never recorded"
  const accountStatus = officerAccountStatus(mergedOfficer)
  const team = teamLabel(mergedOfficer.team)

  const titleAssignments = details?.titleAssignments || []
  const dutyAssignments = details?.dutyAssignments || []
  // "Could not be read" must never be shown as "none".
  const readFailed = (part: "titlesFailed" | "dutiesFailed" | "secondOscarFailed") => !details || Boolean(details[part])
  const retry = <T extends string>(title: T) => (
    <ErrorState title={title} onRetry={() => { void refetchDetails() }} retrying={fetchingDetails} />
  )
  const loading = (label: string) => (
    <div role="status" className="space-y-3 py-3">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map(line => <Skeleton key={line} className="h-10 w-full" />)}
    </div>
  )
  const homeKnown = Boolean(mergedOfficer.local_government_area?.trim() && mergedOfficer.state?.trim() && mergedOfficer.nearest_bus_stop_landmark?.trim())
  const nothing = (text: string) => <span className="font-normal text-muted-foreground">{text}</span>

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(var(--app-h)-2.5rem)] max-w-2xl flex-col overflow-hidden p-0 [--sf:var(--card)] sm:max-h-[calc(var(--app-h)-2rem)] sm:p-0">
        {/* All of it scrolls: with a fixed head, little was left of a phone. Close stays in its corner. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <div className="flex items-start gap-3.5 pr-10">
            <Avatar className="h-[76px] w-[76px] shrink-0">
              {mergedOfficer.photo_url ? (
                <AvatarImage src={mergedOfficer.photo_url} full alt={mergedOfficer.full_name || "Officer"} />
              ) : (
                <AvatarFallback className="text-title">{officerInitials(mergedOfficer.full_name || mergedOfficer.email)}</AvatarFallback>
              )}
            </Avatar>
            <div className="min-w-0 flex-1 self-center">
              <DialogTitle>{mergedOfficer.full_name || "Unnamed Officer"}</DialogTitle>
              <p className="mt-1 break-words text-caption text-muted-foreground">
                {[officerRoleLabel(mergedOfficer.role), normalizeOscarLabel(mergedOfficer.oscar), ...secondOscars.map((second) => oscarLabel(second.slug)), team && (mergedOfficer.is_team_head ? `${team}, Team Head` : team)].filter(Boolean).join(", ")}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <StatusBadge status={accountStatus.toLowerCase()} />
                {mergedOfficer.is_online && <span className="text-caption font-semibold">Online now</span>}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2 [&>*]:flex-[1_1_7rem]">
            {mergedOfficer.phone && <Button variant="dark" asChild className="min-w-0"><a href={`tel:${mergedOfficer.phone}`}><Phone aria-hidden="true" /><span className="min-w-0 truncate">Call{mergedOfficer.full_name?.trim() ? ` ${callName(mergedOfficer.full_name)}` : ""}</span></a></Button>}
            <Button variant="outline" asChild><a href={`mailto:${mergedOfficer.email}`}><Mail aria-hidden="true" />Email</a></Button>
            {canManage && onEdit && <Button variant="outline" onClick={() => { onOpenChange(false); onEdit(mergedOfficer) }}>Edit</Button>}
            {canManage && (onAssignTitle || onToggleActivation || onDelete) && (
              <OfficerMenu
                name={officerName(mergedOfficer)}
                variant="outline"
                className="!flex-none"
                items={[
                  onAssignTitle && { label: "Role and title", run: () => { onOpenChange(false); onAssignTitle(mergedOfficer) } },
                  onToggleActivation && { label: accountStatus === "Active" ? "Deactivate" : "Activate", run: () => onToggleActivation(mergedOfficer) },
                  onDelete && mergedOfficer.role !== 'dev_admin' && { label: "Delete", danger: true, run: () => { onOpenChange(false); onDelete(mergedOfficer) } },
                ]}
              />
            )}
          </div>

          <Tabs defaultValue="overview" className="mt-3">
            <TabsList aria-label="About this officer">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="personal">Personal</TabsTrigger>
              <TabsTrigger value="titles">Titles and roles</TabsTrigger>
              <TabsTrigger value="duties">Duties</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="mt-2 space-y-5">
              <Facts className="border-b border-border">
                <Fact name="Phone">
                  {mergedOfficer.phone ? (
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0 break-words tabular-nums">{mergedOfficer.phone}</span>
                      <Button aria-label="Copy phone number" size="icon" variant="ghost" className="-my-1.5 shrink-0" onClick={() => copyToClipboard(mergedOfficer.phone!, "Phone")}><Copy aria-hidden="true" /></Button>
                    </span>
                  ) : nothing("Not provided")}
                </Fact>
                <Fact name="Email">
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-all">{mergedOfficer.email}</span>
                    <Button aria-label="Copy email" size="icon" variant="ghost" className="-my-1.5 shrink-0" onClick={() => copyToClipboard(mergedOfficer.email, "Email")}><Copy aria-hidden="true" /></Button>
                  </span>
                </Fact>
                <Fact name="Last online">{formattedLastSeen}</Fact>
                <Fact name="Joined">{formattedJoinDate}</Fact>
                {!canManage && (
                  <>
                    <Fact name="Oscar">{normalizeOscarLabel(mergedOfficer.oscar) || nothing("None")}</Fact>
                    <Fact name="Second Oscar">{secondOscars.length > 0 ? secondOscars.map((second) => oscarLabel(second.slug)).join(", ") : nothing("None")}</Fact>
                    <Fact name="Team" detail={mergedOfficer.is_team_head && team ? "Team Head" : undefined}>{team ?? nothing("Unassigned")}</Fact>
                  </>
                )}
              </Facts>

              {canManage && (
                <section aria-labelledby="officer-assignment" className="rounded-lg bg-muted p-3.5">
                  <h3 id="officer-assignment" className="text-title-sm font-extrabold">Oscar and team</h3>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <Field label="Oscar">
                      {control => (
                        <Select value={assignmentDraft.oscar} onValueChange={(oscar) => setAssignmentDraft((draft) => ({ ...draft, oscar }))}>
                          <SelectTrigger {...control}><SelectValue placeholder="Choose an Oscar" /></SelectTrigger>
                          <SelectContent>{OSCAR_UNITS.map((unit) => <SelectItem key={unit} value={unit}>{unit}</SelectItem>)}</SelectContent>
                        </Select>
                      )}
                    </Field>
                    <Field label="Team">
                      {control => (
                        <Select value={assignmentDraft.team || "unassigned"} onValueChange={(value) => setAssignmentDraft((draft) => ({ ...draft, team: value === "unassigned" ? "" : value }))}>
                          <SelectTrigger {...control}><SelectValue placeholder="Choose a team" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="unassigned">Unassigned</SelectItem>
                            {PROTOCOL_TEAMS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      )}
                    </Field>
                    <Field
                      label="Second Oscar"
                      className="sm:col-span-2"
                      hint={secondOscars.length > 1 ? `Also in ${secondOscars.slice(1).map((second) => oscarLabel(second.slug)).join(", ")}. Saving a second Oscar here replaces these.` : undefined}
                      error={!loadingDetails && readFailed("secondOscarFailed") ? (
                        <>
                          We couldn&apos;t load the second Oscar, so it can&apos;t be changed yet.{" "}
                          <button type="button" className="hit-area underline underline-offset-4" disabled={fetchingDetails} onClick={() => { void refetchDetails() }}>Try again</button>
                        </>
                      ) : undefined}
                    >
                      {control => (
                        <Select value={secondDraft ?? NO_SECOND_OSCAR} onValueChange={setSecondDraft} disabled={secondDraft === null}>
                          <SelectTrigger {...control}><SelectValue placeholder="None" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NO_SECOND_OSCAR}>None</SelectItem>
                            {SECOND_OSCAR_SLUGS.filter((slug) => slug !== firstOscarSlug).map((slug) => <SelectItem key={slug} value={slug}>{oscarLabel(slug)}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      )}
                    </Field>
                  </div>
                  <Button variant="dark" className="mt-4 w-full sm:w-auto" pending={savingAssignment} onClick={saveAssignment} disabled={!assignmentDraft.oscar || secondDraft === firstOscarSlug || (!secondChanged && assignmentDraft.oscar === (mergedOfficer.oscar || "") && (assignmentDraft.team || "") === (mergedOfficer.team || ""))}>
                    {savingAssignment ? "Saving…" : "Save assignment"}
                  </Button>
                </section>
              )}

              {/* Birthday and address come with the details, so nothing is counted before them. */}
              {!detailsLoaded ? (loadingDetails ? loading("Loading the rest of this profile…") : retry("We couldn't load the rest of this profile")) : (
                <section aria-labelledby="officer-completion">
                  <h3 id="officer-completion" className="text-title-sm font-extrabold">Profile <span className="font-semibold tabular-nums text-muted-foreground">{completion.percent}% complete</span></h3>
                  <ul className="mt-1.5 grid gap-x-4 sm:grid-cols-2">
                    {([
                      ["Headshot photo", mergedOfficer.photo_url],
                      ["Full name", mergedOfficer.full_name],
                      ["Phone number", mergedOfficer.phone],
                      ["Birthday", mergedOfficer.date_of_birth],
                      ["Home location", homeKnown],
                    ] as const).map(([label, given]) => (
                      <li key={label} className="flex min-h-9 items-center gap-2 text-body">
                        {given
                          ? <><Check className="h-[1.125rem] w-[1.125rem] shrink-0 text-success-text" aria-hidden="true" />{label}</>
                          : <><Circle className="h-[1.125rem] w-[1.125rem] shrink-0 text-muted-foreground" aria-hidden="true" /><span>{label}<span className="text-muted-foreground">, missing</span></span></>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </TabsContent>

            <TabsContent value="personal" className="mt-2 space-y-5">
              {!detailsLoaded ? (loadingDetails ? loading("Loading personal details…") : retry("We couldn't load this officer's personal details")) : (
                <>
                  <Facts className="border-b border-border">
                    <Fact name="Birthday">{birthdayFormatted || nothing("Not given")}</Fact>
                    <Fact name="Gender">{mergedOfficer.gender ? mergedOfficer.gender.charAt(0).toUpperCase() + mergedOfficer.gender.slice(1) : nothing("Not given")}</Fact>
                    <Fact name="City">{mergedOfficer.city || nothing("Not given")}</Fact>
                    <Fact name="Local government area">{mergedOfficer.local_government_area || nothing("Not given")}</Fact>
                    <Fact name="State">{mergedOfficer.state || nothing("Not given")}</Fact>
                    <Fact name="Nearest bus stop or landmark">{mergedOfficer.nearest_bus_stop_landmark || nothing("Not given")}</Fact>
                    {mergedOfficer.address && <Fact name="Previous address">{mergedOfficer.address}</Fact>}
                  </Facts>
                  <section aria-labelledby="officer-about">
                    <h3 id="officer-about" className="text-title-sm font-extrabold">About</h3>
                    <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-body">{mergedOfficer.bio || <span className="text-muted-foreground">No biography yet.</span>}</p>
                  </section>
                </>
              )}
            </TabsContent>

            <TabsContent value="titles" className="mt-2">
              {loadingDetails ? loading("Loading titles…") : readFailed("titlesFailed") ? retry("We couldn't load this officer's titles") : (
                <>
                  {titleAssignments.length === 0 ? (
                    <EmptyState title="No titles held" description={`Works as ${normalizeOscarLabel(mergedOfficer.oscar) || officerRoleLabel(mergedOfficer.role)}.`} />
                  ) : (
                    <ul className="divide-y divide-border">
                      {titleAssignments.map((assignment: any) => (
                        <li key={assignment.id} className="flex min-h-[60px] items-center justify-between gap-3 py-2.5">
                          <div className="min-w-0">
                            <p className="break-words text-row">{assignment.official_titles?.name || "Assigned role"}{assignment.official_titles?.is_team_lead && <span className="font-normal text-muted-foreground">, Team Lead</span>}</p>
                            <p className="break-words text-caption text-muted-foreground">{assignment.programs?.name ? `${assignment.programs.name}${assignment.programs.status ? `, ${assignment.programs.status}` : ''}` : "General title, no programme"}</p>
                            {assignment.assigned_at && (
                              <p className="break-words text-caption text-muted-foreground">Given {formatLagosDate(assignment.assigned_at)}{assignment.assigned_by_user?.full_name ? ` by ${assignment.assigned_by_user.full_name}` : ''}</p>
                            )}
                          </div>
                          {assignment.is_active ? <Badge variant="success">Active</Badge> : <Badge variant="secondary">Past</Badge>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {canManage && onAssignTitle && <Button variant="outline" className="mt-3" onClick={() => { onOpenChange(false); onAssignTitle(mergedOfficer) }}>Manage titles</Button>}
                </>
              )}
            </TabsContent>

            <TabsContent value="duties" className="mt-2">
              {loadingDetails ? loading("Loading journeys…") : readFailed("dutiesFailed") ? retry("We couldn't load this officer's duties") : dutyAssignments.length === 0 ? (
                <EmptyState title="No recent journeys" description="This officer has not been a duty officer on a journey yet." />
              ) : (
                <ul aria-label="Recent journeys as a duty officer" className="divide-y divide-border">
                  {dutyAssignments.map((duty: any) => {
                    const journey = duty.journeys
                    const papa = journey?.papas
                    return (
                      <li key={duty.id} className="flex min-h-[60px] items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="break-words text-row">{papa?.full_name ? `${papa.title ? `${papa.title} ` : ''}${papa.full_name}` : "Papa not recorded"}</p>
                          <p className="break-words text-caption text-muted-foreground">{journey?.origin || "Origin not given"} to {journey?.destination || "destination not given"}</p>
                          <p className="text-caption tabular-nums text-muted-foreground">{journey?.scheduled_departure ? formatLagosDateTime(journey.scheduled_departure) : "No departure time"}{duty.is_lead && <b className="font-semibold text-foreground">, Lead DO</b>}</p>
                        </div>
                        {duty.status === 'acknowledged'
                          ? <Badge variant="success">Accepted</Badge>
                          : <Badge variant="warning">{duty.status ? duty.status.charAt(0).toUpperCase() + duty.status.slice(1) : "Pending"}</Badge>}
                      </li>
                    )
                  })}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  )
}
