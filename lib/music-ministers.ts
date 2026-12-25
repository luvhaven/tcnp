/**
 * The Music Ministers group.
 *
 * Music ministers are not registered one by one. Each programme has a single
 * "Music Ministers" record in the same place as its Papas, so everything built
 * for a Papa (journeys, call signs, driver ratings, chat room, post-op report)
 * works for the group as it is. The people in it are listed on that record, and
 * a journey's notes say which of them it carries.
 *
 * The group is recognised by its name: duty officers read Papas through a view
 * that has only a name and a title, and a "Music Ministers" record typed in by
 * hand is then adopted rather than duplicated.
 */

/** The database allows one live record with this name per programme (20261225120000). */
export const MUSIC_MINISTERS_NAME = 'Music Ministers'
/** The Papa picker's value for "Music Ministers" before the programme has its group. */
export const MUSIC_MINISTERS_OPTION = '__music_ministers__'

/** This name is the group, however it was typed ("the music ministers", "Music Ministers Group"). */
export function isMusicMinisters(fullName: string | null | undefined): boolean {
  const name = (fullName ?? '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()
  return /^(the )?music ministers?( group| team)?$/.test(name)
}

/** Everyone else says "Pastor Grace Adeyemi"; the group has no title. */
export function guestName(papa: { title?: string | null; full_name?: string | null } | null | undefined, fallback = 'Papa'): string {
  if (!papa?.full_name) return fallback
  if (isMusicMinisters(papa.full_name)) return MUSIC_MINISTERS_NAME
  return [papa.title, papa.full_name].filter(Boolean).join(' ').trim()
}

export type GroupMember = { name: string; role: string; phone: string }

/** The people in the group, from papas.personal_assistants. Safe on any shape. */
export function groupMembers(value: unknown): GroupMember[] {
  if (!Array.isArray(value)) return []
  const text = (field: unknown) => (typeof field === 'string' ? field.trim() : '')
  return value
    .map((row) => ({ name: text(row?.name), role: text(row?.role), phone: text(row?.phone) }))
    .filter((member) => member.name)
}

// The duty screens and alerts speak about one man: "Stay with Papa until he is
// settled". These turn the same sentences into the group's, so each sentence is
// written once.
const GROUP_WORDING: Array<[RegExp, string]> = [
  [/\b(?:[Tt]he )?Papa[’']s\b/g, 'the music ministers’'],
  [/\b(?:[Tt]he )?Papa is\b/g, 'the music ministers are'],
  [/\b(?:[Tt]he )?Papa has\b/g, 'the music ministers have'],
  [/\b(?:[Tt]he )?Papa (finish|reach)es\b/g, 'the music ministers $1'],
  [/\b(?:[Tt]he )?Papa moves\b/g, 'the music ministers move'],
  [/\b(?:[Tt]he )?Papa\b/g, 'the music ministers'],
  [/\bhe is\b/g, 'they are'],
  [/\bhe has\b/g, 'they have'],
  [/\bhe (finish|reach)es\b/g, 'they $1'],
  [/\bhe\b/g, 'they'],
  [/\bhim\b/g, 'them'],
  [/\bhis\b/g, 'their'],
  [/\band is still\b/g, 'and are still'],
  [new RegExp(`\\b${MUSIC_MINISTERS_NAME}[’']s\\b`, 'g'), `${MUSIC_MINISTERS_NAME}’`],
]

/** A sentence written for one Papa, reworded for the group when `isGroup`. */
export function guestText(text: string, isGroup: boolean): string {
  if (!isGroup) return text
  const worded = GROUP_WORDING.reduce((out, [pattern, words]) => out.replace(pattern, words), text)
  return worded.replace(/(^|[.!?]\s+)the music ministers/g, '$1The music ministers')
}

type PapaRow = { id: string; full_name?: string | null; program_id?: string | null }

/** The programme's group, when it already has one. */
export function musicMinistersOf<T extends PapaRow>(papas: readonly T[], programId: string | null | undefined): T | undefined {
  return programId ? papas.find((papa) => papa.program_id === programId && isMusicMinisters(papa.full_name)) : undefined
}

/** Finds the programme's group, creating it the first time. Throws a sentence that can be shown as it is. */
export async function ensureMusicMinisters(programId: string): Promise<{ id: string; full_name: string; title: string | null; program_id: string }> {
  const response = await fetch(`/api/programs/${programId}/music-ministers`, { method: 'POST' })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body?.papa?.id) {
    throw Object.assign(new Error(body?.error || 'The Music Ministers group could not be set up. Try again.'), { userFacing: true })
  }
  return body.papa
}
