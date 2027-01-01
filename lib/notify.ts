/**
 * User-facing error notifications.
 *
 * Raw Supabase / PostgREST / fetch errors are written for developers
 * ("new row violates row-level security policy for table …", "TypeError:
 * Failed to fetch"). `notifyError` turns the ones we recognise into plain
 * language, falls back to a caller-supplied sentence for everything else, and
 * reports the unexpected ones to Sentry so the raw text reaches us instead of
 * the user.
 *
 * Our own database functions refuse with a sentence written for officers ("This
 * journey is already closed"). Those are shown as written: see databaseRefusal.
 */

import { toast } from 'sonner'
import { reportError } from '@/lib/monitoring/report-error'

export type ErrorKind =
  | 'duplicate'
  | 'in-use'
  | 'permission'
  | 'not-found'
  | 'offline'
  | 'session-expired'
  | 'unknown'

export const FRIENDLY_MESSAGES: Record<Exclude<ErrorKind, 'unknown'>, string> = {
  duplicate: 'That already exists. Please use a different value.',
  'in-use': "This is still in use elsewhere, so it can't be changed or removed.",
  permission: "You don't have permission to do that.",
  'not-found': "We couldn't find that record. It may have been removed.",
  offline: 'TCNP could not be reached just now. Check your connection and try again.',
  'session-expired': 'Your session expired, please sign in again.',
}

/**
 * An error whose message was written for the user (form validation, a
 * friendly message from our own API route). notifyError shows it verbatim and
 * does not report it.
 */
export class UserFacingError extends Error {
  readonly userFacing = true
  constructor(message: string) {
    super(message)
    this.name = 'UserFacingError'
  }
}

/**
 * True for errors whose own message is safe and useful to show: our
 * UserFacingError, and Supabase Auth's 4xx validation errors ("Password should
 * be at least 6 characters", "New password should be different…"), which are
 * written for end users.
 */
export function isUserFacingError(err: unknown): err is Error {
  if (!err || typeof err !== 'object') return false
  if ((err as { userFacing?: unknown }).userFacing === true) return true
  const { name, status } = err as { name?: unknown; status?: unknown }
  return (name === 'AuthApiError' || name === 'AuthWeakPasswordError') &&
    typeof status === 'number' && status >= 400 && status < 500 && status !== 401
}

/** The codes our database functions raise a refusal with. */
const REFUSAL_CODES = new Set(['P0001', 'P0002', '22004', '22023', '23505', '23514', '40001', '42501', '55000'])

/**
 * Refusals that were written for us, not for officers. A string is what to say
 * instead; null means say nothing specific (the caller's sentence, or "no
 * permission" for 42501). Add a line here when a new RAISE is not fit to show;
 * tests/foundation-refusals.test.cjs reads every migration and fails otherwise.
 */
const REWORDED_REFUSALS: [RegExp, string | null][] = [
  [/^Unauthorized|^Not authorized/, FRIENDLY_MESSAGES.permission],
  [/^Authentication required/, FRIENDLY_MESSAGES['session-expired']],
  [/^Feedback (?:Papa|Cheetah) /, 'That Papa or Cheetah is not on this journey. Refresh and choose again.'],
  [/^You already see every test record/, 'You already see every test record.'],
  [/^(?:Account unavailable|Account is not active)/, 'This account is not active.'],
  [/^Item ownership|^Issue ownership|^A programme grant cannot be changed/, 'That part of the record cannot be changed after it is created.'],
  [/^The permanent platform owner/, "The platform owner's account cannot be changed or deleted."],
  // Set-up faults and broken requests: ours to fix, so they are reported.
  [/^(?:Apply \d|Push keys|Permanent platform owner \S+@|Title .* not found|Training unit is not|Training session has no|Which report|Unknown |Only the server )/, null],
  [/^A (?:SITREP|report) needs its id|^That report id belongs|^Say who, and whether|^Presentation path must/, null],
  [/^Invalid |immutable|metadata|moderation fields|Privileged account fields|Completion attribution/, null],
]

/**
 * The refusal in `err` as an error made for the officer, or null when the
 * database said something technical (a broken constraint, a missing table).
 *
 * Postgres starts its own messages with a small letter and our functions start
 * theirs with a capital, so a constraint message is never mistaken for one.
 *
 *   if (error) throw databaseRefusal(error) ?? error
 */
