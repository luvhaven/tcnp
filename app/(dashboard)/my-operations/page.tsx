"use client"

import { Fragment, useState, useEffect, useMemo, useRef } from 'react'
import { defaultFirst } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'
import MyDenWork from '@/components/den/MyDenWork'
import MyUnitTasksCard from '@/components/units/MyUnitTasksCard'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  Radio, Car, Clock, Crown, Shield, MessageSquare, Navigation, Sparkles,
  ChevronDown, ClipboardCheck, Images, CheckCircle2, BookOpen,
} from 'lucide-react'
import DOHelpPanel from '@/components/operations/DOHelpPanel'
import DOFeedbackForm from '@/components/operations/DOFeedbackForm'
import DriverRatings from '@/components/operations/DriverRatings'
import DOPresentationAssets from '@/components/operations/DOPresentationAssets'
import CurrentMissionCard from '@/components/operations/CurrentMissionCard'
import MissionStrip from '@/components/operations/MissionStrip'
import ConnectionStatusPill from '@/components/operations/ConnectionStatusPill'
import CheetahPrerequisites from '@/components/cheetahs/CheetahPrerequisites'
import FlowerChecklist from '@/components/cheetahs/FlowerChecklist'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CallSignChip } from '@/components/ui/call-sign-chip'
import { ErrorState } from '@/components/ui/error-state'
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
  // Of the officer's programmes, the default programme is the one named first.
  const appDefaultProgramme = useDefaultProgrammeId()
  const firstProgramme = defaultFirst(activePrograms, appDefaultProgramme)[0]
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
          toast.warning(title, { description: `${papa}: ${route}`, duration: 15000 })
          const alsoInInbox = fetch('/api/notifications/journey-reminder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ journey_id: j.id, type: key }),
          }).then(response => response.ok, () => false)
          void notificationService.showNotification({ title, body: `${papa}: ${route}`, tag: key, requireInteraction: true, alsoInInbox })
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
      <div className="space-y-5">
        <PageHeader
          icon={Navigation}
          title="My Operations"
          description="Your assignments, updates and journey reminders"
          actions={<ConnectionStatusPill state={liveState} />}
        />
        <Card>
          <CardContent className="p-0">
            <ErrorState
              title="We couldn't load your operations"
              description="Your assignments did not load, so we can't tell whether you have an active mission. Please try again."
              retrying={retrying}
              onRetry={() => {
                setRetrying(true)
                void reload().finally(() => setRetrying(false))
              }}
            />
          </CardContent>
        </Card>
      </div>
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
  const selectedIsLive = !!selected && !TERMINAL.includes(selected.status)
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

  return (
    <div className={cn('space-y-5', selectedIsLive && 'pb-32 md:pb-0')}>
      {/* Header */}
      <PageHeader
        icon={Navigation}
        title="My Operations"
        description={isAdminUser ? 'Every active journey, with leadership access' : 'Your assignments, updates and journey reminders'}
        actions={
          <>
            <ConnectionStatusPill state={liveState} />
            {isAdminUser && (
              <Badge className="border border-primary/30 bg-primary/20 text-primary">
                <Shield className="mr-1 h-3 w-3" aria-hidden />Leadership
              </Badge>
            )}
          </>
        }
      />

      {/* ── Current mission — first whenever there is one ──────────────── */}
      {!selected && unitWork}

      {myAssigned.length > 1 && (
        <MissionStrip journeys={myAssigned} selectedId={selected?.id ?? null} onSelect={setSelectedJourneyId} currentUserId={userId} />
      )}

      {/* A new assignment is announced here, above the mission, never instead of it. */}
      {awaitingAnswer && selected && awaitingAnswer.id !== selected.id && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3" role="status">
          <p className="min-w-0 flex-1 text-sm font-medium text-foreground">
            New assignment{awaitingAnswer.papas?.full_name ? ` with ${awaitingAnswer.papas.full_name}` : ''}: {awaitingAnswer.origin} → {awaitingAnswer.destination}. It needs your answer.
          </p>
          <Button variant="outline" className="min-h-11" onClick={() => setSelectedJourneyId(awaitingAnswer.id)}>
            See assignment
          </Button>
        </div>
      )}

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
        />
      ) : (
        <Card className="bg-muted/20">
          <CardContent className="flex flex-col items-center justify-center px-4 py-10 text-center">
            <Radio className="mb-3 h-10 w-10 text-muted-foreground" aria-hidden />
            <h2 className="mb-1 text-lg font-semibold">No active mission</h2>
            <p className="max-w-md text-sm text-muted-foreground">
              {firstProgramme && !firstProgramme.assigned_at && isAdminUser
                ? <>The current programme is <strong>{firstProgramme.name}</strong>. A journey assigned to you will appear here.</>
                : firstProgramme
                ? <>You are deployed to <strong>{firstProgramme.name}</strong> as <strong>{firstProgramme.assigned_title || 'Protocol Officer'}</strong>. Journey assignments will appear here once scheduled.</>
                : 'You have no active journey assignments. Contact your Tango Oscar or Captain to receive an assignment.'}
            </p>
            {pendingReports.length > 0 && (
              <Button variant="outline" className="mt-4 min-h-11" onClick={() => setActiveTab('postop')}>
                {pendingReports.length} post-op report{pendingReports.length === 1 ? '' : 's'} due
              </Button>
            )}
          </CardContent>
        </Card>
      )}</Fragment>)}

      {/* A report that is due must not sit unseen below a live mission. */}
      {selected && pendingReports.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3" role="status">
          <p className="min-w-0 flex-1 text-sm font-medium text-foreground">
            {pendingReports.length === 1 ? 'A post-op report is due.' : `${pendingReports.length} post-op reports are due.`}
          </p>
          <Button
            variant="outline"
            className="min-h-11"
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
        <Section title="Pre-op checklists" icon={ClipboardCheck}>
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
        <Section title="Presentation assets" icon={Images}>
          <DOPresentationAssets
            papaId={selected.papa_id}
            programId={selected.program_id}
            papaName={selected.papas?.full_name || 'the Papa'}
            canUpload={canUpdateSelected}
          />
        </Section>
      )}

      {(userRole === 'delta_oscar' || myAssigned.length > 0) && (
        <Section title="DO Quick Reference" icon={BookOpen}><DOHelpPanel /></Section>
      )}

      {activePrograms.length > 0 && (
        <div className="space-y-2">
          {activePrograms.map(prog => <ProgramSummary key={prog.id} program={prog} canOpenLiveMap={canOpenLiveMap} />)}
        </div>
      )}

      {/* ── Feeds and reports ───────────────────────────────────────────── */}
      {tabs.length > 0 && currentTab && (
        <Tabs id="my-ops-feeds" value={currentTab} onValueChange={setActiveTab} className="scroll-mt-20 space-y-4">
          <TabsList className="h-auto flex-wrap">
            {tabs.includes('program') && (
              <TabsTrigger value="program" className="min-h-10 text-sm">
                Programme Feed
                {programFeed.length > 0 && <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-xs">{programFeed.length}</Badge>}
              </TabsTrigger>
            )}
            {tabs.includes('upcoming') && (
              <TabsTrigger value="upcoming" className="min-h-10 text-sm">
                Upcoming
                <Badge variant="outline" className="ml-1 h-5 px-1.5 text-xs">{upcoming.length}</Badge>
              </TabsTrigger>
            )}
            {tabs.includes('postop') && (
              <TabsTrigger value="postop" className="min-h-10 text-sm">
                Post-Op Report
                {pendingReports.length > 0 && (
                  <Badge variant="outline" className="ml-1 h-5 border-warning/40 px-1.5 text-xs text-warning">{pendingReports.length}</Badge>
                )}
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="program" className="space-y-3">
            <p className="text-sm text-muted-foreground">Every active journey in your programmes. You can look, not change.</p>
            {(isAdminUser ? journeys : programFeed).map(j => <JourneyFeedCard key={j.id} journey={j} />)}
            {(isAdminUser ? journeys : programFeed).length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">No active journeys.</p>
            )}
          </TabsContent>

          <TabsContent value="upcoming">
            <UpcomingJourneys journeys={upcoming} userId={userId} />
          </TabsContent>

          <TabsContent value="postop" className="space-y-4">
            <p className="text-sm text-muted-foreground">One report for each Papa, when his whole operation is over: his sessions have ended and he has boarded his flight. The plane does not have to take off first. For a Papa who does not fly, it opens when the programme ends. You rate the driver after every journey, separately. Required per SOP TCNP.01.08.</p>
            {/* One long form at a time; what was typed in the others is kept on the phone. */}
            {pendingReports.map(j => j.id !== openReport?.id ? (
              <Button key={j.id} variant="outline" className="min-h-11 w-full justify-start" onClick={() => setOpenReportId(j.id)}>
                <span className="truncate">Write the report for {j.papas?.full_name ?? 'this Papa'}</span>
              </Button>
            ) : (
              <DOFeedbackForm
                key={j.id}
                journeyId={j.id}
                papaNme={j.papas?.full_name ? `${j.papas.title || ''} ${j.papas.full_name}`.trim() : 'Unknown Papa'}
                onSubmit={() => markReportSubmitted(j.id)}
              />
            ))}
            {waitingReports.length > 0 && (
              <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground" role="status">
                {waitingReports.length === 1
                  ? `The post-op report for ${waitingReports[0].papas?.full_name ?? 'your Papa'} opens once his sessions are over and he has boarded his flight.`
                  : `${waitingReports.length} post-op reports open once each Papa's sessions are over and he has boarded his flight.`}
              </p>
            )}
            {pendingReports.length === 0 && waitingReports.length === 0 && (
              <p className="rounded-md border border-success/30 bg-success/5 p-3 text-sm text-success" role="status">
                All post-op reports are submitted.
              </p>
            )}
            {submittedReports.length > 0 && (
              <ul className="space-y-1 text-sm text-muted-foreground" aria-label="Submitted reports">
                {submittedReports.map(j => (
                  <li key={j.id} className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />
                    <span className="truncate">
                      {j.papas?.full_name ?? 'Journey'} · {j.origin} → {j.destination} — report submitted
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}

// ─── Collapsed section ────────────────────────────────────────────────────────

function Section({ title, icon: Icon, children }: {
  title: string
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
}) {
  return (
    <details className="group rounded-xl border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-xl px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Icon className="h-4 w-4 text-primary" aria-hidden />
        <span className="flex-1">{title}</span>
        <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t p-3 sm:p-4">{children}</div>
    </details>
  )
}

// ─── Program summary (one line, expands for details) ──────────────────────────

function ProgramSummary({ program, canOpenLiveMap }: { program: ActiveProgram; canOpenLiveMap: boolean }) {
  return (
    <details className="group rounded-xl border border-primary/20 bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-xl px-4 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-semibold">{program.name}</span>
          <span className="text-muted-foreground"> · {program.status}{program.assigned_title ? ` · ${program.assigned_title}` : ''}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 border-t p-4 text-sm">
        {program.theatre_name && (
          <p><span className="text-muted-foreground">Theatre:</span> <strong>{program.theatre_name}</strong>{program.theatre_address ? ` (${program.theatre_address})` : ''}</p>
        )}
        {program.start_date && (
          <p>
            <span className="text-muted-foreground">Dates:</span> {formatLagosDate(program.start_date)}
            {program.end_date && program.end_date !== program.start_date && ` to ${formatLagosDate(program.end_date)}`}
          </p>
        )}
        {program.assigned_unit && <p><span className="text-muted-foreground">Unit:</span> {program.assigned_unit}</p>}
        <div className="flex flex-wrap gap-2">
          <Button asChild className="min-h-11 gap-1.5">
            <Link href={`/chat?programId=${program.id}`}>
              <MessageSquare className="h-4 w-4" aria-hidden />Programme Chat
            </Link>
          </Button>
          {canOpenLiveMap && (
            <Button variant="outline" asChild className="min-h-11 gap-1.5">
              <Link href="/tracking/live">
                <Navigation className="h-4 w-4" aria-hidden />Live Map
              </Link>
            </Button>
          )}
        </div>
      </div>
    </details>
  )
}

// ─── Loading skeleton (mirrors the page: header, mission card, sections) ──────

function MyOperationsSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading operations">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="min-w-0 space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-64 max-w-full" />
          </div>
        </div>
        <Skeleton className="h-7 w-20 rounded-full" />
      </div>
      <div className="space-y-4 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-5 w-48 max-w-full" />
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
        <Skeleton className="h-4 w-56 max-w-full" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
        <Skeleton className="h-12 w-full rounded-lg" />
      </div>
      <Skeleton className="h-12 w-full rounded-xl" />
      <Skeleton className="h-12 w-full rounded-xl" />
      <span className="sr-only">Loading your operations…</span>
    </div>
  )
}

// ─── Read-only feed card ───────────────────────────────────────────────────────

/** What has not left yet, under the day it leaves, with a countdown that keeps counting. */
function UpcomingJourneys({ journeys, userId }: { journeys: OpsJourney[]; userId: string | null }) {
  const now = useNow(20_000)
  return (
    <div className="space-y-5">
      {groupUpcoming(journeys, now).map(group => (
        <section key={group.title} aria-label={group.title} className="space-y-3">
          <h3 className="text-sm font-semibold text-muted-foreground">{group.title}</h3>
          {group.journeys.map(j => <JourneyFeedCard key={j.id} journey={j} upcomingAt={now} dayNamed={group.namesDay} mine={isOwnAssignment(j, userId)} />)}
        </section>
      ))}
    </div>
  )
}

/**
 * `upcomingAt` is the time now, given where the journey is listed as still to
 * leave; `dayNamed` says the heading above already gives the day.
 */
function JourneyFeedCard({ journey, upcomingAt, dayNamed = false, mine = false }: { journey: OpsJourney; upcomingAt?: number; dayNamed?: boolean; mine?: boolean }) {
  const lead = journey.duty_officers?.find(d => d.is_lead)
  const depIso = journey.etd ?? journey.scheduled_departure
  const depTime = depIso ? new Date(depIso) : null
  const departs = upcomingAt === undefined ? null : journeyTime(depIso, upcomingAt, true)

  return (
    <Card>
      <CardContent>
        {/* Status sits beside the name it describes. justify-between pushed it to
            the far card edge, which on a wide screen left a screen's width of
            empty space between a journey and its own status — two related facts
            reading as two unrelated ones. Wraps to its own line when narrow. */}
        <div className="mb-3 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-sm font-semibold">{journey.papas?.title} {journey.papas?.full_name ?? 'Unknown Papa'}</p>
            <CallSignChip callSign={journey.status} size="sm" />
            {mine && <Badge variant="outline" className="border-primary/40 text-primary">Yours</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">{journey.origin} → {journey.destination}</p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {lead && (
            <span className="flex items-center gap-1">
              <Crown className="h-3.5 w-3.5 text-warning" aria-hidden />{lead.users?.full_name ?? 'DO'}
            </span>
          )}
          {journey.cheetahs?.call_sign && (
            <span className="flex items-center gap-1"><Car className="h-3.5 w-3.5" aria-hidden />{journey.cheetahs.call_sign}</span>
          )}
          {depTime && !Number.isNaN(depTime.getTime()) && (
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              {departs
                ? <>
                  <span className="font-semibold tabular-nums text-foreground">{dayNamed ? departs.clock : departs.when}</span>
                  {departs.countdown && <span className={cn('tabular-nums', departs.late && 'font-semibold text-warning')}>{departs.countdown}</span>}
                </>
                : todayInLagos(depTime) === todayInLagos() ? formatLagosTime(depTime) : formatLagosDateTime(depTime)}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
