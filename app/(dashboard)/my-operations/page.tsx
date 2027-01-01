"use client"

import { Fragment, useState, useEffect, useMemo, useRef } from 'react'
import MyDenWork from '@/components/den/MyDenWork'
import MyUnitTasksCard from '@/components/units/MyUnitTasksCard'
import Link from 'next/link'
import { toast } from 'sonner'
import { Check, ChevronDown, ChevronRight, Clock } from 'lucide-react'
import DOHelpPanel from '@/components/operations/DOHelpPanel'
import DOFeedbackForm from '@/components/operations/DOFeedbackForm'
import DriverRatings from '@/components/operations/DriverRatings'
import DOPresentationAssets from '@/components/operations/DOPresentationAssets'
import CurrentMissionCard, { NewAssignmentCard } from '@/components/operations/CurrentMissionCard'
import MissionStrip from '@/components/operations/MissionStrip'
import ConnectionStatusPill from '@/components/operations/ConnectionStatusPill'
import CheetahPrerequisites from '@/components/cheetahs/CheetahPrerequisites'
import FlowerChecklist from '@/components/cheetahs/FlowerChecklist'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ErrorState } from '@/components/ui/error-state'
import { CallSignLabel } from '@/components/route/CallSignGlyph'
import { RoadMessage } from '@/components/route/EmptyRoad'
import { Hood } from '@/components/route/Hood'
import { Fact, Facts, Row, Rows } from '@/components/route/PageParts'
import { Skeleton } from '@/components/ui/skeleton'
import { notificationService } from '@/lib/services/notificationService'
import { useMyOperations, isOwnAssignment, type ActiveProgram, type OpsJourney } from '@/hooks/useMyOperations'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useNow } from '@/hooks/useNow'
import { markMyOpsWorkRead } from '@/hooks/useUnreadAssignments'
import { createClient } from '@/lib/supabase/client'
import { canViewLiveTracking, cn } from '@/lib/utils'
import { isPreDeparture, orderMissions, postOpReports } from '@/lib/duty-workflow'
import { formatLagosDate, formatLagosDateTime, formatLagosTime, todayInLagos } from '@/lib/lagos-date'
import { groupUpcoming, journeyTime } from '@/lib/journey-time'

const TERMINAL = ['completed', 'cancelled']

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * Reminders already shown on this device, kept for as long as the app is open.
 * Held in the page alone, every return to it inside the last 15 minutes
 * announced the same departure again.
 */
const REMINDERS_SHOWN_KEY = 'tcnp:journey-reminders-shown'
function remindersShown(): Set<string> {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(REMINDERS_SHOWN_KEY) ?? '[]')
    return new Set(Array.isArray(stored) ? stored : [])
  } catch { return new Set() }
}
function rememberReminders(keys: Set<string>) {
  try { window.sessionStorage.setItem(REMINDERS_SHOWN_KEY, JSON.stringify([...keys].slice(-100))) } catch { /* private mode: this page still remembers */ }
}

