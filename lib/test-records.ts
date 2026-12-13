/**
 * Server-side helpers for the Super Admin test sandbox.
 *
 * Row-level security hides test records from everyone outside the test, but
 * API routes that read with the service role see every row. These helpers
 * let such a route leave test records out, and keep an alert raised in test
 * mode inside the test.
 *
 * A database without the sandbox (the migration
 * 20261213120000_platform_controls_and_test_mode.sql not applied yet) answers
 * these reads with an error, which is treated as "there are no test records".
 */

export type TestScope = 'test' | 'both' | 'live'

type TestRecordTable = 'programs' | 'papas' | 'journeys' | 'cheetahs' | 'mission_requests'

/** Ids of the test records in `table`. `db` is the service-role client. */
export async function testRecordIds(db: any, table: TestRecordTable): Promise<Set<string>> {
  try {
    const { data, error } = await db.from(table).select('id').eq('is_test', true).limit(1000)
    if (error) return new Set()
    return new Set(((data ?? []) as { id: string }[]).map(row => row.id))
  } catch {
    return new Set()
  }
}

/**
 * What the signed-in caller is to the sandbox: 'test' (the Super Admin in
 * test mode), 'both' (an officer in the test) or 'live' (everyone else).
 * `supabase` is the caller's own session client, so the database answers for
 * them.
 */
export async function callerTestScope(supabase: any): Promise<TestScope> {
  try {
    const { data, error } = await supabase.rpc('test_scope')
    return !error && (data === 'test' || data === 'both') ? data : 'live'
  } catch {
    return 'live'
  }
}

/**
 * Who may receive an alert the caller is about to broadcast: null for no
 * restriction, or, when the caller is the Super Admin in test mode, only the
 * Super Admin and the officers in the test.
 */
export async function testModeAudience(supabase: any, db: any, callerId: string): Promise<Set<string> | null> {
  if (await callerTestScope(supabase) !== 'test') return null
  const allowed = new Set<string>([callerId])
  try {
    const { data } = await db.from('test_participants').select('user_id')
    for (const row of (data ?? []) as { user_id: string }[]) allowed.add(row.user_id)
  } catch {
    // The caller alone is the safe answer.
  }
  return allowed
}
