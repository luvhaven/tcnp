import { fetchActiveUnitMemberships, type UnitAccessLevel, type UnitMembership } from '@/lib/unit-access'
import { oscarChatTeam } from '@/lib/chat-access'

/**
 * Server helpers for Oscar chat rooms (one room per active unit, except Echo).
 * Room access itself is SQL can_access_chat_room(); these only list rooms and
 * members for the API routes.
 */

export type OscarChatUnit = { slug: string; name: string; team: string }

// The rooms need migration 20261129150000_oscar_chat_rooms. Until it is on the
// database, Oscar rooms stay hidden instead of showing rooms that refuse every
// message. A confirmed "supported" is kept; "not yet" is re-checked every 5 minutes.
let supported = false
let checkedAt = 0
// Requests that arrive together share one check. Before, the second was told
// "not supported" while the first was still asking, and its Oscars tab was missing.
let checking: Promise<boolean> | null = null

export async function oscarChatSupported(db: any): Promise<boolean> {
  if (supported) return true
  if (checking) return checking
  if (Date.now() - checkedAt < 5 * 60_000) return false
  checking = (async () => {
    const { error } = await db.rpc('is_chat_oscar_unit', { unit_slug: 'alpha' })
    supported = !error
    checkedAt = Date.now()
    return supported
  })()
  try { return await checking } finally { checking = null }
}

/** Active units that have an Oscar room, alphabetically. */
export async function getOscarChatUnits(db: any): Promise<{ units: OscarChatUnit[]; error: unknown }> {
  const { data, error } = await db.from('units').select('slug, name').eq('is_active', true).neq('slug', 'echo').order('name')
  if (error) return { units: [], error }
  return {
    units: ((data ?? []) as { slug: string; name: string | null }[])
      .filter(unit => /^[a-z_]+$/.test(unit.slug))
      .map(unit => ({ slug: unit.slug, name: unit.name || unit.slug, team: oscarChatTeam(unit.slug) })),
    error: null,
  }
}

/** Active members of one unit with their level (member, sub_lead, head). */
export async function getOscarMemberLevels(db: any, slug: string): Promise<{ levels: Map<string, UnitAccessLevel>; error: unknown }> {
  const { data, error } = await db.from('unit_memberships')
    .select('user_id, access_level, units!inner(slug, is_active)')
    .eq('status', 'active').eq('units.slug', slug).eq('units.is_active', true)
  if (error) return { levels: new Map(), error }
  return { levels: new Map(((data ?? []) as { user_id: string; access_level: UnitAccessLevel }[]).map(row => [row.user_id, row.access_level])), error: null }
}

// Oscar Team Leads and Sub-Team Leads are in every chat room, once migration
// 20261229160000_oscar_sub_leads_everywhere is on the database. Until then the
// database would refuse them, so nothing is listed. Asked as above.
let leadsSupported = false
let leadsCheckedAt = 0

export async function oscarLeadsSupported(db: any): Promise<boolean> {
  if (leadsSupported) return true
  if (Date.now() - leadsCheckedAt < 5 * 60_000) return false
  leadsCheckedAt = Date.now()
  const { error } = await db.rpc('is_oscar_lead', { target_user: '00000000-0000-0000-0000-000000000000' })
  leadsSupported = !error
  return leadsSupported
}

/** Mirrors SQL is_oscar_lead() for an officer whose active memberships are already read. */
export function leadsAnOscar(memberships: readonly UnitMembership[]): boolean {
  return memberships.some(row => row.slug !== 'echo' && (row.access_level === 'head' || row.access_level === 'sub_lead'))
}

/** Everyone who leads an Oscar, or those of `among` who do. Empty before the migration. */
export async function getOscarLeadIds(db: any, among?: string[]): Promise<Set<string>> {
  if (!await oscarLeadsSupported(db)) return new Set()
  let query = db.from('unit_memberships').select('user_id, units!inner(slug, is_active)')
    .eq('status', 'active').in('access_level', ['head', 'sub_lead']).eq('units.is_active', true).neq('units.slug', 'echo')
  if (among) query = query.in('user_id', among)
  const { data, error } = await query
  if (error) throw error
  return new Set(((data ?? []) as { user_id: string }[]).map(row => row.user_id))
}

/** Slugs of the units this officer heads. Pass the caller's own session client. */
export async function getHeadedUnitSlugs(client: any, userId: string): Promise<Set<string>> {
  const { memberships } = await fetchActiveUnitMemberships(client, userId)
  return new Set(memberships.filter(row => row.access_level === 'head').map(row => row.slug))
}