export default function MyOperationsPage() {
  const {
    loading, journeys, activePrograms, completedAssignments, submittedReportIds, finishedPapaKeys,
    userId, userRole, isAdminUser, liveState,
    loadFailed, reload, patchJourney, patchOwnDutyOfficer, markReportSubmitted,
  } = useMyOperations()
  const { data: currentUser } = useCurrentUser()
  // Same check /tracking/live applies, so the link never leads to "Access Restricted".
  // The Oscar is a display label, never leadership (passed as null).
  const canOpenLiveMap = Boolean(currentUser && canViewLiveTracking(currentUser.role, null, currentUser.has_admin_access))
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [openReportId, setOpenReportId] = useState<string | null>(null)

  // Most pressing first, so the first one is always the mission to show.
  const myAssigned = useMemo(() => {
    const own = journeys.filter(j => isOwnAssignment(j, userId))
    return orderMissions(own, j => j.duty_officers?.find(d => d.user_id === userId)?.status === 'pending')
  }, [journeys, userId])
  const programFeed = useMemo(() => journeys.filter(j => !myAssigned.some(a => a.id === j.id)), [journeys, myAssigned])
  const upcoming = useMemo(() => journeys.filter(j => isPreDeparture(j.status)), [journeys])
  // A Papa has a journey per trip. The driver is rated after every one; the
  // post-op report is one per Papa, due only once his whole operation is over:
  // his sessions have ended and he has boarded his flight (or, for a Papa who
  // does not fly, once the programme has ended). Until then it waits.
  const { due: pendingReports, submitted: submittedReports, waiting: waitingReports } = useMemo(
    () => postOpReports(completedAssignments, submittedReportIds, finishedPapaKeys),
    [completedAssignments, submittedReportIds, finishedPapaKeys]
  )

  // Selection always resolves to one of the officer's OWN active journeys —
  // a stale id (completed, reassigned, or a Programme Feed row) falls back to the
  // first assignment instead of rendering an empty panel. A new assignment never
  // takes the place of a mission under way: it is announced above it instead.
  const awaitingAnswer = myAssigned.find(j => j.duty_officers?.find(d => d.user_id === userId)?.status === 'pending')
  const selected = myAssigned.find(j => j.id === selectedJourneyId) ?? myAssigned[0] ?? null

  // Opening My Operations is seeing your work: clear the My Ops badge once
  // per visit. A failure only leaves the badge up, so it is not surfaced.
  const markedWorkReadFor = useRef<string | null>(null)
  useEffect(() => {
    if (!userId || markedWorkReadFor.current === userId) return
    markedWorkReadFor.current = userId
    markMyOpsWorkRead(createClient(), userId).catch(err => {
      console.warn('Could not clear the My Ops badge:', err)
    })
  }, [userId])

  // ── Reminder engine ─────────────────────────────────────────────────────
  // Fires once per journey per threshold, on the first check at or below it.
  // An exact one-minute window (the old approach) was skipped whenever the
  // phone slept or the tab was throttled through that minute.
  const firedReminders = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!userId || myAssigned.length === 0) return
    const fired = firedReminders.current ??= remindersShown()
    const check = () => {
      const now = Date.now()
      for (const j of myAssigned) {
        if (TERMINAL.includes(j.status)) continue
        const papa = j.papas ? `${j.papas.title} ${j.papas.full_name}` : 'Papa'
        const route = `${j.origin} → ${j.destination}`
        const fire = (key: string, title: string) => {
          if (fired.has(key)) return
          fired.add(key)
          rememberReminders(fired)
          // At the bottom: at the top it lay over the Papa's name and the last call sign.
          toast.warning(title, { description: `${papa}: ${route}`, duration: 8000, position: 'bottom-center' })
          void notificationService.showNotification({ title, body: `${papa}: ${route}`, tag: key, requireInteraction: true })
          void fetch('/api/notifications/journey-reminder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ journey_id: j.id, type: key }),
          }).catch(() => { /* non-critical */ })
        }
        const check = (iso: string | null, kind: 'dep' | 'arr', verb: string) => {
          if (!iso) return
          const mins = (new Date(iso).getTime() - now) / 60000
          // Don't announce a departure that is long past (page opened late)
          if (Number.isNaN(mins) || mins < -10) return
          if (mins <= 5) {
            fired.add(`${j.id}:${kind}:15`) // superseded
            fire(`${j.id}:${kind}:5`, mins < 1 ? `${verb} now` : `${verb} in ${Math.round(mins)} min`)
          } else if (mins <= 15) {
            fire(`${j.id}:${kind}:15`, `${verb} in ${Math.round(mins)} minutes`)
          }
        }
        if (isPreDeparture(j.status)) check(j.etd ?? j.scheduled_departure, 'dep', 'Departing')
        else check(j.eta ?? j.scheduled_arrival, 'arr', 'Arriving')
      }
    }
    check()
    const interval = setInterval(check, 30_000)
    return () => clearInterval(interval)
  }, [myAssigned, userId])

  if (loading) return <MyOperationsSkeleton />

  // The hook only sets userId after a successful load, and reports a failed one
  // through liveState ('stale' online, 'offline' without a network). Together
  // they mean "nothing has ever loaded" — which must not read as "no mission".
  const neverLoaded = !userId && (loadFailed || liveState === 'offline')
  if (neverLoaded) {
    return (
      <>
        <Hood title="My Ops" status={<ConnectionStatusPill state={liveState} />} description="Your assignments and reports" />
        <Card className="p-0">
          <ErrorState
            title="We couldn't load your operations"
            description="Your assignments did not load, so we can't tell whether you have an active mission. Check your connection and try again."
            retrying={retrying}
            onRetry={() => {
              setRetrying(true)
              void reload().finally(() => setRetrying(false))
            }}
          />
        </Card>
      </>
    )
  }

  const tabs = [
    ...(programFeed.length > 0 || isAdminUser ? ['program'] : []),
    ...(upcoming.length > 0 ? ['upcoming'] : []),
    ...(completedAssignments.length > 0 ? ['postop'] : []),
  ]
  // Pending post-op reports are the officer's outstanding duty — open there first
  const defaultTab = pendingReports.length > 0 && myAssigned.length === 0 ? 'postop' : tabs[0]
  const currentTab = activeTab && tabs.includes(activeTab) ? activeTab : defaultTab
  const openReport = pendingReports.find(j => j.id === openReportId) ?? pendingReports[0]
  const canUpdateSelected = !!selected // only own assignments are ever selected
  // A trip that has just ended is rated before the next one starts, so its form
  // comes first until the officer is under way (or still has to accept).
  const ratingsFirst = !selected || (isPreDeparture(selected.status) && selected.id !== awaitingAnswer?.id)

  // Work from the officer's units. Below the mission while one is running, so
  // the journey is the first thing on the screen; first when there is none.
  const unitWork = (
    <>
      <MyDenWork currentUserId={userId ?? null} />
      {/* My tasks in every other unit (the Den's are in MyDenWork above); renders nothing when there are none. */}
      <MyUnitTasksCard currentUserId={userId ?? null} excludeUnits={['november_den']} />
    </>
  )
  const live = <ConnectionStatusPill state={liveState} />
  // Changes nothing about what this page shows: only who can see every journey in the feed.
  const access = isAdminUser ? 'Every active journey, with leadership access' : 'Your assignments and reports'

  return (
    <div className="space-y-6 [@media(max-height:749px)]:space-y-5">
      {/* The mission draws the hood itself: who, the route and the next call sign. */}
      {!selected && <Hood title="My Ops" status={live} description={access} />}
      {!selected && unitWork}

      {/* Keyed, so a half-written rating survives when the mission starts and the two swap places. */}
      {(ratingsFirst ? ['ratings', 'mission'] : ['mission', 'ratings']).map(block => <Fragment key={block}>{block === 'ratings' ? (
        // Rate the driver after every trip, straight away, not only with the post-op report.
        <DriverRatings journeys={completedAssignments} userId={userId} pendingOnly />
      ) : selected ? (
        <CurrentMissionCard
          key={selected.id}
          journey={selected}
          currentUserId={userId}
          onChanged={() => { void reload() }}
          onStatusPatched={(status) => patchJourney(selected.id, { status, status_updated_at: new Date().toISOString() })}
          onAcknowledged={(patch) => patchOwnDutyOfficer(selected.id, patch)}
          live={live}
          // A new assignment is announced and answered here, above the mission, never instead of it.
          assignment={awaitingAnswer && awaitingAnswer.id !== selected.id ? (
            <NewAssignmentCard
              key={awaitingAnswer.id}
              journey={awaitingAnswer}
              currentUserId={userId}
              onChanged={() => { void reload() }}
              onAcknowledged={(patch) => patchOwnDutyOfficer(awaitingAnswer.id, patch)}
            />
          ) : null}
        />
      ) : (
        <Card className="p-0">
          <RoadMessage
            title="No active mission"
            action={pendingReports.length > 0 && (
              <Button variant="outline" onClick={() => setActiveTab('postop')}>
                {pendingReports.length} post-op report{pendingReports.length === 1 ? '' : 's'} due
              </Button>
            )}
          >
            {activePrograms.length > 0 && !activePrograms[0].assigned_at && isAdminUser
              ? <>The current programme is <strong>{activePrograms[0].name}</strong>. A journey assigned to you will appear here.</>
              : activePrograms.length > 0
              ? <>You are deployed to <strong>{activePrograms[0].name}</strong> as <strong>{activePrograms[0].assigned_title || 'Protocol Officer'}</strong>. Journey assignments will appear here once scheduled.</>
              : 'You have no active journey assignments. Contact your Tango Oscar or Captain to receive an assignment.'}
          </RoadMessage>
        </Card>
      )}</Fragment>)}

      {myAssigned.length > 1 && (
        <section aria-labelledby="my-missions">
          <h2 id="my-missions" className="mb-2 px-2 text-title-sm nav:px-0">Your missions <span className="font-semibold tabular-nums text-muted-foreground">{myAssigned.length}</span></h2>
          <MissionStrip
            journeys={myAssigned}
            selectedId={selected?.id ?? null}
            onSelect={id => { setSelectedJourneyId(id); document.getElementById('main-content')?.scrollTo?.({ top: 0 }) }}
            currentUserId={userId}
          />
        </section>
      )}

      {/* A report that is due must not sit unseen below a live mission. */}
      {selected && pendingReports.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-foreground" role="status">
          <Clock className="h-5 w-5 shrink-0 text-warning-text" aria-hidden />
          <p className="min-w-0 flex-[1_1_10rem] text-body font-semibold">
            {pendingReports.length === 1 ? 'A post-op report is due.' : `${pendingReports.length} post-op reports are due.`}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              setActiveTab('postop')
              document.getElementById('my-ops-feeds')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          >
            Write report
          </Button>
        </div>
      )}

      {selected && unitWork}

      {/* ── Supporting material, collapsed until needed ────────────────── */}
      {selected && canUpdateSelected && isPreDeparture(selected.status) && selected.cheetahs?.id && (
        <Section title="Pre-op checklists">
          <div className="grid gap-4 md:grid-cols-2">
            <CheetahPrerequisites
              cheetahId={selected.cheetahs.id}
              cheetahCallSign={selected.cheetahs.call_sign ?? selected.cheetahs.registration_number}
            />
            <FlowerChecklist
              cheetahId={selected.cheetahs.id}
              cheetahCallSign={selected.cheetahs.call_sign ?? selected.cheetahs.registration_number}
            />
          </div>
        </Section>
      )}

      {/* A music minister has no slides to hand over. */}
      {selected?.papa_id && !selected.papas?.is_music_minister && (
        <Section title="Presentation assets">
          <DOPresentationAssets
            papaId={selected.papa_id}
            programId={selected.program_id}
            papaName={selected.papas?.full_name || 'the Papa'}
            canUpload={canUpdateSelected}
          />
        </Section>
      )}

      {(userRole === 'delta_oscar' || myAssigned.length > 0) && (
        <Section title="DO Quick Reference"><DOHelpPanel /></Section>
      )}

      {activePrograms.length > 0 && (
        <div className="space-y-2">
          {activePrograms.map(prog => <ProgramSummary key={prog.id} program={prog} canOpenLiveMap={canOpenLiveMap} />)}
        </div>
      )}

      {/* ── Feeds and reports ───────────────────────────────────────────── */}
      {tabs.length > 0 && currentTab && (
        <Tabs id="my-ops-feeds" value={currentTab} onValueChange={setActiveTab} className="scroll-mt-20 space-y-4">
          <TabsList aria-label="Other journeys">
            {tabs.includes('program') && (
              <TabsTrigger value="program">
                Programme feed
                {programFeed.length > 0 && <span className="ml-1.5 tabular-nums text-muted-foreground">{programFeed.length}</span>}
              </TabsTrigger>
            )}
            {tabs.includes('upcoming') && (
              <TabsTrigger value="upcoming">
                Upcoming
                <span className="ml-1.5 tabular-nums text-muted-foreground">{upcoming.length}</span>
              </TabsTrigger>
            )}
            {tabs.includes('postop') && (
              <TabsTrigger value="postop">
                Post-op report
                {pendingReports.length > 0 && <span className="ml-1.5 font-bold tabular-nums text-warning-text">{pendingReports.length} due</span>}
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="program" className="space-y-3">
            <p className="px-2 text-body text-muted-foreground nav:px-0">Every active journey in your programmes. You can look, not change.</p>
            {(isAdminUser ? journeys : programFeed).length === 0
              ? <Card className="p-0"><RoadMessage title="No active journeys" /></Card>
              : <Rows>{(isAdminUser ? journeys : programFeed).map(j => <JourneyFeedRow key={j.id} journey={j} />)}</Rows>}
          </TabsContent>

          <TabsContent value="upcoming">
            <UpcomingJourneys journeys={upcoming} userId={userId} />
          </TabsContent>

          <TabsContent value="postop" className="space-y-4">
            <p className="max-w-prose px-2 text-body text-muted-foreground nav:px-0">One report for each Papa, when his whole operation is over: his sessions have ended and he has boarded his flight. The plane does not have to take off first. For a Papa who does not fly, it opens when the programme ends. You rate the driver after every journey, separately. Required per SOP TCNP.01.08.</p>
            {/* One long form at a time; what was typed in the others is kept on the phone. */}
            {pendingReports.map(j => j.id !== openReport?.id ? (
              <Rows key={j.id}>
                <Row
                  title={`Write the report for ${j.papas?.full_name ?? 'this Papa'}`}
                  trailing={<ChevronRight className="h-5 w-5 shrink-0" aria-hidden />}
                  onOpen={() => setOpenReportId(j.id)}
                />
              </Rows>
            ) : (
              <DOFeedbackForm
                key={j.id}
                journeyId={j.id}
                papaNme={j.papas?.full_name ? `${j.papas.title || ''} ${j.papas.full_name}`.trim() : 'Unknown Papa'}
                onSubmit={() => markReportSubmitted(j.id)}
              />
            ))}
            {waitingReports.length > 0 && (
              <p className="rounded-xl bg-card px-4 py-3 text-body text-card-foreground" role="status">
                {waitingReports.length === 1
                  ? `The post-op report for ${waitingReports[0].papas?.full_name ?? 'your Papa'} opens once his sessions are over and he has boarded his flight.`
                  : `${waitingReports.length} post-op reports open once each Papa's sessions are over and he has boarded his flight.`}
              </p>
            )}
            {pendingReports.length === 0 && waitingReports.length === 0 && (
              <p className="flex items-center gap-2 px-2 text-body nav:px-0" role="status">
                <Check className="h-5 w-5 shrink-0 text-success-text" aria-hidden />All post-op reports are submitted.
              </p>
            )}
            {submittedReports.length > 0 && (
              <Rows aria-label="Submitted reports">
                {submittedReports.map(j => (
                  <Row
                    key={j.id}
                    title={j.papas?.full_name ?? 'Journey'}
                    detail={`${j.origin} to ${j.destination}`}
                    trailing={<span className="flex shrink-0 items-center gap-1 text-caption font-semibold"><Check className="h-4 w-4 text-success-text" aria-hidden />Submitted</span>}
                  />
                ))}
              </Rows>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}

// ─── Collapsed section ────────────────────────────────────────────────────────

function Section({ title, detail, children }: { title: string; detail?: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl bg-card text-card-foreground [--sf:var(--card)]">
      <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 rounded-xl px-3.5 py-2 hover:bg-muted/50 active:bg-muted [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block break-words text-row">{title}</span>
          {detail && <span className="block break-words text-caption text-muted-foreground">{detail}</span>}
        </span>
        <ChevronDown className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="border-t border-border p-3.5">{children}</div>
    </details>
  )
}

// ─── Program summary (one line, expands for details) ──────────────────────────

function ProgramSummary({ program, canOpenLiveMap }: { program: ActiveProgram; canOpenLiveMap: boolean }) {
  return (
    <Section title={program.name} detail={[`Programme ${program.status}`, program.assigned_title].filter(Boolean).join(', ')}>
      <Facts>
        {program.theatre_name && <Fact name="Theatre" detail={program.theatre_address}>{program.theatre_name}</Fact>}
        {program.start_date && (
          <Fact name="Dates">
            {formatLagosDate(program.start_date)}
            {program.end_date && program.end_date !== program.start_date && ` to ${formatLagosDate(program.end_date)}`}
          </Fact>
        )}
        {program.assigned_unit && <Fact name="Unit">{program.assigned_unit}</Fact>}
      </Facts>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button asChild variant="outline"><Link href={`/chat?programId=${program.id}`}>Programme chat</Link></Button>
        {canOpenLiveMap && <Button asChild variant="outline"><Link href="/tracking/live">Live map</Link></Button>}
      </div>
    </Section>
  )
}

// ─── Loading skeleton (mirrors the page: hood, then the sheet) ────────────────

function MyOperationsSkeleton() {
  return (
    <>
      <Hood title="My Ops">
        <div className="space-y-3 px-5 pt-1 nav:px-7" aria-hidden>
          <Skeleton className="h-8 w-56 max-w-full" />
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-10 w-full nav:max-w-xl" />
        </div>
        <div className="px-3 pt-4" aria-hidden><Skeleton className="h-[88px] w-full rounded-xl nav:max-w-xl [@media(max-height:749px)]:h-[76px]" /></div>
      </Hood>
      <div className="space-y-3" role="status" aria-label="Loading operations">
        <Skeleton className="h-[76px] w-full rounded-xl" />
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-14 w-full rounded-xl" />
        <span className="sr-only">Loading your operations…</span>
      </div>
    </>
  )
}

// ─── Read-only feed row ────────────────────────────────────────────────────────

/** What has not left yet, under the day it leaves, with a countdown that keeps counting. */
function UpcomingJourneys({ journeys, userId }: { journeys: OpsJourney[]; userId: string | null }) {
  const now = useNow(20_000)
  return (
    <div className="space-y-5">
      {groupUpcoming(journeys, now).map(group => (
        <section key={group.title} aria-label={group.title}>
          <h3 className="mb-1.5 text-label text-muted-foreground max-nav:px-2">{group.title}</h3>
          <Rows>{group.journeys.map(j => <JourneyFeedRow key={j.id} journey={j} upcomingAt={now} dayNamed={group.namesDay} mine={isOwnAssignment(j, userId)} />)}</Rows>
        </section>
      ))}
    </div>
  )
}

/**
 * `upcomingAt` is the time now, given where the journey is listed as still to
 * leave; `dayNamed` says the heading above already gives the day.
 */
function JourneyFeedRow({ journey, upcomingAt, dayNamed = false, mine = false }: { journey: OpsJourney; upcomingAt?: number; dayNamed?: boolean; mine?: boolean }) {
  const lead = journey.duty_officers?.find(d => d.is_lead)
  const depIso = journey.etd ?? journey.scheduled_departure
  const depTime = depIso ? new Date(depIso) : null
  const upcoming = upcomingAt === undefined ? null : journeyTime(depIso, upcomingAt, true)
  const departs = depTime && !Number.isNaN(depTime.getTime())
    ? upcoming
      ? <><span className="font-semibold tabular-nums text-foreground">{dayNamed ? upcoming.clock : upcoming.when}</span>{upcoming.countdown && <span className={cn('tabular-nums', upcoming.late && 'font-semibold text-warning-text')}> {upcoming.countdown}</span>}</>
      : `leaves ${todayInLagos(depTime) === todayInLagos() ? formatLagosTime(depTime) : formatLagosDateTime(depTime)}`
    : null
  const who = [lead && (lead.users?.full_name ?? 'DO'), journey.cheetahs?.call_sign].filter(Boolean).join(', ')

  return (
    <Row
      title={`${journey.papas?.title ?? ''} ${journey.papas?.full_name ?? 'Unknown Papa'}`.trim()}
      detail={<>{journey.origin} to {journey.destination}{departs && <>, {departs}</>}{mine && <span className="font-semibold text-foreground">, yours</span>}{who && <span className="block">{who}</span>}</>}
      trailing={<CallSignLabel sign={journey.status} width={36} />}
    />
  )
}