export function databaseRefusal(err: unknown): UserFacingError | null {
  const message = field(err, 'message').trim()
  if (!REFUSAL_CODES.has(field(err, 'code')) || !/^[A-Z\d]/.test(message) || message.includes('@')) return null
  const reworded = REWORDED_REFUSALS.find(([pattern]) => pattern.test(message))
  if (reworded) return reworded[1] === null ? null : new UserFacingError(reworded[1])
  const sentence = message.replace(/\bprogram(s?)\b/g, 'programme$1')
  return new UserFacingError(/[.!?]$/.test(sentence) ? sentence : `${sentence}.`)
}

/** The sentence `err` already carries for the officer, if it has one. */
function ownSentence(err: unknown): string | null {
  if (isUserFacingError(err) && err.message) return err.message
  return databaseRefusal(err)?.message ?? null
}

const NETWORK_PATTERNS = [/failed to fetch/i, /load failed/i, /networkerror/i, /network request failed/i, /connection appears to be offline/i, /network connection was lost/i, /respondwith received an error/i, /\bno-response\b/i]
const JWT_PATTERNS = [/jwt expired/i, /invalid jwt/i, /refresh token/i, /session.*expired/i]

function field(err: unknown, key: string): string {
  if (!err || typeof err !== 'object') return ''
  const value = (err as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

/**
 * Classifies an error by the error alone. The phone's own "offline" flag is not
 * asked: an iPhone can leave it on by mistake, and a refusal or a fault was
 * then explained as "you are offline".
 */
export function classifyError(err: unknown): ErrorKind {
  const code = field(err, 'code')
  const message = typeof err === 'string' ? err : field(err, 'message')
  const name = field(err, 'name')
  const status = field(err, 'status')

  if (code === '23505') return 'duplicate'
  if (code === '23503') return 'in-use'
  if (code === '42501' || /row-level security/i.test(message)) return 'permission'
  if (code === 'PGRST116') return 'not-found'
  if (code === 'PGRST301' || code === 'PGRST303' || JWT_PATTERNS.some(re => re.test(message))) {
    return 'session-expired'
  }
  // fetch() rejects with a TypeError whose message varies by browser ("Failed
  // to fetch" in Chromium, "Load failed" in Safari, "NetworkError…" in
  // Firefox). A TypeError with any other message is a code bug, not the
  // network, so it is deliberately left as 'unknown' and reported.
  if (NETWORK_PATTERNS.some(re => re.test(message)) || name === 'NetworkError') {
    return 'offline'
  }
  if (status === '401' && /jwt|token|session/i.test(message)) return 'session-expired'
  return 'unknown'
}

/** The sentence the user should see for `err`. Never the raw error text. */
export function friendlyErrorMessage(err: unknown, fallback: string): string {
  const own = ownSentence(err)
  if (own) return own
  const kind = classifyError(err)
  return kind === 'unknown' ? fallback : FRIENDLY_MESSAGES[kind]
}

/** Stable toast id so the same failure repeated (e.g. a retry loop) replaces rather than stacks. */
export function toastIdFor(message: string): string {
  return `notify-error:${message}`
}

export interface NotifyErrorOptions {
  /** Extra Sentry tags, e.g. `{ area: 'officers' }`. */
  tags?: Record<string, string>
  /** Set false to skip Sentry for an error the caller already reported. */
  report?: boolean
  /** Optional secondary line shown under the message. */
  description?: string
}

/**
 * Shows a friendly error toast for `err` and reports unexpected errors.
 * Returns the message shown, which is handy for inline error text too.
 */
export function notifyError(err: unknown, fallback: string, opts: NotifyErrorOptions = {}): string {
  const own = ownSentence(err)
  const kind = own ? 'unknown' : classifyError(err)
  const message = own ? own : kind === 'unknown' ? fallback : FRIENDLY_MESSAGES[kind]

  if (process.env.NODE_ENV !== 'production') {
    console.error(`[notifyError] ${fallback}`, err)
  }

  // Refusals, duplicates, missing permissions, offline and expired sessions are expected
  // outcomes of normal use; only the unexplained ones are worth an event.
  if (kind === 'unknown' && !own && opts.report !== false) {
    try {
      const error = err instanceof Error ? err : new Error(field(err, 'message') || fallback)
      reportError(error, {
        level: 'error',
        tags: { source: 'notifyError', ...(field(err, 'code') ? { 'supabase.code': field(err, 'code') } : {}), ...opts.tags },
        extra: { fallback },
      })
    } catch {
      // Monitoring must never break the UI.
    }
  }

  toast.error(message, { id: toastIdFor(message), description: opts.description })
  return message
}
