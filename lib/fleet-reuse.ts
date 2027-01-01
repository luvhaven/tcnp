/**
 * Using a Cheetah or a driver again on another programme.
 *
 * Unlike a Papa (lib/papa-reuse.ts), a car and a driver stay ONE record for
 * good: the mileage, FLOWER checks, call sign, licence and ratings all belong
 * to the car or the person, not to a programme. Journeys and roster rows carry
 * their own programme, so the past stays as it was.
 *
 *   - A Cheetah is put on a programme by changing cheetahs.program_id.
 *   - A driver is put on a programme with a tango_driver_assignments row.
 *
 * Coordinators write those records themselves. A plain Tango member goes through
 * a database function that does this one thing, on their own programmes only
 * (20270101150000_tango_members_reuse_fleet.sql): `asMember`.
 */

import { UserFacingError } from '@/lib/notify'
import { mustSave, NOTHING_SAVED } from '@/lib/save-check'
import { papaNameKey, phoneKey } from '@/lib/papa-reuse'
import { isOpenProgramme } from '@/lib/use-programmes'

type Client = { from: (table: string) => any; rpc?: (name: string, args: Record<string, unknown>) => any }

export type FleetCheetah = {
  id: string
  call_sign?: string | null
  registration_number?: string | null
  reg_no?: string | null
  status?: string | null
  program_id?: string | null
  default_driver_id?: string | null
}

export type FleetDriver = { id: string; full_name: string; phone: string; status?: string | null }

