/**
 * Using a Papa again on another programme.
 *
 * A row in papas is one Papa on ONE programme: his chat, journeys, flight,
 * room and meals all hang off that row. Moving the row to a new programme, or
 * sharing it between two, would rewrite the history of the first. So a Papa who
 * comes back gets a new row on the new programme, filled in from what is
 * already on record: who he is and what he likes come along, the arrangements
 * of the last visit (flight, schedule, notes) do not.
 *
 * Rows that are the same person are recognised by name, and told apart by phone
 * and email when both rows have them.
 */

import {
  fetchPapaPrivateDetailsBatch,
  hasPapaPrivateDetails,
  insertPapaPrivateDetailsBatch,
  type PapaPrivateDetails,
} from '@/lib/papa-privacy'
import { papaColumns, withMusicMinisterMark } from '@/lib/music-ministers'

export type PapaRecord = {
  id: string
  full_name: string
  title?: string | null
  phone?: string | null
  email?: string | null
  nationality?: string | null
  program_id?: string | null
  profile_photo_url?: string | null
  is_music_minister?: boolean | null
  created_at?: string | null
}

/** One person, with every record held for him, newest first. */
export type KnownPapa<T extends PapaRecord = PapaRecord> = { key: string; latest: T; records: T[] }

/** Who he is. A blank in the newest record is filled from an older one. */
const IDENTITY_FIELDS = [
  'title', 'full_name', 'short_bio', 'nationality', 'phone', 'email',
  'organization', 'position', 'profile_photo_url',
] as const

/** What he likes and needs, as the newest record has it: a cleared value stays cleared. */
const PREFERENCE_FIELDS = [
  'uses_stage_props', 'stage_props_details', 'needs_water_on_stage', 'water_temperature',
  'has_slides', 'needs_clicker', 'needs_face_towels', 'mic_preference', 'presentation_style',
  'special_requirements', 'food_preferences', 'dietary_restrictions', 'accommodation_preferences',
  'entourage_count', 'personal_assistants',
] as const

const FALLBACK: Record<string, unknown> = {
  uses_stage_props: false, needs_water_on_stage: false, has_slides: false,
  needs_clicker: false, needs_face_towels: false, entourage_count: 0, personal_assistants: [],
}

