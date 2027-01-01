/**
 * The name a Cheetah goes by where one is being chosen: its call sign, and the
 * last name of the Papa it carries on its programme: "CHEETAH-005 (Lawal)". One
 * that carries all the music ministers says so: "CHEETAH-007 (Music Ministers)".
 *
 * The call sign itself is not changed. Past journeys, alerts and the radio keep
 * it, so a car used again later never puts the wrong Papa on an old trip.
 */

export type NamedCheetah = {
  call_sign?: string | null
  registration_number?: string | null
  reg_no?: string | null
  /** Full name of the Papa in cheetahs.papa_id, looked up in papas_basic. */
  papa_name?: string | null
  /** Set (to its own programme) while it carries that programme's music ministers. */
  music_ministers_program_id?: string | null
}

const SUFFIX = /^(jnr|jr|snr|sr|ii|iii|iv)\.?$/i

/** "Dolapo Lawal" is Lawal; "David Oyedepo Jnr" is Oyedepo Jnr. */
export function papaLastName(fullName: string | null | undefined): string {
  const words = String(fullName ?? '').trim().split(/\s+/).filter(Boolean)
  const count = words.length > 2 && SUFFIX.test(words[words.length - 1]) ? 2 : 1
  return words.slice(-count).join(' ')
}

export function cheetahName(cheetah: NamedCheetah | null | undefined): string {
  const name = cheetah?.call_sign || cheetah?.registration_number || cheetah?.reg_no || 'Cheetah'
  const papa = cheetah?.music_ministers_program_id ? 'Music Ministers' : papaLastName(cheetah?.papa_name)
  return papa ? `${name} (${papa})` : name
}

/** Cheetahs with their Papa's name beside them, from a list of Papas. */
export function withPapaNames<T extends { papa_id?: string | null }>(
  cheetahs: readonly T[],
  papas: readonly { id: string; full_name: string }[],
): Array<T & { papa_name: string | null }> {
  const names = new Map(papas.map(papa => [papa.id, papa.full_name]))
  return cheetahs.map(cheetah => ({ ...cheetah, papa_name: (cheetah.papa_id && names.get(cheetah.papa_id)) || null }))
}
