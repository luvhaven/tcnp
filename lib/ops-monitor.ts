"use client"

import { createClient } from '@/lib/supabase/client'

/**
 * The Operations Monitor's picture in one bounded request
 * (ops_monitor_snapshot, supabase/migrations/20261206160000_ops_monitor_snapshot.sql).
 * It replaces three requests per refresh: the journeys, their duty teams and
 * their report health.
 */

export interface SnapshotJourney {
  id: string
  program_id: string
  papa_id: string
  assigned_cheetah_id: string
  assigned_duty_officer_id: string
  status: string
  current_call_sign: string
  eta: string | null
  etd: string | null
  status_updated_at: string
  do_return_destination: string | null
  /** Present once the database has the travel columns (20261213140000). */
  do_travel_city?: string | null
  do_travel_started_at?: string | null
  do_travel_arrived_at?: string | null
  created_at: string
  papas: { full_name: string; title: string; flight_number?: string; flight_departure_time?: string; flight_arrival_time?: string } | null
  cheetahs: { call_sign: string | null; registration_number: string | null } | null
  assigned_do: { full_name: string; oscar: string } | null
  duty_officers: Array<{ user_id: string; is_lead: boolean; status?: string | null; users: { full_name: string; oscar: string | null } | null }>
  last_report: { at: string; label: string | null; by: string | null } | null
  broadcast: { code: string; note: string | null; at: string } | null
  emergency: { incident_id: string; opened_at: string | null; acknowledged_at: string | null; acknowledged_by: string | null } | null
}

export interface OpsSnapshot {
  /** Server time of the snapshot. */
  at: string
  /** There are more active journeys than the snapshot returns. */
  truncated: boolean
  journeys: SnapshotJourney[]
}

/** A request this long without an answer counts as failed; the last good picture stays. */
const SNAPSHOT_TIMEOUT_MS = 20_000

/**
 * Resolves null when the function is not on this database yet, so the caller
 * can use its previous reads. Throws on any other failure.
 */
export async function fetchOpsSnapshot(): Promise<OpsSnapshot | null> {
  const supabase = createClient() as any
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), SNAPSHOT_TIMEOUT_MS) : null
  try {
    let request = supabase.rpc('ops_monitor_snapshot', {})
    if (controller) request = request.abortSignal(controller.signal)
    const { data, error } = await request
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') return null
      throw error
    }
    if (!data || !Array.isArray(data.journeys)) throw new Error('The monitor snapshot came back empty')
    return {
      at: data.at ?? new Date().toISOString(),
      truncated: Boolean(data.truncated),
      journeys: data.journeys as SnapshotJourney[],
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** "confirmed 14:32:05", and how stale that is. */
export function snapshotAge(confirmedAt: number | null, now: number): { label: string; stale: boolean } {
  if (confirmedAt === null) return { label: 'not confirmed yet', stale: true }
  const seconds = Math.max(0, Math.round((now - confirmedAt) / 1000))
  // The monitor refreshes each minute; two missed refreshes is stale.
  const stale = seconds > 150
  if (seconds < 90) return { label: 'under a minute ago', stale }
  const minutes = Math.round(seconds / 60)
  return { label: minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m ago`, stale }
}
