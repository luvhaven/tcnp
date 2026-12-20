/**
 * Names for the people behind an emoji reaction, as WhatsApp shows them. Uses
 * the room members the chat already holds, so nothing extra is requested.
 */
const MAX_NAMES = 8

export function reactionNames(userIds: string[], names: ReadonlyMap<string, string>, myId?: string | null): string {
  const mine = Boolean(myId) && userIds.includes(myId as string)
  const known: string[] = []
  let unknown = 0
  for (const id of userIds) {
    if (id === myId) continue
    const name = names.get(id)
    if (name) known.push(name)
    else unknown += 1
  }
  known.sort((a, b) => a.localeCompare(b))
  const shown = [...(mine ? ['You'] : []), ...known].slice(0, MAX_NAMES)
  const rest = (mine ? 1 : 0) + known.length - shown.length + unknown
  if (!shown.length) return rest === 1 ? '1 officer' : `${rest} officers`
  if (rest > 0) return `${shown.join(', ')} and ${rest} ${rest === 1 ? 'other' : 'others'}`
  if (shown.length === 1) return shown[0]
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}
