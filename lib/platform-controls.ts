/**
 * Super Admin platform controls, as the browser sees them.
 *
 *  - App-wide notifications: one switch that stops every alert for everyone
 *    except the Super Admin. The database drops the inbox rows and pushes
 *    (gate_notification_delivery); `alertsMutedForMe` covers the alerts that
 *    never become an inbox row: chat banners, the Broken Arrow alarm and the
 *    assignment alarm.
 *  - Test mode: while it is on, what the Super Admin creates is a test record
 *    that only the Super Admin and the officers in the test can see.
 *
 * Everything here fails open. Before the database migration
 * (20261213120000_platform_controls_and_test_mode.sql) is applied, or when a
 * read fails, the app behaves exactly as it did without these controls.
 */

import { createClient } from '@/lib/supabase/client'

export type MyPlatformState = {
  /** False until the database migration is applied. */
  supported: boolean
  isSuperAdmin: boolean
  /** This officer's chat banners and alarms are silenced by the app-wide switch. */
  alertsMuted: boolean
  /** This officer has been added to the Super Admin's test. */
  testParticipant: boolean
  /** Super Admin only; always true for everyone else. */
  officerNotificationsEnabled: boolean
  officerNotificationsResumeAt: string | null
  /** Super Admin only. */
  testMode: boolean
}

export type TestParticipant = {
  id: string
  full_name: string | null
  role: string | null
  oscar: string | null
  photo_url: string | null
  added_at: string
}

export type PlatformControlsOverview = {
  officer_notifications_enabled: boolean
  officer_notifications_resume_at: string | null
  officer_notifications_changed_at: string | null
  test_mode: boolean
  participants: TestParticipant[]
  test_records: Record<'programmes' | 'papas' | 'cheetahs' | 'drivers' | 'venues' | 'journeys' | 'requests', number>
}

export const PLATFORM_STATE_QUERY_KEY = ['platform-state'] as const
export const PLATFORM_OVERVIEW_QUERY_KEY = ['platform-controls-overview'] as const

/** What users see for the switch; named apart from the Super Admin's own device notifications. */
export const APP_WIDE_NOTIFICATIONS_LABEL = 'App-wide notifications'

export const DEFAULT_PLATFORM_STATE: MyPlatformState = {
  supported: false,
  isSuperAdmin: false,
  alertsMuted: false,
  testParticipant: false,
  officerNotificationsEnabled: true,
  officerNotificationsResumeAt: null,
  testMode: false,
}

/** PostgREST / Postgres codes for "that function does not exist (yet)". */
export function isMissingPlatformFunction(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false
  return error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')
}

export function parsePlatformState(data: unknown): MyPlatformState {
  if (!data || typeof data !== 'object') return DEFAULT_PLATFORM_STATE
  const row = data as Record<string, unknown>
  return {
    supported: true,
    isSuperAdmin: row.is_super_admin === true,
    alertsMuted: row.alerts_muted === true,
    testParticipant: row.test_participant === true,
    officerNotificationsEnabled: row.officer_notifications_enabled !== false,
    officerNotificationsResumeAt: typeof row.officer_notifications_resume_at === 'string' ? row.officer_notifications_resume_at : null,
    testMode: row.test_mode === true,
  }
}

const MUTE_CACHE_MS = 60_000
let muteCache: { at: number; muted: boolean } | null = null
let muteRead: Promise<boolean> | null = null

export async function fetchMyPlatformState(): Promise<MyPlatformState> {
  const supabase = createClient()
  const { data, error } = await (supabase as any).rpc('my_platform_state')
  // A failed or missing read is "no controls", never "muted".
  const state = error ? DEFAULT_PLATFORM_STATE : parsePlatformState(data)
  muteCache = { at: Date.now(), muted: state.alertsMuted }
  return state
}

/**
 * True when the app-wide switch silences this officer. Asked only when an
 * alert is about to sound, and answered from a one-minute cache, so a quiet
 * app makes no requests at all.
 */
export async function alertsMutedForMe(): Promise<boolean> {
  if (muteCache && Date.now() - muteCache.at < MUTE_CACHE_MS) return muteCache.muted
  if (!muteRead) {
    muteRead = fetchMyPlatformState()
      .then(state => state.alertsMuted)
      .catch(() => false)
      .finally(() => { muteRead = null })
  }
  return muteRead
}

/** Forget the cached answer, e.g. right after the Super Admin flips the switch. */
export function resetPlatformStateCache() {
  muteCache = null
}

export const RESUME_OPTIONS = [
  { value: 'manual', label: 'Until I turn it back on', minutes: null },
  { value: '60', label: 'For 1 hour', minutes: 60 },
  { value: '180', label: 'For 3 hours', minutes: 180 },
  { value: '720', label: 'For 12 hours', minutes: 720 },
] as const

export type ResumeOption = typeof RESUME_OPTIONS[number]['value']

/** The moment notifications turn themselves back on, or null for "until I turn it back on". */
export function resumeAtFor(option: ResumeOption, now: number = Date.now()): string | null {
  const minutes = RESUME_OPTIONS.find(entry => entry.value === option)?.minutes ?? null
  return minutes === null ? null : new Date(now + minutes * 60_000).toISOString()
}
