import { officerRoleLabel } from '@/lib/officer-directory'
import { formatLagosDateTime } from '@/lib/lagos-date'

/** What the audit list asks for and how it words a row. Kept apart from the page so it can be tested. */

export const AUDIT_PAGE_SIZE = 50

const NAME_KEYS = ['full_name', 'name', 'title', 'call_sign', 'origin', 'destination'] as const

/**
 * No `changes`: the full before and after of every record is a large download
 * that nobody has opened yet. Only the few values that name the record come
 * with the list; the rest is read when a row is opened.
 */
export const AUDIT_LIST_COLUMNS = [
  'id, action, target_type, target_id, description, created_at, user_id, user_full_name, user_email, user_oscar, user_role',
  ...NAME_KEYS.flatMap(key => [`after_${key}:changes->after->>${key}`, `before_${key}:changes->before->>${key}`]),
].join(', ')

export type AuditRow = {
  id: string
  action: string
  target_type: string
  target_id: string | null
  description: string | null
  created_at: string
  user_id: string | null
  user_full_name: string | null
  user_email: string | null
  user_oscar: string | null
  user_role: string | null
} & Record<string, string | null | undefined>

/** The database triggers write "insert"; the app's own entries write "create". */
const ACTIONS: Record<string, { label: string; verb: string; values: string[] }> = {
  create: { label: 'Added', verb: 'added', values: ['insert', 'create'] },
  update: { label: 'Changed', verb: 'changed', values: ['update'] },
  delete: { label: 'Deleted', verb: 'deleted', values: ['delete'] },
  password_reset_approved: { label: 'Password reset approved', verb: 'approved the password reset of', values: ['password_reset_approved'] },
  password_reset_rejected: { label: 'Password reset rejected', verb: 'rejected the password reset of', values: ['password_reset_rejected'] },
  password_reset_completed: { label: 'Password reset completed', verb: 'completed the password reset of', values: ['password_reset_completed'] },
  papa_briefing: { label: 'Papa briefing changed', verb: 'changed the briefing of', values: ['PAPA_BRIEFING_UPDATE'] },
  resolve_incident: { label: 'Incident resolved', verb: 'resolved', values: ['resolve_incident'] },
  delete_incident: { label: 'Incident deleted', verb: 'deleted', values: ['delete_incident'] },
  destroy_chats: { label: 'Chats deleted', verb: 'permanently deleted', values: ['destroy_chats'] },
}
export const ACTION_FILTERS = Object.entries(ACTIONS).map(([value, { label }]) => ({ value, label }))

export type ActionKind = 'create' | 'update' | 'delete' | 'other'
export function actionKind(action: string): ActionKind {
  const value = action.toLowerCase()
  return (['create', 'update', 'delete'] as const).find(kind => ACTIONS[kind].values.includes(value)) ?? 'other'
}
const actionEntry = (action: string) => Object.values(ACTIONS).find(entry => entry.values.some(value => value.toLowerCase() === action.toLowerCase()))
const words = (value: string) => value.replace(/_/g, ' ')
const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
export const actionLabel = (action: string) => actionEntry(action)?.label ?? sentence(words(action.toLowerCase()))

const TARGETS: Record<string, string> = {
  users: 'Officer',
  papas: 'Papa',
  papa_private_details: 'Papa private details',
  programs: 'Programme',
  journeys: 'Journey',
  cheetahs: 'Cheetah',
  theatres: 'Theatre',
  nests: 'Nest',
  eagle_squares: 'Eagle Square',
  incidents: 'Incident',
  title_assignments: 'Title assignment',
  alpha_arrival_timeline_items: 'Arrival timeline',
  chat_messages: 'Chat',
  platform_controls: 'Platform controls',
}
/** The app's own entries say "papa" and "incident"; the triggers use the table's name. */
const TARGET_ALIASES: Record<string, string> = { papa: 'papas', incident: 'incidents' }
const targetValues = (target: string) => [target, ...Object.keys(TARGET_ALIASES).filter(alias => TARGET_ALIASES[alias] === target)]
export const targetLabel = (type: string) => TARGETS[TARGET_ALIASES[type] ?? type] ?? sentence(words(type))
export const TARGET_FILTERS = Object.entries(TARGETS).map(([value, label]) => ({ value, label }))

/** The trigger's "Update on users" says less than the row already does. */
export const isTriggerText = (text: string | null) => !text || /^(insert|create|update|delete)\w* on \w+$/i.test(text.trim())

/** The record's own name, newest first, so a rename shows the new one. */
export function recordName(row: AuditRow): string | null {
  for (const side of ['after', 'before']) {
    for (const key of ['full_name', 'name', 'title', 'call_sign']) {
      const value = row[`${side}_${key}`]?.trim()
      if (value) return value
    }
    const from = row[`${side}_origin`]?.trim(), to = row[`${side}_destination`]?.trim()
    if (from && to) return `${from} to ${to}`
  }
  return null
}

