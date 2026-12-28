import { papaAssistants, speakingDay, speakingSlots } from '@/components/papas/briefing-values'

/** How the list, the side panel and the full profile put a Papa into words. */
export type PapaFacts = {
  full_name: string
  title?: string | null
  nationality?: string | null
  is_music_minister?: boolean | null
  speaking_schedule?: unknown
  personal_assistants?: unknown
  needs_water_on_stage?: boolean | null
  water_temperature?: string | null
  has_slides?: boolean | null
  needs_clicker?: boolean | null
  needs_face_towels?: boolean | null
  uses_stage_props?: boolean | null
}

export const papaName = (papa: PapaFacts) => [papa.title?.trim(), papa.full_name].filter(Boolean).join(' ')

export const papaInitials = (papa: PapaFacts) =>
  papa.full_name.split(' ').map(word => word[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || 'VIP'

/** What the stage has ready for him. Pass a Papa that went through withoutSpeakerDetails. */
export const stageNeeds = (papa: PapaFacts): string[] => [
  papa.needs_water_on_stage && `Water on stage (${papa.water_temperature || 'Room temperature'})`,
  papa.has_slides && 'Slides',
  papa.needs_clicker && 'Clicker',
  papa.needs_face_towels && 'Face towels',
  papa.uses_stage_props && 'Stage props',
].filter(Boolean) as string[]

/** "Ghana, speaking Monday"; "Nigeria, music minister". */
export function papaLine(papa: PapaFacts, programme?: string | null): string {
  const days = [...new Set(speakingSlots(papa.speaking_schedule).map(slot => speakingDay(slot.day)).filter(Boolean))]
  const part = papa.is_music_minister ? 'music minister' : days.length ? `speaking ${days.join(' and ')}` : ''
  const line = [papa.nationality?.trim(), part, programme].filter(Boolean).join(', ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

/** "2 people", or blank when nobody is recorded. */
export function entourageLine(papa: PapaFacts, count: number | null): string {
  const people = count || papaAssistants(papa.personal_assistants).length
  return people ? `${people} ${people === 1 ? 'person' : 'people'}` : ''
}

export const assistantNames = (papa: PapaFacts) =>
  papaAssistants(papa.personal_assistants).map(person => person.name.trim()).filter(Boolean).join(', ')
