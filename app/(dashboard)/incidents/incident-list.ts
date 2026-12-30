import { span } from '@/lib/journey-time'

export type Severity = 'low' | 'medium' | 'high' | 'critical'
export type IncidentStatus = 'open' | 'in_progress' | 'resolved' | 'closed'
export type StatusFilter = 'open' | 'resolved' | 'all'

/** Resolved incidents are read this many at a time; open ones all at once. */
export const RESOLVED_PAGE = 30

export const BROKEN_ARROW = 'BROKEN ARROW'

/**
 * What an officer can report here. Broken Arrow is not one of them: this form
 * alerts nobody, and a second Broken Arrow filed on a journey would be read as
 * its emergency and undo Command's acknowledgement. The Broken Arrow button on
 * the officer's journey opens the incident and sounds the alarm.
 */
export const REPORT_TYPES = [
  'TRAFFIC DELAY',
  'VEHICLE ISSUE',
  'MEDICAL EMERGENCY',
  'SECURITY BREACH',
  'WEATHER DELAY',
  'ROUTE CHANGE',
  'COMMUNICATION FAILURE',
  'OTHER',
] as const

/** An incident keeps the type it has, even one that can no longer be chosen. */
export const typeChoices = (current: string): string[] =>
  !current || (REPORT_TYPES as readonly string[]).includes(current) ? [...REPORT_TYPES] : [current, ...REPORT_TYPES]

/** "VEHICLE ISSUE" is stored; "Vehicle issue" is read. */
export function typeLabel(type: string | null | undefined): string {
  if (!type) return 'Incident'
  if (type === BROKEN_ARROW) return 'Broken Arrow'
  return type.charAt(0).toUpperCase() + type.slice(1).toLowerCase()
}

/** Where the severity starts for a type, until the officer chooses one. */
export const severityFor = (type: string): Severity =>
  type === 'MEDICAL EMERGENCY' || type === 'SECURITY BREACH' ? 'critical' : 'medium'

export const isClosedStatus = (status: string | null | undefined) => status === 'resolved' || status === 'closed'

const DAY = 24 * 60 * 60_000

/** "Open for 25 min", "Open for 3 days". Nothing once it is resolved. */
export function openFor(incident: { status: string; created_at: string }, now: number): string | null {
  const waited = now - Date.parse(incident.created_at)
  if (isClosedStatus(incident.status) || Number.isNaN(waited)) return null
  if (waited < 60_000) return 'Just reported'
  const days = Math.floor(waited / DAY)
  return `Open for ${days === 0 ? span(waited) : days === 1 ? '1 day' : `${days} days`}`
}

/**
 * An open Broken Arrow that Command has not acknowledged. Undefined means the
 * database does not record it yet, which is not the same as "nobody has".
 */
export const awaitsCommand = (incident: { type: string; status: string; acknowledged_at?: string | null }) =>
  incident.type === BROKEN_ARROW && !isClosedStatus(incident.status) && incident.acknowledged_at === null

/** Open is the default: it is what someone opening the page came for. */
export const readStatusFilter = (value: string | null): StatusFilter =>
  value === 'resolved' || value === 'all' ? value : 'open'

const RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 }

/** Open incidents: the worst first, and the newest first among equals. */
export function byUrgency<T extends { severity: string; created_at: string }>(incidents: readonly T[]): T[] {
  return [...incidents].sort((a, b) =>
    (RANK[a.severity] ?? 2) - (RANK[b.severity] ?? 2) || Date.parse(b.created_at) - Date.parse(a.created_at))
}
