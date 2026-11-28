/**
 * Officer participation: which programmes each officer took part in.
 *
 * Nothing is stored for this. It is read from records the app already keeps
 * for the operation itself, so it cannot drift from them and adds no write
 * path:
 *   - the programme roster (an active title assignment for the programme),
 *   - duty officer assignments on the programme's journeys,
 *   - unit programme work (a unit head adding a member to the programme),
 *   - Den shifts on the programme.
 * Being in a programme's chat room, or answering "available", is not taking
 * part and is not counted.
 *
 * This file has no imports so the API route, the screen and the tests share
 * one set of rules.
 */

/**
 * Counting starts with WOFBEC 2027, which opens on this date. Earlier
 * programmes were run before rosters were kept consistently.
 */
export const PARTICIPATION_START = '2026-12-31'

export type ParticipationProgram = {
  id: string
  name: string
  start_date: string
  end_date: string | null
  status: string | null
}

export type ParticipationOfficer = {
  id: string
  full_name: string
  role: string | null
  oscar: string | null
  team: string | null
  photo_url: string | null
  is_active: boolean
}

/** How one officer took part in one programme. At least one field is set. */
export type ParticipationRecord = {
  user_id: string
  program_id: string
  /** Title on the programme roster, or null if not rostered. */
  rostered_as: string | null
  /** Journeys in the programme they were a duty officer on. */
  duty_journeys: number
  /** Units whose programme team they were added to. */
  unit_work: string[]
  /** Den shifts on the programme. */
  den_shifts: number
}

export type ParticipationData = {
  since: string
  today: string
  programs: ParticipationProgram[]
  officers: ParticipationOfficer[]
  records: ParticipationRecord[]
}

/**
 * Who may open the participation view: platform administrators (admins and
 * the executive) and the Head of Command. Mirrors the API route's check.
 */
export function canViewOfficerParticipation(role: string | null | undefined, hasAdminAccess?: boolean | null): boolean {
  if (hasAdminAccess === true) return true
  return ['super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_command'].includes(role ?? '')
}

const day = (value: string | null | undefined) => (value ?? '').slice(0, 10)

/** The last day of a programme (a one-day programme has no end date). */
export function programEnd(program: Pick<ParticipationProgram, 'start_date' | 'end_date'>): string {
  return day(program.end_date) || day(program.start_date)
}

/**
 * The year a programme belongs to: the year it ends in. WOFBEC 2027 opens on
 * 31 December 2026 and is a 2027 programme.
 */
export function programYear(program: Pick<ParticipationProgram, 'start_date' | 'end_date'>): number {
  return Number(programEnd(program).slice(0, 4))
}

/** A programme counts as taken part in once it has opened. */
export function programHasStarted(program: Pick<ParticipationProgram, 'start_date'>, today: string): boolean {
  return day(program.start_date) <= today
}

export type DutyRow = { user_id: string | null; program_id: string | null }
export type RosterRow = DutyRow & { title: string | null }
export type UnitWorkRow = DutyRow & { unit: string | null }

/** Merges the four sources into one record per officer per programme. */
export function buildParticipationRecords(sources: {
  roster?: readonly RosterRow[]
  duty?: readonly DutyRow[]
  unitWork?: readonly UnitWorkRow[]
  denShifts?: readonly DutyRow[]
}): ParticipationRecord[] {
  const records = new Map<string, ParticipationRecord>()
  const at = (userId: string | null, programId: string | null) => {
    if (!userId || !programId) return null
    const key = `${userId}|${programId}`
    let record = records.get(key)
    if (!record) {
      record = { user_id: userId, program_id: programId, rostered_as: null, duty_journeys: 0, unit_work: [], den_shifts: 0 }
      records.set(key, record)
    }
    return record
  }
  for (const row of sources.roster ?? []) {
    const record = at(row.user_id, row.program_id)
    if (record && !record.rostered_as) record.rostered_as = row.title?.trim() || 'Protocol Officer'
  }
  for (const row of sources.duty ?? []) {
    const record = at(row.user_id, row.program_id)
    if (record) record.duty_journeys += 1
  }
  for (const row of sources.unitWork ?? []) {
    const record = at(row.user_id, row.program_id)
    const unit = row.unit?.trim()
    if (record && unit && !record.unit_work.includes(unit)) record.unit_work.push(unit)
    // A grant with no readable unit name still counts as taking part.
    if (record && !unit && record.unit_work.length === 0) record.unit_work.push('Unit')
  }
  for (const row of sources.denShifts ?? []) {
    const record = at(row.user_id, row.program_id)
    if (record) record.den_shifts += 1
  }
  return [...records.values()]
}

