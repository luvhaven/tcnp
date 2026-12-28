import type { PapaField, RoleBriefingConfig } from '@/lib/constants/papaBriefingFields'

/**
 * What the Papa columns may hold: read safely, and checked before a save. Used
 * by the Papa form, the briefings and the role-update route, so the server
 * refuses exactly what the screens would not have sent.
 */
export type SpeakingSlot = { day: string; time: string; topic: string }
export type PapaAssistant = { name: string; role: string; phone: string }

const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''

/**
 * Both columns hold a list, but a unit head's edit could once save plain text
 * over it, and the form then crashed on it. Text is kept as one row, so nothing
 * that was written is lost.
 */
const rows = (value: unknown): Record<string, unknown>[] => {
  const list = Array.isArray(value) ? value : value ? [value] : []
  return list.map(item => item && typeof item === 'object' ? item as Record<string, unknown> : { text: item })
}
export const speakingSlots = (value: unknown): SpeakingSlot[] =>
  rows(value).map(row => ({ day: text(row.day), time: text(row.time), topic: text(row.topic) || text(row.text) }))
const SPEAKING_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
/** The day as somebody typed it, or "Mon 28 Dec" for a plain date like 2026-12-28. */
export const speakingDay = (day: string): string => {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day.trim()) ? Date.parse(day.trim()) : NaN
  return Number.isNaN(at) ? day.trim() : SPEAKING_DAY.format(at).replace(',', '')
}
export const papaAssistants = (value: unknown): PapaAssistant[] =>
  rows(value).map(row => ({ name: text(row.name) || text(row.text), role: text(row.role), phone: text(row.phone) }))

/** Rows somebody added and never filled in are not worth saving. */
export const filledRows = <T extends Record<string, string>>(list: T[]): T[] =>
  list.filter(row => Object.values(row).some(value => value.trim() !== ''))

export const isBlank = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

/**
 * One entourage figure. The Papa form writes entourage_count and older rows
 * hold only entourage_size, so units saw two numbers that could disagree, or
 * none. The form saves 0 for "not filled in", which must not hide a real size.
 */
export const entourageOf = (papa: Record<string, any>): number | null => papa.entourage_count || papa.entourage_size || null

/** A unit's briefing with "Entourage Size" and "Entourage Count" as one field. */
export function withOneEntourage(config: RoleBriefingConfig): RoleBriefingConfig {
  const isEntourage = (key: string) => key === 'entourage_size' || key === 'entourage_count'
  const first = config.viewFields.findIndex(field => isEntourage(field.key))
  if (first === -1) return config
  return {
    ...config,
    viewFields: config.viewFields.flatMap((field, index) => !isEntourage(field.key) ? [field]
      : index === first ? [{ key: 'entourage_count', label: 'Entourage', type: 'number' as const }] : []),
    editableFields: [...new Set(config.editableFields.map(key => isEntourage(key) ? 'entourage_count' : key))],
  }
}

const REFUSED = Symbol('refused')
const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i

function cleaned(field: PapaField, value: unknown): unknown {
  if (value === null || value === '') return null
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean' ? value : REFUSED
    case 'number':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : REFUSED
    case 'datetime': {
      // Without an offset the database reads the time as UTC, an hour late in Lagos.
      const time = typeof value === 'string' && HAS_OFFSET.test(value) ? new Date(value).getTime() : NaN
      return Number.isNaN(time) ? REFUSED : new Date(time).toISOString()
    }
    case 'jsonb': {
      if (!Array.isArray(value) || value.some(item => !item || typeof item !== 'object')) return REFUSED
      return field.key === 'personal_assistants' ? filledRows(papaAssistants(value)) : filledRows(speakingSlots(value))
    }
    default:
      return typeof value === 'string' ? value : REFUSED
  }
}

/** The value to store, or why it cannot be stored. */
export function checkBriefingValue(field: PapaField, value: unknown): { value: unknown } | { problem: string } {
  const result = cleaned(field, value)
  if (result !== REFUSED) return { value: result }
  return { problem: field.type === 'datetime'
    ? `${field.label} must be a date and time. Choose it from the picker.`
    : `${field.label} is not in a form we can save. Check it and try again.` }
}
