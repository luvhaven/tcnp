import { todayInLagos } from '@/lib/lagos-date'

export type EoCheck = {
  performed_at: string
  performed_by_name: string | null
  checks: boolean[] | null
  all_passed: boolean | null
}

export type EoStatus = 'ready' | 'part' | 'none'

/**
 * Where today's equipment check stands. Batteries and signal are true for the
 * day they were tested, so a full check from an earlier day never counts as
 * ready: the mics have to be tested again.
 */
export function eoStatus(last: EoCheck | null | undefined, now: Date = new Date()): EoStatus {
  if (!last || todayInLagos(new Date(last.performed_at)) !== todayInLagos(now)) return 'none'
  return last.all_passed ? 'ready' : 'part'
}

export const passedCount = (check: Pick<EoCheck, 'checks'>) => (check.checks ?? []).filter(Boolean).length
