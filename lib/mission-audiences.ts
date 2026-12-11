export const MISSION_AUDIENCES = [
  { value: 'all', label: 'All' },
  { value: 'male', label: 'Males only' },
  { value: 'female', label: 'Females only' },
  { value: 'swift', label: 'Team Swift only' },
  { value: 'strength', label: 'Team Strength only' },
  { value: 'wisdom', label: 'Team Wisdom only' },
] as const

export type MissionAudience = typeof MISSION_AUDIENCES[number]['value']

export function isMissionAudience(value: unknown): value is MissionAudience {
  return MISSION_AUDIENCES.some(audience => audience.value === value)
}

/**
 * Temporary "Command only" audience for the Command test of 11 Dec 2026.
 * While the window is open, Request Availability offers it (and selects it
 * by default) so a test request reaches Command and administrators only,
 * never the wider officer body. It switches itself off when the window ends;
 * after that this block and its callers can be deleted.
 *
 * The database does not know this audience (mission_requests.audience has a
 * CHECK list), so the route stores such a request as 'all' with only Command
 * as recipients and marks its title. The mark keeps "Ask officers who were
 * missed" off the request, which would otherwise widen it to everyone.
 */
export const COMMAND_TEST_AUDIENCE = 'command'
export const COMMAND_TEST_LABEL = 'Command only (test)'
export const COMMAND_TEST_TITLE_MARK = '(Command test)'
/** 06:00 Lagos time on 12 Dec 2026, so a late-night test still works. */
export const COMMAND_TEST_UNTIL = '2026-12-12T06:00:00+01:00'

export type RequestAudience = MissionAudience | typeof COMMAND_TEST_AUDIENCE

export function isCommandTestOpen(now: number = Date.now()): boolean {
  return now < new Date(COMMAND_TEST_UNTIL).getTime()
}

export function isCommandTestRequest(title: string | null | undefined): boolean {
  return (title ?? '').includes(COMMAND_TEST_TITLE_MARK)
}

export function isRequestAudience(value: unknown): value is RequestAudience {
  return value === COMMAND_TEST_AUDIENCE || isMissionAudience(value)
}
