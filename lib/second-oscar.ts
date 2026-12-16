/**
 * An officer can belong to up to two different Oscars.
 *
 * The first is the one on their account (users.oscar and their role); the
 * database turns it into unit_memberships rows marked managed_by_legacy. The
 * second is one more unit_memberships row, added by an administrator and not
 * marked that way, so the account's own sync never removes it.
 *
 * Because every unit page, Oscar chat room, meeting audience and database rule
 * already reads unit_memberships, a second Oscar needs no new table or column:
 * the row is the whole of it. This file is the one place that decides which
 * rows are the first Oscar, which is the second, and what a change may do.
 */

export const OSCAR_LABEL_BY_SLUG: Readonly<Record<string, string>> = {
  alpha: 'Alpha Oscar',
  command: 'Command',
  compliance: 'Compliance Oscar',
  echo: 'Echo Oscar',
  november_den: 'November (Den)',
  november_nest: 'November (Nest)',
  serial: 'Serial Oscar',
  tango: 'Tango Oscar',
  training: 'Training Oscar',
  victor: 'Victor Oscar',
  welfare: 'Welfare Oscar',
}

/** Units that can be given as a second Oscar. Command is authority, not a second unit. */
export const SECOND_OSCAR_SLUGS = [
  'alpha', 'compliance', 'november_den', 'november_nest', 'serial', 'tango', 'training', 'victor', 'welfare',
] as const

export const MAX_OSCARS = 2

export const oscarLabel = (slug: string): string => OSCAR_LABEL_BY_SLUG[slug] ?? slug

/** The unit an Oscar label names, or null when it names none (for example "Executive"). */
export function unitSlugForOscarLabel(label: string | null | undefined): string | null {
  const wanted = (label ?? '').trim().toLowerCase()
  if (!wanted) return null
  for (const [slug, name] of Object.entries(OSCAR_LABEL_BY_SLUG)) if (name.toLowerCase() === wanted) return slug
  return null
}

export type OscarMembershipRow = {
  id: string
  slug: string
  access_level: string
  status: string
  managed_by_legacy: boolean
}

export type OfficerOscars = {
  /** Units that come from the account itself (its Oscar and role). */
  first: string[]
  /** Active rows an administrator or unit head added on top. */
  second: OscarMembershipRow[]
}

export function officerOscars(accountOscar: string | null | undefined, rows: readonly OscarMembershipRow[]): OfficerOscars {
  const own = unitSlugForOscarLabel(accountOscar)
  const first = new Set<string>(own ? [own] : [])
  for (const row of rows) if (row.managed_by_legacy) first.add(row.slug)
  return {
    first: Array.from(first),
    second: rows.filter(row => row.status === 'active' && !first.has(row.slug)),
  }
}

export type SecondOscarPlan =
  | { ok: true; changed: boolean; remove: string[]; reactivate: string | null; add: string | null }
  | { ok: false; status: 400 | 409; error: string }

const list = (slugs: readonly string[]) => slugs.map(oscarLabel).join(' and ')

/**
 * What it takes to make `want` the officer's second Oscar (null removes it).
 * Nothing is written here; the route applies the plan.
 */
export function planSecondOscar(input: {
  accountOscar: string | null | undefined
  rows: readonly OscarMembershipRow[]
  want: string | null
}): SecondOscarPlan {
  const { rows, want } = input
  const { first, second } = officerOscars(input.accountOscar, rows)

  if (want !== null && !(SECOND_OSCAR_SLUGS as readonly string[]).includes(want)) {
    return { ok: false, status: 400, error: 'Choose a second Oscar from the list.' }
  }
  if (want !== null && first.includes(want)) {
    return { ok: false, status: 400, error: `${oscarLabel(want)} is already this officer's Oscar. Choose a different one.` }
  }

  const replaced = second.filter(row => row.slug !== want)
  // A sub-lead or head was appointed on that Oscar's own page; undo it there
  // first, so a role is never dropped by a change made somewhere else.
  const appointed = replaced.find(row => row.access_level !== 'member')
  if (appointed) {
    const level = appointed.access_level === 'head' ? 'head' : 'sub-lead'
    return { ok: false, status: 409, error: `This officer is a ${level} in ${oscarLabel(appointed.slug)}. Change that on the ${oscarLabel(appointed.slug)} page first.` }
  }
  if (want !== null && first.length + 1 > MAX_OSCARS) {
    return { ok: false, status: 409, error: `This officer already belongs to ${list(first)} through their account. An officer can belong to at most ${MAX_OSCARS} Oscars.` }
  }

  const remove = replaced.map(row => row.id)
  if (want === null) return { ok: true, changed: remove.length > 0, remove, reactivate: null, add: null }
  if (second.some(row => row.slug === want)) return { ok: true, changed: remove.length > 0, remove, reactivate: null, add: null }
  // A row left switched off from before is switched on again, not duplicated.
  const dormant = rows.find(row => row.slug === want && row.status !== 'active')
  return { ok: true, changed: true, remove, reactivate: dormant?.id ?? null, add: dormant ? null : want }
}
