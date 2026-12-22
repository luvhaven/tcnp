/**
 * The Head of Operations (HOP) of a programme: programs.hop_user_id, chosen on
 * the Programmes page. While the programme is in planning or active they run
 * it with an administrator's rights, and those rights reach no other
 * programme. The database applies the same rule (is_programme_head() in
 * 20261222180000_programme_hop.sql); these helpers decide what to show and
 * let the server routes ask it.
 */

export const HOP_PROGRAMME_STATUSES = ['planning', 'active'] as const

export function isProgrammeHead(
  programme: { hop_user_id?: string | null; status?: string | null } | null | undefined,
  userId: string | null | undefined,
): boolean {
  return Boolean(userId && programme?.hop_user_id === userId
    && (HOP_PROGRAMME_STATUSES as readonly string[]).includes((programme.status ?? '').trim().toLowerCase()))
}

type RpcClient = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }

/** Asks the database as the signed-in caller. Any failure means no. */
export async function callerHeadsProgramme(supabase: unknown, programId: unknown): Promise<boolean> {
  if (typeof programId !== 'string' || !programId) return false
  const { data, error } = await (supabase as RpcClient).rpc('is_programme_head', { target_program: programId })
  return !error && data === true
}

export async function callerHeadsJourneyProgramme(supabase: unknown, journeyId: unknown): Promise<boolean> {
  if (typeof journeyId !== 'string' || !journeyId) return false
  const { data, error } = await (supabase as RpcClient).rpc('is_journey_programme_head', { target_journey: journeyId })
  return !error && data === true
}