/** "José  Díaz-Smith" and "jose diaz smith" are the same name. */
export function papaNameKey(name: string | null | undefined): string {
  const text = String(name ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  return text.replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** The last nine digits: +234 803 123 4567 and 0803 123 4567 are one number. */
export const phoneKey = (phone: string | null | undefined) => {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return digits.length >= 7 ? digits.slice(-9) : ''
}
const emailKey = (email: string | null | undefined) => String(email ?? '').trim().toLowerCase()

type Match = 'same' | 'maybe' | 'different'

/** Compares two records that already share a name. */
function compareContacts(a: PapaRecord, b: PapaRecord): Match {
  const phones = [phoneKey(a.phone), phoneKey(b.phone)]
  const emails = [emailKey(a.email), emailKey(b.email)]
  if ((phones[0] && phones[0] === phones[1]) || (emails[0] && emails[0] === emails[1])) return 'same'
  const clash = (phones[0] && phones[1]) || (emails[0] && emails[1])
  return clash ? 'different' : 'maybe'
}

const matchKnown = (person: KnownPapa, record: PapaRecord): Match => {
  const matches = person.records.map(known => compareContacts(known, record))
  return matches.includes('same') ? 'same' : matches.includes('different') ? 'different' : 'maybe'
}

/** Every person on record once, by name, however many programmes he has been on. */
export function knownPapas<T extends PapaRecord>(records: readonly T[]): KnownPapa<T>[] {
  const newestFirst = [...records].sort((a, b) =>
    String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')) || a.id.localeCompare(b.id))
  const byName = new Map<string, KnownPapa<T>[]>()
  for (const record of newestFirst) {
    // A name with no letters to compare stands alone.
    const name = papaNameKey(record.full_name) || record.id
    const people = byName.get(name) ?? []
    const person = people.find(known => matchKnown(known, record) === 'same')
      ?? people.find(known => matchKnown(known, record) === 'maybe')
    if (person) person.records.push(record)
    else people.push({ key: record.id, latest: record, records: [record] })
    byName.set(name, people)
  }
  return [...byName.values()].flat().sort((a, b) => a.latest.full_name.localeCompare(b.latest.full_name) || a.key.localeCompare(b.key))
}

/** Whether one of `records` is this person. */
export function isAmong(person: KnownPapa, records: readonly PapaRecord[]): boolean {
  const name = papaNameKey(person.latest.full_name)
  return records.some(record =>
    person.records.some(known => known.id === record.id)
    || (Boolean(name) && papaNameKey(record.full_name) === name && matchKnown(person, record) !== 'different'))
}

/** Every word typed must be found somewhere in what is on record for him. */
export function matchesKnownPapa(person: KnownPapa, search: string, programmeName: (id: string) => string | undefined): boolean {
  const words = papaNameKey(search).split(' ').filter(Boolean)
  if (words.length === 0) return true
  const text = papaNameKey(person.records.map(record => [
    record.title, record.full_name, record.nationality, record.email, record.phone,
    record.program_id && programmeName(record.program_id), record.is_music_minister && 'music minister',
  ].filter(Boolean).join(' ')).join(' '))
  const digits = search.replace(/\D/g, '')
  return words.every(word => text.includes(word))
    || (digits.length >= 4 && !/\p{L}/u.test(search) && person.records.some(record => String(record.phone ?? '').replace(/\D/g, '').includes(digits.replace(/^0/, ''))))
}

/** The new row: him, on this programme, with nothing arranged yet. */
export function papaRowForProgramme(person: KnownPapa, programId: string): Record<string, unknown> {
  const latest = person.latest as Record<string, any>
  const row: Record<string, unknown> = { program_id: programId, speaking_schedule: [] }
  for (const field of IDENTITY_FIELDS) {
    const holder = (person.records as Record<string, any>[]).find(record => String(record[field] ?? '').trim())
    row[field] = holder ? holder[field] : latest[field] ?? null
  }
  for (const field of PREFERENCE_FIELDS) row[field] = latest[field] ?? FALLBACK[field] ?? null
  return row
}

export type AddKnownPapasResult<T> = {
  created: T[]
  /** Already on the programme (someone else may have just added them). */
  skipped: KnownPapa[]
  /** The Papas were added, but their passports could not be copied. */
  passportError: unknown
}

/**
 * Puts people already on record on a programme, in one insert. The programme is
 * read again first, so an old list on screen never adds anyone twice.
 */
export async function addKnownPapas<T extends PapaRecord>(
  client: { from: (table: string) => any },
  people: readonly KnownPapa[],
  programId: string,
  options: { copyPassports: boolean },
): Promise<AddKnownPapasResult<T>> {
  const there = await withMusicMinisterMark<any>(hasMark => client.from('papas').select(papaColumns(hasMark)).eq('program_id', programId))
  if (there.error) throw there.error
  const skipped = people.filter(person => isAmong(person, there.data ?? []))
  // The ids are chosen here so each passport goes to the right row for certain.
  const adding = people.filter(person => !skipped.includes(person)).map(person => ({ person, id: crypto.randomUUID() }))
  if (adding.length === 0) return { created: [], skipped, passportError: null }

  const inserted = await withMusicMinisterMark<any>(hasMark => client.from('papas').insert(adding.map(({ person, id }) => ({
    id,
    ...papaRowForProgramme(person, programId),
    ...(hasMark ? { is_music_minister: Boolean(person.latest.is_music_minister) } : {}),
  }))).select(papaColumns(hasMark)))
  if (inserted.error) throw inserted.error

  let passportError: unknown = null
  if (options.copyPassports) {
    try {
      const stored = await fetchPapaPrivateDetailsBatch(client, adding.flatMap(({ person }) => person.records.map(record => record.id)))
      const rows: Array<PapaPrivateDetails & { papa_id: string }> = []
      for (const { person, id } of adding) {
        const details = person.records.map(record => stored[record.id]).find(hasPapaPrivateDetails)
        if (details) rows.push({ papa_id: id, ...details })
      }
      await insertPapaPrivateDetailsBatch(client, rows)
    } catch (error) {
      passportError = error
    }
  }
  return { created: (inserted.data ?? []) as T[], skipped, passportError }
}

/**
 * The Papas to offer in a dropdown for a programme. Someone who is on it is
 * offered once, as his record there, and not again as his record on an older
 * programme. Two entries that would still read the same say which programme
 * each is from.
 */
export function papaChoices<T extends { id: string; full_name: string; title?: string | null; program_id?: string | null }>(
  papas: readonly T[],
  options: { programId?: string | null; selectedId?: string | null; programmes?: readonly { id: string; name: string }[] } = {},
): Array<{ id: string; label: string; papa: T }> {
  const { programId, selectedId, programmes = [] } = options
  const here = new Set(programId ? papas.filter(papa => papa.program_id === programId).map(papa => papaNameKey(papa.full_name)) : [])
  const offered = papas.filter(papa =>
    papa.program_id === programId || papa.id === selectedId || !here.has(papaNameKey(papa.full_name)))
  const label = (papa: T) => [papa.title, papa.full_name].filter(Boolean).join(' ')
  const uses = new Map<string, number>()
  for (const papa of offered) uses.set(label(papa), (uses.get(label(papa)) ?? 0) + 1)
  const names = new Map(programmes.map(programme => [programme.id, programme.name]))
  return offered.map(papa => ({
    id: papa.id,
    papa,
    label: uses.get(label(papa))! > 1
      ? `${label(papa)} (${papa.program_id ? names.get(papa.program_id) ?? 'another programme' : 'no programme'})`
      : label(papa),
  }))
}
