/**
 * The duty officer picker on the journey form: who is listed, what a search
 * finds, and which message the form shows. Kept apart from the form so the
 * rules can be tested.
 *
 * The rule that matters: a search that finds nobody is not the same as a
 * programme with no officers. The search box stays, with a way to clear it.
 */

export interface PickerOfficer {
  id: string
  full_name?: string | null
  oscar?: string | null
  role?: string | null
  /** The officer's title on this programme, when formally assigned. */
  title_name?: string | null
  /** Answered "available" but not formally assigned to the programme yet. */
  is_available_only?: boolean
  /** Already on this journey, but no longer on the programme's list. */
  off_programme?: boolean
}

export type PickerState = 'no_programme' | 'loading' | 'failed' | 'none_eligible' | 'list'

export interface PickerView {
  state: PickerState
  /** Every officer the form can list for this journey. */
  total: number
  /** The officers the current search leaves on screen. */
  matches: PickerOfficer[]
  searching: boolean
  /** Selected officers the current search has hidden. */
  hiddenSelected: number
}

/** Ranks that lead the operation and are never a journey's duty officer. */
const NOT_ASSIGNABLE = ['captain', 'head_of_operations']

/** The small label beside an officer's name. */
export function officerUnitLabel(officer: PickerOfficer): string {
  return officer.title_name || officer.oscar || officer.role || ''
}

const fold = (text: string | null | undefined) => (text ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[_\s]+/g, ' ').trim()

/**
 * Every word typed must appear in the officer's name, title, Oscar or role,
 * in any order, so "tango ade" finds "Adetola … Team Lead - Tango".
 */
export function officerMatches(officer: PickerOfficer, query: string): boolean {
  const words = fold(query).split(' ').filter(Boolean)
  if (words.length === 0) return true
  const text = fold([officer.full_name, officer.title_name, officer.oscar, officer.role].filter(Boolean).join(' '))
  return words.every(word => text.includes(word))
}

export function dutyOfficerPickerView(input: {
  programId: string | null | undefined
  loading: boolean
  failed: boolean
  /** Officers working or available for the programme. */
  officers: PickerOfficer[]
  /** Officers already on the journey being edited. */
  assigned?: PickerOfficer[]
  selected: string[]
  query: string
}): PickerView {
  const eligible = input.officers.filter(officer => !NOT_ASSIGNABLE.includes(officer.role ?? ''))
  const listed = new Set(eligible.map(officer => officer.id))
  // An officer already on the journey stays visible, so they can be kept or
  // removed, even after leaving the programme's list.
  const stillAssigned = (input.assigned ?? [])
    .filter(officer => input.selected.includes(officer.id) && !listed.has(officer.id))
    .map(officer => ({ ...officer, off_programme: true }))
  const all = [...stillAssigned, ...eligible]
  const matches = all.filter(officer => officerMatches(officer, input.query))
  const shown = new Set(matches.map(officer => officer.id))
  const state: PickerState = !input.programId ? 'no_programme'
    : input.loading ? 'loading'
      : all.length > 0 ? 'list'
        : input.failed ? 'failed' : 'none_eligible'
  return {
    state,
    total: all.length,
    matches,
    searching: fold(input.query) !== '',
    hiddenSelected: input.selected.filter(id => !shown.has(id)).length,
  }
}
