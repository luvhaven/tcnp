/**
 * Single source of truth for profile completeness.
 * Weighted so the headshot and core identity fields matter most.
 */

export type ProfileFields = {
  role?: string | null
  full_name?: string | null
  photo_url?: string | null
  phone?: string | null
  oscar?: string | null
  team?: string | null
  date_of_birth?: string | null
  gender?: string | null
  local_government_area?: string | null
  state?: string | null
  nearest_bus_stop_landmark?: string | null
  city?: string | null
  bio?: string | null
}

export type ProfileFieldSpec = {
  key: keyof ProfileFields
  label: string
  weight: number
  /** Required fields must all be present for the profile to count as "complete" */
  required: boolean
  group: 'identity' | 'personal'
  /** Set by an administrator, a Head of Unit or Welfare. The officer cannot fill it in. */
  assigned?: boolean
}

export const PROFILE_FIELD_SPECS: ProfileFieldSpec[] = [
  { key: 'photo_url', label: 'Professional headshot', weight: 3, required: true, group: 'identity' },
  { key: 'full_name', label: 'Full name', weight: 2, required: true, group: 'identity' },
  { key: 'phone', label: 'Phone number', weight: 2, required: true, group: 'identity' },
  { key: 'oscar', label: 'Oscar unit', weight: 2, required: true, group: 'identity', assigned: true },
  { key: 'team', label: 'Protocol team', weight: 2, required: true, group: 'identity', assigned: true },
  { key: 'date_of_birth', label: 'Birthday', weight: 1, required: false, group: 'personal' },
  { key: 'gender', label: 'Gender', weight: 1, required: false, group: 'personal' },
  { key: 'city', label: 'City', weight: 1, required: false, group: 'personal' },
  { key: 'local_government_area', label: 'Local government area', weight: 1, required: false, group: 'personal' },
  { key: 'state', label: 'State', weight: 1, required: false, group: 'personal' },
  { key: 'nearest_bus_stop_landmark', label: 'Nearest bus stop / landmark', weight: 1, required: false, group: 'personal' },
  { key: 'bio', label: 'Short bio', weight: 1, required: false, group: 'personal' },
]

function hasValue(v: unknown): boolean {
  return typeof v === 'string' ? v.trim().length > 0 : v != null
}

export type CompletionResult = {
  /** 0–100 weighted percentage */
  percent: number
  /** all required fields present */
  isComplete: boolean
  filledCount: number
  totalCount: number
  missing: ProfileFieldSpec[]
  missingRequired: ProfileFieldSpec[]
  /**
   * The same two lists for the officer's own eyes: what they can still fill in
   * (`toFill`, required ones first), and what someone else has yet to assign.
   * Asking an officer to add a unit they cannot set sends them in circles.
   */
  toFill: ProfileFieldSpec[]
  waitingFor: ProfileFieldSpec[]
  /** Nothing required is left for the officer to do. */
  officerDone: boolean
}

export function computeProfileCompletion(profile: ProfileFields | null | undefined): CompletionResult {
  const specs = PROFILE_FIELD_SPECS.filter(spec => spec.key !== 'team' || requiresProtocolTeam(profile?.role))
  const totalWeight = specs.reduce((s, f) => s + f.weight, 0)

  let filledWeight = 0
  let filledCount = 0
  const missing: ProfileFieldSpec[] = []

  for (const spec of specs) {
    if (hasValue(profile?.[spec.key])) {
      filledWeight += spec.weight
      filledCount += 1
    } else {
      missing.push(spec)
    }
  }

  const missingRequired = missing.filter(f => f.required)
  const own = missing.filter(f => !f.assigned)
  const toFill = [...own.filter(f => f.required), ...own.filter(f => !f.required)]

  return {
    percent: Math.round((filledWeight / totalWeight) * 100),
    isComplete: missingRequired.length === 0,
    filledCount,
    totalCount: specs.length,
    missing,
    missingRequired,
    toFill,
    waitingFor: missing.filter(f => f.assigned),
    officerDone: !toFill.some(f => f.required),
  }
}

export function requiresProtocolTeam(role?: string | null): boolean {
  return role !== 'captain' && role !== 'vice_captain'
}

/** Days in a birthday month. Birthdays are stored against the year 2000, a
 *  leap year, so 29 February stays available. Defaults to 31 with no month. */
export function daysInBirthMonth(month: string): number {
  const m = Number(month)
  if (!m) return 31
  return new Date(2000, m, 0).getDate()
}

/** The month and day of a stored birthday, as two digits, or blanks. */
export function birthdayParts(value: string | null | undefined): { month: string; day: string } {
  const parts = value?.trim().split('-') ?? []
  if (parts.length < 2 || parts.length > 3) return { month: '', day: '' }
  const [month, day] = parts.slice(-2)
  return { month: month.padStart(2, '0'), day: day.padStart(2, '0') }
}

/**
 * The birthday to store, or null until both the month and the day are chosen:
 * filling in the missing half saved 1 March for anyone who picked only March.
 * A day the month does not have (31 February) moves to its last day.
 */
export function birthdayFrom(month: string, day: string): string | null {
  if (!month || !day) return null
  return `2000-${month}-${String(Math.min(Number(day), daysInBirthMonth(month))).padStart(2, '0')}`
}

/** The details an officer edits on their own profile page. */
export const OWN_PROFILE_FIELDS = [
  'full_name', 'phone', 'date_of_birth', 'gender', 'city',
  'local_government_area', 'state', 'nearest_bus_stop_landmark', 'bio',
] as const
export type OwnProfileField = typeof OWN_PROFILE_FIELDS[number]
export type ProfileEdits = Partial<Record<OwnProfileField, string | null>>

/**
 * Only what the officer changed, ready to save. The page can be open on an old
 * copy of the record; sending every field put a corrected phone number back.
 */
export function changedProfileFields(edits: ProfileEdits, saved: ProfileFields): ProfileEdits {
  const changed: ProfileEdits = {}
  for (const key of OWN_PROFILE_FIELDS) {
    if (!(key in edits)) continue
    const value = edits[key]?.trim() || null
    if (value !== (saved[key]?.trim() || null)) changed[key] = value
  }
  return changed
}
