import type { FlightState } from "@/lib/opensky-api"

/** Airborne aircraft report every few seconds. Older than this, the point on the map is history. */
export const SIGNAL_LOST_AFTER_SECONDS = 120

export type FlightSignal = "live" | "lost" | "unchecked"

/**
 * Is a tracked aircraft's position current?
 *   live       heard from recently
 *   lost       the last check worked, but the aircraft was missing or its position is old
 *   unchecked  the last check failed, so nobody knows
 */
export function flightSignal(
  flight: Pick<FlightState, "time_position" | "last_contact">,
  check: { failed: boolean; missing: boolean },
  nowMs: number,
): FlightSignal {
  const heard = flight.time_position ?? flight.last_contact
  if (nowMs / 1000 - heard <= SIGNAL_LOST_AFTER_SECONDS && !check.missing) return "live"
  return check.failed ? "unchecked" : "lost"
}