/** "Ada Obi changed Officer John Doe" */
export function describeRow(row: AuditRow): string {
  const name = recordName(row)
  const who = row.user_full_name || row.user_email || 'The system'
  // A sentence written by the app often leaves out who did it, and a log must not.
  if (!name && !isTriggerText(row.description)) {
    const text = row.description!.trim()
    return text.toLowerCase().includes(who.toLowerCase()) ? text : `${who}: ${text}`
  }
  const verb = actionEntry(row.action)?.verb ?? `recorded "${words(row.action.toLowerCase())}" on`
  return `${who} ${verb} ${targetLabel(row.target_type)}${name ? ` ${name}` : ''}`
}

const FIELD_LABELS: Record<string, string> = {
  full_name: 'Name', oscar: 'Oscar', is_active: 'Active', activation_status: 'Account status', has_admin_access: 'Admin access',
  current_title_id: 'Title', photo_url: 'Photo', program_id: 'Programme', papa_id: 'Papa', assigned_cheetah_id: 'Cheetah',
  assigned_duty_officer_id: 'Duty Officer', etd: 'ETD', eta: 'ETA', is_team_head: 'Team head',
}
const fieldLabel = (key: string) => FIELD_LABELS[key] ?? sentence(words(key.replace(/_id$/, '')))
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (value: string) => UUID.test(value)
const NOISE = new Set(['id', 'created_at', 'updated_at', 'created_by', 'updated_by', 'last_seen', 'is_online'])
/** Never shown, whatever the table recorded. */
const SECRET = /token|secret|password/i

function fieldValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'object') return 'more details'
  const text = String(value)
  if (key === 'role') return officerRoleLabel(text)
  if (isUuid(text) || /_url$/.test(key)) return 'set'
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:/.test(text)) return formatLagosDateTime(text)
  return text.length > 120 ? `${text.slice(0, 120)}…` : text
}

/** Each changed field in words: "Role: Viewer to Delta Oscar". */
export function changedFields(changes: unknown): string[] {
  if (!isRecord(changes)) return []
  const before = isRecord(changes.before) ? changes.before : null
  const after = isRecord(changes.after) ? changes.after : null
  // The app's own entries hold plain fields, some of them under "values".
  const source = after ?? before ?? (isRecord(changes.values) ? changes.values : changes)
  if (!source) return []
  const lines: string[] = []
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(source)])) {
    if (NOISE.has(key) || SECRET.test(key)) continue
    if (before && after) {
      // Compared by content: two copies of the same list or object are equal.
      if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue
      const from = fieldValue(key, before[key]), to = fieldValue(key, after[key])
      lines.push(from === to ? `${fieldLabel(key)}: changed` : `${fieldLabel(key)}: ${from} to ${to}`)
    } else {
      const value = fieldValue(key, source[key])
      if (value !== 'empty' && value !== 'set' && value !== 'more details') lines.push(`${fieldLabel(key)}: ${value}`)
    }
  }
  return lines
}

export const technicalJson = (changes: unknown) =>
  JSON.stringify(changes, (key, value) => (SECRET.test(key) ? '(hidden)' : value), 2)

export type AuditFilters = { person: string; action: string; target: string; from: string; to: string }
export const NO_AUDIT_FILTERS: AuditFilters = { person: '', action: 'all', target: 'all', from: '', to: '' }
export type AuditCursor = { created_at: string; id: string }

/** Safe inside a PostgREST or() filter: its own punctuation and wildcards removed. */
export const personNeedle = (value: string) => value.trim().replace(/[,()"\\%*:]/g, ' ').replace(/\s+/g, ' ').trim()

/* The Supabase query builder's type grows with every call; only these are used. */
type Query = any

/** One page, filtered by the database, continuing after `cursor`. */
export function auditPageQuery(db: { from: (table: string) => Query }, filters: AuditFilters, userIds: string[] | null, cursor: AuditCursor | null): Query {
  let query = db.from('audit_logs_readable').select(AUDIT_LIST_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(AUDIT_PAGE_SIZE)
  if (filters.action !== 'all') query = query.in('action', ACTIONS[filters.action]?.values ?? [filters.action])
  if (filters.target !== 'all') query = query.in('target_type', targetValues(filters.target))
  if (userIds) query = query.in('user_id', userIds)
  // Days in Lagos, which is always one hour ahead of UTC.
  if (filters.from) query = query.gte('created_at', `${filters.from}T00:00:00+01:00`)
  if (filters.to) query = query.lte('created_at', `${filters.to}T23:59:59.999999+01:00`)
  // By time and id, not by position: new events arriving meanwhile would
  // shift every row, and a bulk change gives many rows the same time.
  if (cursor) {
    query = query.lte('created_at', cursor.created_at)
      .or(`created_at.lt."${cursor.created_at}",id.lt.${cursor.id}`)
  }
  return query
}

/** Officers whose name or email matches; null when no person was asked for. */
export async function matchingUserIds(db: { from: (table: string) => Query }, person: string): Promise<string[] | null> {
  const needle = personNeedle(person)
  if (!needle) return null
  if (isUuid(needle)) return [needle]
  const { data, error } = await db.from('users').select('id')
    .or(`full_name.ilike."%${needle}%",email.ilike."%${needle}%"`).limit(100)
  if (error) throw error
  return ((data ?? []) as { id: string }[]).map(row => row.id)
}
