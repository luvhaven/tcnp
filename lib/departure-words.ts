import { isPreDeparture } from '@/lib/duty-workflow'
import { formatLagosTime } from '@/lib/lagos-date'

/** After the Papa's name: "leaves at 19:10", "should have left at 18:00", "is already under way". */
export function departureWords(journey: { status: string; etd: string | null }, now: number): string {
  if (!isPreDeparture(journey.status)) return 'is already under way'
  const at = Date.parse(journey.etd ?? '')
  if (Number.isNaN(at)) return 'has no departure time'
  return `${at <= now ? 'should have left at' : 'leaves at'} ${formatLagosTime(at)}`
}
