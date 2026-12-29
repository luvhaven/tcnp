/**
 * Editing the rows of a seating plan without losing who sits where.
 *
 * A guest is tied to a row name and a position ("Row A", seat 3), and the rows
 * are edited as text. Renaming a row or adding a seat at the front used to put
 * guests in other seats, or off the plan, without a word. So the text now shows
 * each guest's name in their seat, and after an edit a guest goes wherever their
 * name went.
 */
export type SeatRow = { label: string; seats: string[] }
export type SeatedGuest = { id: string; name: string; row_label: string; seat_label: string }
export type SeatPlace = { id: string; row_label: string; seat_label: string }

/** A guest whose new seat is still being saved. Shown under the plan, never in someone else's seat. */
export const PARKED_ROW = "moving:"

/** Commas and line breaks separate seats and rows in the editor. */
const cell = (name: string) => name.replace(/[,\n]+/g, " ").replace(/\s+/g, " ").trim()
const same = (a: string, b: string) => cell(a).toLowerCase() === cell(b).toLowerCase()

/** One row per line: "Row A: Prof, Duchess, , Papa Smith" ("" = empty seat). */
export function rowsToText(rows: SeatRow[], guests: SeatedGuest[] = []): string {
  return rows.map((row) => {
    const seats = row.seats.map((typed, index) => {
      const guest = guests.find((item) => item.row_label === row.label && item.seat_label === String(index + 1))
      return guest ? cell(guest.name) : typed
    })
    return `${row.label}: ${seats.join(", ")}`
  }).join("\n")
}

export function textToRows(text: string): SeatRow[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const colon = line.indexOf(":")
      if (colon === -1) return { label: `Row ${index + 1}`, seats: line.split(",").map((seat) => seat.trim()) }
      return {
        label: line.slice(0, colon).trim() || `Row ${index + 1}`,
        seats: line.slice(colon + 1).split(",").map((seat) => seat.trim()),
      }
    })
}

/** The first row name used twice, or null. Two rows with one name share their guests. */
export function duplicateRow(rows: SeatRow[]): string | null {
  const seen = new Set<string>()
  for (const row of rows) {
    const key = row.label.trim().toLowerCase()
    if (seen.has(key)) return row.label
    seen.add(key)
  }
  return null
}

/** Guests whose row or seat is not on the plan. */
export function guestsOffPlan(rows: SeatRow[], guests: SeatedGuest[]): SeatedGuest[] {
  return guests.filter((guest) => {
    const row = rows.find((item) => item.label === guest.row_label)
    const seat = Number(guest.seat_label)
    return !row || !(seat >= 1 && seat <= row.seats.length)
  })
}

/**
 * What an edited plan means for the guests already seated: who moves, and who
 * no longer has a seat because their name is not in the text any more. The rows
 * come back without the guests' names, so a cleared seat does not show a name
 * that was only ever a link.
 */
export function readSeatPlan(text: string, guests: SeatedGuest[]): { rows: SeatRow[]; moves: SeatPlace[]; lost: SeatedGuest[] } {
  const rows = textToRows(text)
  const waiting = [...guests]
  const placed = new Map<string, SeatPlace>()
  const claim = (row: SeatRow, index: number, matches: (guest: SeatedGuest) => boolean) => {
    const found = waiting.findIndex((guest) => same(guest.name, row.seats[index]) && matches(guest))
    if (found === -1) return
    const [guest] = waiting.splice(found, 1)
    placed.set(guest.id, { id: guest.id, row_label: row.label, seat_label: String(index + 1) })
    row.seats[index] = ""
  }
  // Those who stayed put first, so two guests with one name are not swapped.
  for (const stayed of [true, false]) {
    for (const row of rows) row.seats.forEach((seat, index) => {
      if (seat) claim(row, index, (guest) => !stayed || (guest.row_label === row.label && guest.seat_label === String(index + 1)))
    })
  }
  const moves = guests.flatMap((guest) => {
    const place = placed.get(guest.id)
    return place && (place.row_label !== guest.row_label || place.seat_label !== guest.seat_label) ? [place] : []
  })
  return { rows, moves, lost: waiting }
}

/** The layout with one seat's typed text removed. */
export function withoutSeatText(rows: SeatRow[], rowLabel: string, seatLabel: string): SeatRow[] {
  return rows.map((row) => row.label === rowLabel ? { ...row, seats: row.seats.map((seat, index) => String(index + 1) === seatLabel ? "" : seat) } : row)
}

/**
 * Saves an edited plan. The new seats can overlap the old ones and the database
 * allows one guest a seat, so the order matters: set aside the guests who move,
 * save the rows, take off the guests who lost their seat, then seat the movers.
 * Stopped half way, a guest is listed as having no seat, never shown in
 * somebody else's. If the rows themselves are refused, everyone goes back.
 *
 * Resolves to false when the rows were saved but the guests were not all seated.
 */
export async function saveSeatPlan(
  plan: { moves: SeatPlace[]; lost: { id: string }[] },
  seated: SeatPlace[],
  write: { rows: () => Promise<unknown>; places: (places: SeatPlace[]) => Promise<unknown>; remove: (ids: string[]) => Promise<unknown> },
): Promise<boolean> {
  const moving = seated.filter((guest) => plan.moves.some((move) => move.id === guest.id))
  if (moving.length > 0) await write.places(moving.map(({ id }) => ({ id, row_label: `${PARKED_ROW}${id}`, seat_label: "0" })))
  try {
    await write.rows()
  } catch (error) {
    if (moving.length > 0) await write.places(moving.map(({ id, row_label, seat_label }) => ({ id, row_label, seat_label }))).catch(() => {})
    throw error
  }
  try {
    if (plan.lost.length > 0) await write.remove(plan.lost.map((guest) => guest.id))
    if (plan.moves.length > 0) await write.places(plan.moves)
    return true
  } catch {
    return false
  }
}