/** "abc 123-xy" and "ABC-123-XY" are one number plate. */
export const plateKey = (plate: string | null | undefined) => String(plate ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/** The Cheetah that already has this plate. A placeholder such as "TBA" matches nothing. */
export function cheetahWithPlate<T extends FleetCheetah>(plate: string, cheetahs: readonly T[]): T | undefined {
  const key = plateKey(plate)
  if (key.length < 4 || !/\d/.test(key)) return undefined
  return cheetahs.find(cheetah => plateKey(cheetah.registration_number) === key || plateKey(cheetah.reg_no) === key)
}

/**
 * True when the Cheetah was last on a programme that is over, so it is at rest
 * until it is put on another. One on no programme, or on one whose status could
 * not be read, is not.
 */
export const onFinishedProgramme = (cheetah: { programs?: { status?: string | null } | null }) =>
  Boolean(cheetah.programs?.status) && !isOpenProgramme({ status: cheetah.programs!.status! })

/** A driver already on record with this phone number, however it was written. */
export function driverWithPhone<T extends FleetDriver>(phone: string, drivers: readonly T[]): T | undefined {
  const key = phoneKey(phone)
  return key ? drivers.find(driver => phoneKey(driver.phone) === key) : undefined
}

/** One driver, with every record held for them. `driver` is the record to use. */
export type KnownDriver<T extends FleetDriver = FleetDriver> = { key: string; driver: T; ids: string[] }

/** Every driver once: two records with one name and one phone are one person. */
export function knownDrivers<T extends FleetDriver>(drivers: readonly T[], canWork: (driver: T) => boolean): KnownDriver<T>[] {
  const groups = new Map<string, T[]>()
  for (const driver of drivers) {
    const phone = phoneKey(driver.phone)
    const key = phone ? `${papaNameKey(driver.full_name)}|${phone}` : driver.id
    groups.set(key, [...(groups.get(key) ?? []), driver])
  }
  return [...groups.values()]
    .map(records => {
      const driver = records.find(canWork) ?? records[0]
      return { key: driver.id, driver, ids: records.map(record => record.id) }
    })
    .sort((a, b) => a.driver.full_name.localeCompare(b.driver.full_name) || a.key.localeCompare(b.key))
}

/** Every word typed must be found in `text`. Spaces and dashes in a plate or phone do not matter. */
export function matchesFleetSearch(text: string, search: string): boolean {
  const words = papaNameKey(search).split(' ').filter(Boolean)
  const where = papaNameKey(text)
  if (words.every(word => where.includes(word))) return true
  const joined = plateKey(search).replace(/^0(?=\d{3})/, '')
  return joined.length >= 4 && /\d/.test(joined) && plateKey(text).includes(joined)
}

/** Puts Cheetahs on a programme. Returns how many were changed. */
export async function putCheetahsOnProgramme(client: Client, ids: readonly string[], programmeId: string, asMember = false): Promise<number> {
  if (asMember) {
    const { data, error } = await client.rpc!('tango_put_cheetahs_on_programme', { target_program: programmeId, target_cheetahs: [...ids] })
    if (error) throw error
    if (!data) throw new UserFacingError(NOTHING_SAVED)
    return data
  }
  const rows = await mustSave(client.from('cheetahs').update({ program_id: programmeId }).in('id', [...ids]).select('id'))
  return rows.length
}

export type RosterRow = { program_id: string; driver_id: string; cheetah_id?: string | null; role: string; status: string }
const holdsPlace = (row: Pick<RosterRow, 'status'>) => row.status === 'assigned' || row.status === 'confirmed'

/**
 * The Cheetah a driver brings along: the one they normally drive, if it is in
 * use, is not on another open programme and has no primary driver here yet.
 */
export function usualCheetah<T extends FleetCheetah>(
  ids: readonly string[],
  programmeId: string,
  cheetahs: readonly T[],
  options: { rows: readonly RosterRow[]; openProgrammeIds: readonly string[] },
): T | undefined {
  const taken = new Set(options.rows
    .filter(row => row.program_id === programmeId && holdsPlace(row) && row.role === 'primary')
    .map(row => row.cheetah_id))
  const free = cheetahs.filter(cheetah =>
    Boolean(cheetah.default_driver_id) && ids.includes(cheetah.default_driver_id!)
    && cheetah.status !== 'retired' && !taken.has(cheetah.id)
    && (!cheetah.program_id || cheetah.program_id === programmeId || !options.openProgrammeIds.includes(cheetah.program_id)))
  return free.find(cheetah => cheetah.program_id === programmeId) ?? free[0]
}

/**
 * Puts drivers on a programme's roster in one insert. The roster is read again
 * first, so an old list on screen never adds anyone twice.
 */
export async function rosterKnownDrivers<T extends FleetDriver>(
  client: Client,
  people: readonly KnownDriver<T>[],
  programmeId: string,
  options: { userId: string; cheetahs: readonly FleetCheetah[]; openProgrammeIds: readonly string[]; asMember?: boolean },
): Promise<{ added: KnownDriver<T>[]; skipped: KnownDriver<T>[] }> {
  const current = await client.from('tango_driver_assignments')
    .select('program_id, driver_id, cheetah_id, role, status')
    .eq('program_id', programmeId)
    .in('status', ['assigned', 'confirmed'])
  if (current.error) throw current.error
  const rows = (current.data ?? []) as RosterRow[]
  const there = new Set(rows.map(row => row.driver_id))
  const skipped = people.filter(person => person.ids.some(id => there.has(id)))
  const added = people.filter(person => !skipped.includes(person))
  if (added.length === 0) return { added, skipped }
  const adding = added.map(person => ({
    program_id: programmeId,
    driver_id: person.driver.id,
    cheetah_id: usualCheetah(person.ids, programmeId, options.cheetahs, { ...options, rows })?.id ?? null,
    role: 'primary',
    status: 'assigned',
    assigned_by: options.userId,
  }))
  const { error } = options.asMember
    ? await client.rpc!('tango_roster_drivers', memberRoster(programmeId, adding))
    : await client.from('tango_driver_assignments').insert(adding)
  if (error) throw error
  return { added, skipped }
}

/** The arguments of tango_roster_drivers: each driver, and beside them the Cheetah they bring. */
export const memberRoster = (programmeId: string, rows: readonly { driver_id: string; cheetah_id: string | null }[]) => ({
  target_program: programmeId,
  target_drivers: rows.map(row => row.driver_id),
  target_cheetahs: rows.map(row => row.cheetah_id),
})
