/**
 * The saved list of senior ministers and guests.
 *
 * A row in theatre_vips is one person on ONE programme's access list. Everyone
 * ever entered, on any programme or on none (program_id null: kept for a later
 * programme), makes up the saved list. Putting a saved person on a programme
 * adds a new row for that programme and leaves the old ones as they are.
 *
 * Rows with the same name are taken to be the same person: the access list
 * holds no phone or email field to tell two namesakes apart.
 */

export type VipRecord = {
  id: string
  full_name: string
  title?: string | null
  access_level?: string | null
  organization?: string | null
  contact_info?: string | null
  photo_url?: string | null
  notes?: string | null
  program_id?: string | null
  created_at?: string | null
}

/** One person, with every record held for them, newest first. */
export type SavedVip = { key: string; latest: VipRecord; records: VipRecord[] }

/** What comes along to a new programme. Whether the spouse is present does not: that is asked each time. */
const CARRIED_FIELDS = ['full_name', 'title', 'access_level', 'organization', 'contact_info', 'photo_url', 'notes'] as const

/** "José  Díaz-Smith" and "jose diaz smith" are the same name. */
export function vipNameKey(name: string | null | undefined): string {
  const text = String(name ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  return text.replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** Everyone on record once, by name, however many programmes they have been on. */
export function savedVips(records: readonly VipRecord[]): SavedVip[] {
  const newestFirst = [...records].sort((a, b) =>
    String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')) || a.id.localeCompare(b.id))
  const people = new Map<string, SavedVip>()
  for (const record of newestFirst) {
    // A name with no letters to compare stands alone.
    const name = vipNameKey(record.full_name) || record.id
    const person = people.get(name)
    if (person) person.records.push(record)
    else people.set(name, { key: record.id, latest: record, records: [record] })
  }
  return [...people.values()].sort((a, b) => a.latest.full_name.localeCompare(b.latest.full_name) || a.key.localeCompare(b.key))
}

/** Whether this person already has a row on the programme, at any theatre. */
export const isOnProgramme = (person: SavedVip, programId: string) =>
  person.records.some(record => record.program_id === programId)

/** Every word typed must be found in the name, title or organisation. */
export function matchesSavedVip(person: SavedVip, search: string): boolean {
  const words = vipNameKey(search).split(' ').filter(Boolean)
  const text = vipNameKey(person.records.map(record => [record.full_name, record.title, record.organization].filter(Boolean).join(' ')).join(' '))
  return words.every(word => text.includes(word))
}

/** The new row: this person on this programme. A blank in the newest record is filled from an older one. */
export function vipRowForProgramme(person: SavedVip, programId: string, theatreId: string | null): Record<string, unknown> {
  const row: Record<string, unknown> = { program_id: programId, theatre_id: theatreId }
  for (const field of CARRIED_FIELDS) {
    const holder = person.records.find(record => String(record[field] ?? '').trim())
    row[field] = holder ? holder[field] : person.latest[field] ?? null
  }
  row.access_level = row.access_level || 'standard'
  return row
}