/** Plain-language lines for one record, e.g. "Duty officer on 2 journeys". */
export function describeParticipation(record: ParticipationRecord): string[] {
  const lines: string[] = []
  if (record.rostered_as) lines.push(`On the roster as ${record.rostered_as}`)
  if (record.duty_journeys > 0) lines.push(`Duty officer on ${record.duty_journeys} ${record.duty_journeys === 1 ? 'journey' : 'journeys'}`)
  for (const unit of record.unit_work) lines.push(`${unit} programme team`)
  if (record.den_shifts > 0) lines.push(`${record.den_shifts} Den ${record.den_shifts === 1 ? 'shift' : 'shifts'}`)
  return lines
}

export type ParticipationFilter = {
  /** A calendar year, matched on the year the programme ends in. */
  year?: number | null
  /** Inclusive YYYY-MM-DD bounds; a programme matches if it overlaps them. */
  from?: string | null
  to?: string | null
  /** One programme only. */
  programId?: string | null
  /** Also show programmes that have not opened yet (the planned roster). */
  includeUpcoming?: boolean
}

/** The programmes a filter selects, oldest first. */
export function selectPrograms(
  programs: readonly ParticipationProgram[],
  today: string,
  filter: ParticipationFilter = {},
): ParticipationProgram[] {
  const from = day(filter.from), to = day(filter.to)
  return programs
    .filter(program => day(program.start_date) >= PARTICIPATION_START)
    .filter(program => filter.includeUpcoming || programHasStarted(program, today))
    .filter(program => !filter.programId || program.id === filter.programId)
    .filter(program => !filter.year || programYear(program) === filter.year)
    .filter(program => !from || programEnd(program) >= from)
    .filter(program => !to || day(program.start_date) <= to)
    .sort((a, b) => day(a.start_date).localeCompare(day(b.start_date)) || a.name.localeCompare(b.name))
}

/** Years that have at least one countable programme, newest first. */
export function participationYears(programs: readonly ParticipationProgram[], today: string, includeUpcoming = false): number[] {
  const years = new Set(selectPrograms(programs, today, { includeUpcoming }).map(programYear))
  return [...years].sort((a, b) => b - a)
}

export type OfficerParticipationRow = {
  officer: ParticipationOfficer
  /** Programmes taken part in, in the same order as the selected programmes. */
  entries: { program: ParticipationProgram; record: ParticipationRecord }[]
  count: number
}

/**
 * One row per officer for the selected programmes, most programmes first.
 * Officers with none are included (count 0) so absence is visible too.
 */
export function summariseParticipation(
  officers: readonly ParticipationOfficer[],
  programs: readonly ParticipationProgram[],
  records: readonly ParticipationRecord[],
): OfficerParticipationRow[] {
  const byKey = new Map(records.map(record => [`${record.user_id}|${record.program_id}`, record]))
  return officers
    .map(officer => {
      const entries = programs.flatMap(program => {
        const record = byKey.get(`${officer.id}|${program.id}`)
        return record ? [{ program, record }] : []
      })
      return { officer, entries, count: entries.length }
    })
    .sort((a, b) => b.count - a.count || a.officer.full_name.localeCompare(b.officer.full_name))
}

/** Officers who took part in each selected programme. */
export function programHeadcounts(
  programs: readonly ParticipationProgram[],
  rows: readonly OfficerParticipationRow[],
): { program: ParticipationProgram; officers: number }[] {
  return programs.map(program => ({
    program,
    officers: rows.filter(row => row.entries.some(entry => entry.program.id === program.id)).length,
  }))
}

const csvCell = (value: string | number) => {
  const text = String(value)
  // A leading =, +, - or @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** One line per officer, one column per selected programme. */
export function participationCsv(programs: readonly ParticipationProgram[], rows: readonly OfficerParticipationRow[]): string {
  const header = ['Officer', 'Oscar', 'Team', 'Programmes', ...programs.map(program => program.name)]
  const lines = rows.map(row => [
    row.officer.full_name,
    row.officer.oscar ?? '',
    row.officer.team ?? '',
    row.count,
    ...programs.map(program => {
      const entry = row.entries.find(item => item.program.id === program.id)
      return entry ? describeParticipation(entry.record).join('; ') || 'Yes' : ''
    }),
  ])
  return [header, ...lines].map(line => line.map(csvCell).join(',')).join('\n')
}
