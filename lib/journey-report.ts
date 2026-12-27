"use client"

import { createClient } from '@/lib/supabase/client'
import { offlineQueue } from '@/lib/offline-queue'
import { broadcastJourneyUpdate } from '@/lib/journey-updates'
import { CALL_SIGN_KEY_TO_DB_ENUM, type CallSignKey } from '@/lib/constants/call-signs'

/**
 * One way to send a call sign from any screen (My Operations, the Journeys
 * page, the Operations Monitor), with a receipt.
 *
 * The database function report_journey_call_sign records the status, the
 * timeline entry and, for Broken Arrow, the incident in one transaction
 * (supabase/migrations/20261206120000_journey_report_receipts.sql). The phone
 * picks the report id first, so a double tap, a lost response or an outbox
 * replay returns the first receipt rather than a second report.
 *
 * One request per call sign (plus the alert), where the screens used to make
 * three or four.
 */

export type ReportSource = 'my_operations' | 'ops_monitor' | 'journeys'

export const STATUS_CALL_SIGNS: CallSignKey[] = ['first_course', 'cocktail', 'chapman', 'dessert']
/**
 * Reports that leave the journey status alone: traffic and route reports, and
 * where the officer is standing (Vanguard, Arrived; lib/do-position.ts).
 */
const POSITION_CALL_SIGNS: CallSignKey[] = ['vanguard', 'arrived']
export const EVENT_CALL_SIGNS: CallSignKey[] = ['blue_cocktail', 'red_cocktail', 're_order', ...POSITION_CALL_SIGNS]
const REPORTABLE = new Set<string>([...STATUS_CALL_SIGNS, ...EVENT_CALL_SIGNS, 'broken_arrow'])
export const isReportableCallSign = (value: string): value is CallSignKey => REPORTABLE.has(value)

export interface JourneyReceipt {
  reportId: string
  journeyId: string
  callSign: CallSignKey
  /** The journey's status after the report. */
  status: string | null
  /** False for traffic broadcasts and for an outbox replay a newer report overtook. */
  statusChanged: boolean
  /** When the server recorded it. */
  receivedAt: string
  incidentId: string | null
  /** This report had already been received (a retry). */
  duplicate: boolean
}

export type ReportOutcome =
  | { state: 'received'; receipt: JourneyReceipt }
  | { state: 'queued'; reportId: string; journeyId: string; callSign: CallSignKey; queuedAt: string }

export interface QueuedJourneyReport {
  report_id: string
  journey_id: string
  call_sign: CallSignKey
  notes: string | null
  client_at: string
  seen_status_at: string | null
  source: ReportSource
}

/** A request this long without an answer is treated as a lost connection. */
const REPORT_TIMEOUT_MS = 15_000

/**
 * True when a request never reached Supabase or its answer never came back.
 * Browsers disagree on the wording: Chrome "Failed to fetch", Safari "Load
 * failed", Firefox "NetworkError when attempting…". postgrest-js turns a
 * thrown fetch into `{ message: 'TypeError: …' }` (or 'AbortError: …' after
 * our timeout) rather than rethrowing, so both forms have to be recognised.
 */
export function isNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  if (err instanceof TypeError) return true
  if ((err as { name?: string })?.name === 'AbortError') return true
  const message = String((err as { message?: unknown })?.message ?? err ?? '')
  return /TypeError|AbortError|aborted|Load failed|NetworkError|Failed to fetch|fetch failed|Network request failed/i.test(message)
}

/**
 * True when the server answered but was too busy or too broken to do the work:
 * a statement timeout, no free connections, a restart, a gateway error. Trying
 * the same report again later is right, unlike a refusal. PostgREST gives some
 * refusals a 500 too, so the database's own code decides whenever there is one.
 */
export function isServerBusy(err: unknown): boolean {
  const { code, status } = (err ?? {}) as { code?: unknown; status?: unknown }
  if (typeof code === 'string' && code !== '') return /^(08|53|57)...$|^55P03$|^40P01$|^PGRST00[0-3]$/.test(code)
  return typeof status === 'number' && status >= 500
}

/** The database function is not on this database yet (migration not applied). */
const isMissingFunction = (err: any) =>
  err?.code === 'PGRST202' || err?.code === '42883' || /report_journey_call_sign/.test(String(err?.message ?? '')) && /not find|does not exist/i.test(String(err?.message ?? ''))

