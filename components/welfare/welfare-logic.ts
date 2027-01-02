/** The pure rules behind the Welfare page. No React, no Supabase. */

/** Who the food alarm goes to: nobody chosen yet, every active officer, or one programme's team. */
export type AlarmTarget = '' | 'all' | (string & {})

/**
 * What the alarm opens on: the programme now running, else no choice at all.
 * It must never open aimed at every officer because programmes did not load.
 */
export function defaultAlarmTarget(programmes: readonly { id: string; status: string | null }[] | undefined, defaultId: string | null = null): AlarmTarget {
  // With two programmes running, the default programme is the one offered.
  const running = (programmes ?? []).filter((programme) => programme.status === 'active')
  return (running.find((programme) => programme.id === defaultId) ?? running[0])?.id ?? ''
}

/** The programme sent with the alarm: null means every active officer, and only because "all" was chosen. */
export const alarmProgrammeId = (target: AlarmTarget): string | null => (target === 'all' || target === '' ? null : target)

/** The audience in words, for the send button. Empty while nothing is chosen. */
export function alarmAudience(target: AlarmTarget, programmes: readonly { id: string; name: string }[]): string {
  if (target === '') return ''
  if (target === 'all') return 'all active officers'
  return programmes.find((programme) => programme.id === target)?.name ?? 'this programme'
}

type Window = { starts_at: string; ends_at: string; status?: string }

/** The chain to open on: the one running, else the next to start, else the last one held. */
export function defaultCampaign<T extends Window>(campaigns: readonly T[], now: Date): T | null {
  const time = now.getTime()
  const byStart = campaigns
    .filter((campaign) => campaign.status !== 'cancelled')
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  return byStart.find((campaign) => new Date(campaign.starts_at).getTime() <= time && new Date(campaign.ends_at).getTime() > time)
    ?? byStart.find((campaign) => new Date(campaign.starts_at).getTime() > time)
    ?? byStart[byStart.length - 1]
    ?? campaigns[0]
    ?? null
}

/** An officer's watches still to come, soonest first; one already finished or missed is left out. */
export function upcomingWatches<T extends { start_at: string; end_at: string; status: string }>(watches: readonly T[], now: Date): T[] {
  return watches
    .filter((watch) => new Date(watch.end_at).getTime() > now.getTime() && !['completed', 'missed'].includes(watch.status))
    .sort((a, b) => a.start_at.localeCompare(b.start_at))
}

/** Why a prayer watch could not be saved when an officer is already on another at that time. */
export function overlapSentence(names: readonly string[]): string {
  if (names.length === 0) return 'One of these officers already has a prayer watch at this time. Nothing was saved.'
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${list} already ${names.length === 1 ? 'has' : 'have'} a prayer watch at this time. Nothing was saved.`
}