// ── Receipt listeners: lets the mission card show "received 14:32" for a report
// the outbox delivered later, without asking the server.
type ReceiptListener = (receipt: JourneyReceipt) => void
const receiptListeners = new Set<ReceiptListener>()
export function onJourneyReceipt(listener: ReceiptListener): () => void {
  receiptListeners.add(listener)
  return () => { receiptListeners.delete(listener) }
}
function emitReceipt(receipt: JourneyReceipt) {
  receiptListeners.forEach(listener => {
    try { listener(receipt) } catch (error) { console.warn('Receipt listener failed:', error) }
  })
}

const newReportId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
    })

function toReceipt(row: any, fallback: QueuedJourneyReport): JourneyReceipt {
  return {
    reportId: row?.report_id ?? fallback.report_id,
    journeyId: row?.journey_id ?? fallback.journey_id,
    callSign: (row?.call_sign ?? fallback.call_sign) as CallSignKey,
    status: row?.status ?? null,
    statusChanged: Boolean(row?.status_changed),
    receivedAt: row?.received_at ?? new Date().toISOString(),
    incidentId: row?.incident_id ?? null,
    duplicate: Boolean(row?.duplicate),
  }
}

async function callReportFunction(report: QueuedJourneyReport, replayed: boolean): Promise<JourneyReceipt> {
  const supabase = createClient() as any
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS) : null
  try {
    let request = supabase.rpc('report_journey_call_sign', {
      p_report_id: report.report_id,
      p_journey_id: report.journey_id,
      p_call_sign: report.call_sign,
      p_notes: report.notes,
      p_replayed: replayed,
      p_client_at: report.client_at,
      p_seen_status_at: report.seen_status_at,
      p_source: report.source,
    })
    if (controller) request = request.abortSignal(controller.signal)
    const { data, error, status } = await request
    if (error) {
      // A database that does not know Vanguard and Arrived yet
      // (20261220120000_vanguard_and_arrived.sql) answers "Unknown call sign".
      if ((POSITION_CALL_SIGNS as string[]).includes(report.call_sign) && /unknown call sign|invalid input value for enum/i.test(String(error.message ?? ''))) {
        throw Object.assign(new Error('This call sign is not switched on yet. Report it to Command by radio.'), { code: error.code })
      }
      throw Object.assign(error, { status })
    }
    return toReceipt(data, report)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Before the migration is applied: the previous browser-side writes, kept so
 * nothing breaks in the meantime, but now refusing to report success when the
 * database changed nothing.
 */
async function legacyReport(report: QueuedJourneyReport): Promise<JourneyReceipt> {
  const supabase = createClient() as any
  const { data: { session } } = await supabase.auth.getSession()
  const userId = session?.user.id ?? null
  const now = new Date().toISOString()
  const movesStatus = report.call_sign === 'broken_arrow' || STATUS_CALL_SIGNS.includes(report.call_sign)
  let status: string | null = null
  if (movesStatus) {
    const { data, error } = await supabase.from('journeys')
      .update({ status: report.call_sign, status_updated_at: now, updated_at: now })
      .eq('id', report.journey_id).select('status')
    if (error) throw error
    if (!data?.length) throw Object.assign(new Error('You can no longer send call signs for this journey.'), { code: '42501' })
    status = data[0].status
  }
  const { error: eventError } = await supabase.from('journey_events').insert({
    journey_id: report.journey_id,
    event_type: CALL_SIGN_KEY_TO_DB_ENUM[report.call_sign],
    description: report.notes,
    triggered_by: userId,
    triggered_at: now,
  })
  // A traffic broadcast is nothing but its timeline entry.
  if (eventError && !movesStatus) throw eventError
  if (eventError) console.warn('Journey timeline entry not saved:', eventError)
  let incidentId: string | null = null
  if (report.call_sign === 'broken_arrow') {
    const { data, error } = await supabase.from('incidents').insert({
      journey_id: report.journey_id,
      type: 'BROKEN ARROW',
      severity: 'critical',
      description: `BROKEN ARROW declared from ${report.source.replace(/_/g, ' ')}. Major incident: Cheetah immobilized.${report.notes ? ` Note: ${report.notes}` : ''}`,
      status: 'open',
      reported_by: userId,
      created_by: userId,
    }).select('id').maybeSingle()
    if (error) console.warn('Broken Arrow incident not saved:', error)
    incidentId = data?.id ?? null
  }
  return {
    reportId: report.report_id, journeyId: report.journey_id, callSign: report.call_sign,
    status, statusChanged: movesStatus, receivedAt: now, incidentId, duplicate: false,
  }
}

async function deliver(report: QueuedJourneyReport, replayed: boolean): Promise<JourneyReceipt> {
  try {
    return await callReportFunction(report, replayed)
  } catch (error) {
    if (isMissingFunction(error)) return legacyReport(report)
    throw error
  }
}

/** Command, the other duty officers and the unit at the other end are told. */
function announce(receipt: JourneyReceipt) {
  if (receipt.callSign === 'broken_arrow') broadcastJourneyUpdate(receipt.journeyId, 'broken_arrow')
  else if (receipt.statusChanged || EVENT_CALL_SIGNS.includes(receipt.callSign)) {
    broadcastJourneyUpdate(receipt.journeyId, 'call_sign', receipt.callSign)
  }
}

/**
 * Sends a call sign. Resolves with the receipt, or — when the connection is
 * down, the answer is lost or the server is too busy, and `allowQueue` is set —
 * with the report saved in the outbox under the same id, so a later replay cannot record it twice.
 * Throws when the server refuses it.
 */
export async function sendJourneyReport(input: {
  journeyId: string
  callSign: CallSignKey
  notes?: string | null
  source: ReportSource
  /** The journey's status_updated_at as this device last saw it (server time). */
  seenStatusAt?: string | null
  allowQueue?: boolean
  /** Papa and route, kept with a saved report so the Outbox can name it. */
  about?: string
}): Promise<ReportOutcome> {
  if (!isReportableCallSign(input.callSign)) throw new Error('Unknown call sign')
  const report: QueuedJourneyReport = {
    report_id: newReportId(),
    journey_id: input.journeyId,
    call_sign: input.callSign,
    notes: input.notes?.trim() || null,
    client_at: new Date().toISOString(),
    seen_status_at: input.seenStatusAt ?? null,
    source: input.source,
  }
  try {
    const receipt = await deliver(report, false)
    announce(receipt)
    emitReceipt(receipt)
    return { state: 'received', receipt }
  } catch (error) {
    if (!input.allowQueue || !(isNetworkFailure(error) || isServerBusy(error))) throw error
    await offlineQueue.addToQueue('journey_report', { ...report, isEmergency: report.call_sign === 'broken_arrow' }, input.about)
    return { state: 'queued', reportId: report.report_id, journeyId: report.journey_id, callSign: report.call_sign, queuedAt: report.client_at }
  }
}

export interface UndoResult {
  /** The journey's status after the undo. */
  status: string | null
  restoredStatus: string | null
  undoneAt: string
  duplicate: boolean
}

/**
 * Undoes one report while it is still the latest change to its journey
 * (undo_journey_report). Throws the server's reason when it cannot, e.g.
 * "Chapman was reported after this by … at 14:33". Resolves null when the
 * function is not on this database yet. Never queued: an Undo replayed later
 * could undo the wrong thing.
 */
export async function undoJourneyReport(reportId: string): Promise<UndoResult | null> {
  const supabase = createClient() as any
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS) : null
  try {
    let request = supabase.rpc('undo_journey_report', { p_report_id: reportId })
    if (controller) request = request.abortSignal(controller.signal)
    const { data, error } = await request
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') return null
      throw error
    }
    return {
      status: data?.status ?? null,
      restoredStatus: data?.restored_status ?? null,
      undoneAt: data?.undone_at ?? new Date().toISOString(),
      duplicate: Boolean(data?.duplicate),
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ── SITREP check-ins ("All normal") ─────────────────────────────────────────
// Recorded in journey_sitreps by record_journey_sitrep
// (supabase/migrations/20261206140000_recorded_sitreps.sql). One request, no
// alert: Command sees it on the Operations Monitor.

export interface SitrepReceipt {
  reportId: string
  journeyId: string
  /** When the officer checked in. */
  reportedAt: string
  /** When the server recorded it. */
  receivedAt: string
  duplicate: boolean
}

export type SitrepOutcome =
  | { state: 'received'; receipt: SitrepReceipt }
  | { state: 'queued'; reportId: string; journeyId: string; queuedAt: string }

export interface QueuedSitrep {
  report_id: string
  journey_id: string
  note: string | null
  client_at: string
}

type SitrepListener = (receipt: SitrepReceipt) => void
const sitrepListeners = new Set<SitrepListener>()
export function onSitrepReceipt(listener: SitrepListener): () => void {
  sitrepListeners.add(listener)
  return () => { sitrepListeners.delete(listener) }
}

const isMissingRpc = (err: any) => err?.code === 'PGRST202' || err?.code === '42883'

async function callSitrepFunction(sitrep: QueuedSitrep, replayed: boolean): Promise<SitrepReceipt> {
  const supabase = createClient() as any
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS) : null
  try {
    let request = supabase.rpc('record_journey_sitrep', {
      p_report_id: sitrep.report_id,
      p_journey_id: sitrep.journey_id,
      p_note: sitrep.note,
      p_replayed: replayed,
      p_client_at: sitrep.client_at,
    })
    if (controller) request = request.abortSignal(controller.signal)
    const { data, error, status } = await request
    // The HTTP status tells a busy server from a refusal (isServerBusy).
    if (error) throw Object.assign(error, { status })
    const receipt: SitrepReceipt = {
      reportId: data?.report_id ?? sitrep.report_id,
      journeyId: data?.journey_id ?? sitrep.journey_id,
      reportedAt: data?.reported_at ?? sitrep.client_at,
      receivedAt: data?.received_at ?? new Date().toISOString(),
      duplicate: Boolean(data?.duplicate),
    }
    sitrepListeners.forEach(listener => {
      try { listener(receipt) } catch (error) { console.warn('SITREP listener failed:', error) }
    })
    return receipt
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Sends an "All normal" SITREP. Resolves with the receipt, or with the
 * check-in saved in the outbox when the connection is down or the server is too
 * busy. Throws when the server refuses it.
 */
export async function sendSitrep(input: { journeyId: string; note?: string | null; allowQueue?: boolean; about?: string }): Promise<SitrepOutcome> {
  const sitrep: QueuedSitrep = {
    report_id: newReportId(),
    journey_id: input.journeyId,
    note: input.note?.trim() || null,
    client_at: new Date().toISOString(),
  }
  try {
    return { state: 'received', receipt: await callSitrepFunction(sitrep, false) }
  } catch (error) {
    if (isMissingRpc(error)) throw new Error('SITREP check-ins are not switched on yet. Send your SITREP to Command by radio.')
    if (!input.allowQueue || !(isNetworkFailure(error) || isServerBusy(error))) throw error
    await offlineQueue.addToQueue('journey_sitrep', sitrep, input.about)
    return { state: 'queued', reportId: sitrep.report_id, journeyId: sitrep.journey_id, queuedAt: sitrep.client_at }
  }
}

/** The database answered with a rule or a permission, not with trouble of its own. */
const isRefusal = (err: unknown) => /^(P0001|P0002|22...|23...|42501)$/.test(String((err as { code?: unknown })?.code ?? ''))

/**
 * Replays a check-in from the outbox. No answer or a busy server throws, so it
 * stays queued. A refusal (the officer left the team, the journey was removed)
 * is final: resolves null, and the outbox drops it and tells the officer.
 */
export async function replaySitrep(sitrep: QueuedSitrep): Promise<SitrepReceipt | null> {
  try {
    return await callSitrepFunction(sitrep, true)
  } catch (error) {
    if (isNetworkFailure(error) || isServerBusy(error) || !isRefusal(error)) throw error
    console.warn('Queued SITREP was refused and dropped:', error)
    return null
  }
}

// ── Emergency acknowledgement ───────────────────────────────────────────────
// supabase/migrations/20261206150000_emergency_acknowledgement.sql

/** The open Broken Arrow incident of a journey. */
export interface EmergencyStatus {
  incidentId: string
  openedAt: string | null
  acknowledgedAt: string | null
  /** Name of the Command officer who acknowledged it. */
  acknowledgedBy: string | null
  /** Someone had already acknowledged it (only set by acknowledgeEmergency). */
  duplicate?: boolean
}

const toEmergencyStatus = (row: any): EmergencyStatus | null => row?.incident_id ? {
  incidentId: row.incident_id,
  openedAt: row.opened_at ?? null,
  acknowledgedAt: row.acknowledged_at ?? null,
  acknowledgedBy: row.acknowledged_by ?? null,
  duplicate: row.duplicate === undefined ? undefined : Boolean(row.duplicate),
} : null

/**
 * Whether Command has acknowledged the journey's open emergency. Resolves null
 * when there is none, undefined when this database cannot say yet.
 */
export async function fetchEmergencyStatus(journeyId: string): Promise<EmergencyStatus | null | undefined> {
  const supabase = createClient() as any
  const { data, error } = await supabase.rpc('journey_emergency_status', { p_journey_id: journeyId })
  if (error) {
    if (isMissingRpc(error)) return undefined
    throw error
  }
  return toEmergencyStatus(data)
}

/**
 * Command acknowledges the journey's open emergency. The first acknowledgement
 * stands; a later one returns it with `duplicate`. Throws the server's reason
 * when refused. Resolves undefined when the function is not on this database yet.
 */
export async function acknowledgeEmergency(journeyId: string): Promise<EmergencyStatus | null | undefined> {
  const supabase = createClient() as any
  const { data, error } = await supabase.rpc('acknowledge_journey_emergency', { p_journey_id: journeyId })
  if (error) {
    if (isMissingRpc(error)) return undefined
    throw error
  }
  return toEmergencyStatus(data)
}

/** The last report of a journey and its last traffic or emergency broadcast. */
export interface ReportHealth {
  journeyId: string
  lastReportAt: string | null
  /** "Cocktail", "All normal", … */
  lastReportLabel: string | null
  lastReportBy: string | null
  broadcastCode: string | null
  broadcastNote: string | null
  broadcastAt: string | null
}

/**
 * One bounded request for any number of journeys (journey_report_health).
 * Resolves null when the function is not on this database yet.
 */
export async function fetchReportHealth(journeyIds: string[]): Promise<ReportHealth[] | null> {
  if (journeyIds.length === 0) return []
  const supabase = createClient() as any
  const { data, error } = await supabase.rpc('journey_report_health', { p_journey_ids: journeyIds })
  if (error) {
    if (isMissingRpc(error)) return null
    throw error
  }
  return ((data ?? []) as any[]).map(row => ({
    journeyId: row.journey_id,
    lastReportAt: row.last_report_at ?? null,
    lastReportLabel: row.last_report_label ?? null,
    lastReportBy: row.last_report_by ?? null,
    broadcastCode: row.broadcast_code ?? null,
    broadcastNote: row.broadcast_note ?? null,
    broadcastAt: row.broadcast_at ?? null,
  }))
}

/** A report as the outbox keeps it (lib/offline-queue.ts), as far as the mission card needs it. */
type SavedReport = { type: string; timestamp: number; data?: any; refused?: { reason: string } }

/**
 * The last call sign for this journey still waiting on this phone, or null. A
 * Broken Arrow that has not gone out comes before any traffic report saved
 * after it: "Command does not know" stays true until the Cheetah moves again.
 */
export function lastSavedReport(entries: readonly SavedReport[], journeyId: string) {
  const saved = entries
    .filter(entry => entry.type === 'journey_report' && entry.data?.journey_id === journeyId && entry.data?.call_sign)
    .sort((a, b) => a.timestamp - b.timestamp)
  const newest = saved.filter(entry => !EVENT_CALL_SIGNS.includes(entry.data.call_sign)).at(-1)?.data.call_sign === 'broken_arrow'
    ? saved.filter(entry => entry.data.call_sign === 'broken_arrow').at(-1)
    : saved.at(-1)
  if (!newest) return null
  return {
    callSign: newest.data.call_sign as CallSignKey,
    at: (newest.data.client_at as string | undefined) ?? new Date(newest.timestamp).toISOString(),
    note: (newest.data.notes as string | null | undefined) ?? null,
    refusedReason: newest.refused?.reason ?? null,
  }
}

/** Replays a report from the outbox (lib/sync-service.ts); throws to keep it queued. */
export async function replayJourneyReport(report: QueuedJourneyReport): Promise<JourneyReceipt> {
  const receipt = await deliver(report, true)
  announce(receipt)
  emitReceipt(receipt)
  return receipt
}

/**
 * Who may send call signs: a duty officer who has accepted this journey (or
 * the legacy lead with no team row). Mirrors can_confirm_do_duty; a pending or
 * declined assignment cannot.
 */
export function canReportOnJourney(
  journey: { duty_officers?: Array<{ user_id: string; status?: string | null }> | null; assigned_duty_officer_id?: string | null },
  userId: string | null | undefined,
): boolean {
  if (!userId) return false
  const own = journey.duty_officers?.find(d => d.user_id === userId)
  if (own) return (own.status ?? 'acknowledged') === 'acknowledged'
  return journey.assigned_duty_officer_id === userId
}

/** "14:32" in the officer's time. */
export const receiptTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
