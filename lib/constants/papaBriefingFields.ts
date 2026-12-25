/**
 * Defines which Papa fields each Oscar role can VIEW and EDIT (team leads only).
 * Uses only existing `papas` table columns — no new fields required.
 */

export type PapaField = {
  key: string
  label: string
  type: 'text' | 'boolean' | 'select' | 'textarea' | 'datetime' | 'number' | 'jsonb'
  options?: string[] // for select
  hint?: string
}

export type RoleBriefingConfig = {
  /** Human-readable section title shown on the Oscar's page */
  sectionTitle: string
  /** Short description of what this Oscar manages */
  description: string
  /** All fields this role CAN SEE */
  viewFields: PapaField[]
  /** Fields this role's TEAM LEAD can also edit (subset of viewFields) */
  editableFields: string[] // list of field keys
  /**
   * Show the restricted passport block (papa_private_details) on each card.
   * It is still only fetched and shown for people can_view_papa_passport
   * admits (Command / Alpha head or sub-lead); the config alone grants nothing.
   */
  showsPassport?: boolean
}

// ── Field definitions ────────────────────────────────────────────────────────

export const MIC_PREF_OPTIONS = ['Lapel / Lavalier', 'Handheld', 'Headset', 'Podium / Fixed', 'No preference']
const WATER_TEMP_OPTIONS = ['Room temperature', 'Cold', 'Warm', 'Hot']

const ECHO_FIELDS: PapaField[] = [
  { key: 'mic_preference',      label: 'Microphone Preference',  type: 'select',   options: MIC_PREF_OPTIONS },
  { key: 'presentation_style',  label: 'Presentation Style',     type: 'text',     hint: 'e.g. Seated, Pacing, Podium-only' },
  { key: 'has_slides',          label: 'Has Presentation Slides', type: 'boolean' },
  { key: 'needs_clicker',       label: 'Needs Presentation Clicker', type: 'boolean' },
  { key: 'uses_stage_props',    label: 'Uses Stage Props',        type: 'boolean' },
  { key: 'stage_props_details', label: 'Stage Props Details',     type: 'textarea' },
  { key: 'speaking_schedule',   label: 'Speaking Schedule',       type: 'jsonb' },
  { key: 'special_requirements',label: 'Special Requirements',    type: 'textarea' },
]

const NOSCAR_NEST_FIELDS: PapaField[] = [
  { key: 'accommodation_preferences', label: 'Room/Accommodation Preferences', type: 'textarea' },
  { key: 'accommodations',            label: 'Assigned Accommodation',          type: 'text' },
  { key: 'entourage_size',            label: 'Entourage Size',                  type: 'number' },
  { key: 'entourage_count',           label: 'Entourage Count (official)',       type: 'number' },
  { key: 'personal_assistants',       label: 'Personal Assistants / PAs',       type: 'jsonb' },
  { key: 'special_requirements',      label: 'Special Requirements',            type: 'textarea' },
]

const NOSCAR_DEN_FIELDS: PapaField[] = [
  { key: 'food_preferences',    label: 'Food Preferences',          type: 'textarea' },
  { key: 'dietary_restrictions',label: 'Dietary Restrictions',      type: 'textarea' },
  { key: 'needs_water_on_stage',label: 'Water on Stage',            type: 'boolean' },
  { key: 'water_temperature',   label: 'Water Temperature',         type: 'select', options: WATER_TEMP_OPTIONS },
  { key: 'needs_face_towels',   label: 'Needs Face Towels',         type: 'boolean' },
  { key: 'entourage_size',      label: 'Entourage Size',            type: 'number' },
  { key: 'entourage_count',     label: 'Entourage Count (official)', type: 'number' },
  { key: 'special_requirements',label: 'Special Requirements',      type: 'textarea' },
]

const VICTOR_FIELDS: PapaField[] = [
  { key: 'speaking_schedule',   label: 'Speaking Schedule',         type: 'jsonb' },
  { key: 'mic_preference',      label: 'Microphone Preference',     type: 'select', options: MIC_PREF_OPTIONS },
  { key: 'has_slides',          label: 'Has Presentation Slides',   type: 'boolean' },
  { key: 'needs_clicker',       label: 'Needs Presentation Clicker',type: 'boolean' },
  { key: 'needs_water_on_stage',label: 'Water on Stage',            type: 'boolean' },
  { key: 'needs_face_towels',   label: 'Needs Face Towels',         type: 'boolean' },
  { key: 'uses_stage_props',    label: 'Uses Stage Props',          type: 'boolean' },
  { key: 'stage_props_details', label: 'Stage Props Details',       type: 'textarea' },
  { key: 'entourage_count',     label: 'Entourage Count',           type: 'number' },
  { key: 'personal_assistants', label: 'Personal Assistants / PAs', type: 'jsonb' },
  { key: 'special_requirements',label: 'Special Requirements',      type: 'textarea' },
]

// Passports are not a papas column: they live in papa_private_details and
// are read separately, only for allowed viewers (see showsPassport).
const ALPHA_FIELDS: PapaField[] = [
  { key: 'flight_number',         label: 'Flight Number',    type: 'text' },
  { key: 'airline',               label: 'Airline',          type: 'text' },
  { key: 'flight_provider',       label: 'Flight Provider',  type: 'text' },
  { key: 'flight_arrival_time',   label: 'Arrival Time',     type: 'datetime' },
  { key: 'flight_departure_time', label: 'Departure Time',   type: 'datetime' },
  { key: 'arrival_country',       label: 'Arrival Country',  type: 'text' },
  { key: 'arrival_city',          label: 'Arrival City',     type: 'text' },
  { key: 'arrival_date',          label: 'Arrival Date',     type: 'text' },
  { key: 'departure_date',        label: 'Departure Date',   type: 'text' },
  { key: 'entourage_size',        label: 'Entourage Size',   type: 'number' },
  { key: 'special_requirements',  label: 'Special Requirements', type: 'textarea' },
]

const DELTA_FIELDS: PapaField[] = [
  { key: 'entourage_size',        label: 'Entourage Size',           type: 'number' },
  { key: 'entourage_count',       label: 'Entourage Count (official)',type: 'number' },
  { key: 'personal_assistants',   label: 'Personal Assistants / PAs',type: 'jsonb' },
  { key: 'special_requirements',  label: 'Special Requirements',     type: 'textarea' },
]

// ── Music ministers ─────────────────────────────────────────────────────────

/**
 * What only a speaker needs. A music minister (papas.is_music_minister) is
 * neither asked for these nor shown with them. They are hidden, never erased,
 * so nothing is lost if he is marked by mistake.
 */
const SPEAKER_ONLY_FIELDS: readonly string[] = ['has_slides', 'needs_clicker', 'uses_stage_props', 'stage_props_details', 'presentation_style']

type MaybeMusicMinister = { is_music_minister?: boolean | null }

/**
 * The Papa as a screen should show him: a music minister without the
 * speaker-only details or topics. For showing only, never for saving.
 */
export function withoutSpeakerDetails<T extends MaybeMusicMinister>(papa: T): T {
  if (!papa.is_music_minister) return papa
  const shown: Record<string, any> = { ...papa }
  for (const key of SPEAKER_ONLY_FIELDS) if (key in shown) shown[key] = null
  if (Array.isArray(shown.speaking_schedule)) shown.speaking_schedule = shown.speaking_schedule.map((slot: any) => ({ ...slot, topic: undefined }))
  return shown as T
}

/** Mic choices for this Papa. A singer has no podium; a value already saved always stays selectable. */
export function micOptionsFor(isMusicMinister: boolean, current?: string | null): string[] {
  const options = isMusicMinister ? MIC_PREF_OPTIONS.filter(option => option !== 'Podium / Fixed') : MIC_PREF_OPTIONS
  return current && !options.includes(current) ? [...options, current] : options
}

/** A unit's briefing for this Papa: a music minister's leaves out the speaker-only fields. */
export function briefingConfigFor(config: RoleBriefingConfig, papa: MaybeMusicMinister & { mic_preference?: string | null }): RoleBriefingConfig {
  if (!papa.is_music_minister) return config
  return {
    ...config,
    viewFields: config.viewFields.filter(field => !SPEAKER_ONLY_FIELDS.includes(field.key)).map(field =>
      field.key === 'speaking_schedule' ? { ...field, label: 'Ministration Schedule' }
      : field.key === 'mic_preference' ? { ...field, options: micOptionsFor(true, papa.mic_preference) }
      : field),
    editableFields: config.editableFields.filter(key => !SPEAKER_ONLY_FIELDS.includes(key)),
  }
}

// ── Role → Config map ────────────────────────────────────────────────────────

export const ROLE_BRIEFING_CONFIG: Record<string, RoleBriefingConfig> = {
  // Echo Oscar — Sound/AV/Tech
  echo_oscar: {
    sectionTitle: 'Papa AV Briefings',
    description: 'Microphone, slides, and presentation preferences for each Papa',
    viewFields: ECHO_FIELDS,
    editableFields: [],
  },
  head_echo_oscar: {
    sectionTitle: 'Papa AV Briefings',
    description: 'Microphone, slides, and presentation preferences for each Papa',
    viewFields: ECHO_FIELDS,
    editableFields: ['mic_preference', 'presentation_style', 'has_slides', 'needs_clicker', 'uses_stage_props', 'stage_props_details'],
  },

  // NOScar Nest — Accommodation / Hosting at the Nest
  noscar_nest: {
    sectionTitle: 'Papa Nest Briefings',
    description: 'Accommodation preferences and entourage details for each Papa',
    viewFields: NOSCAR_NEST_FIELDS,
    editableFields: [],
  },
  head_noscar_nest: {
    sectionTitle: 'Papa Nest Briefings',
    description: 'Accommodation preferences and entourage details for each Papa',
    viewFields: NOSCAR_NEST_FIELDS,
    editableFields: ['accommodation_preferences', 'accommodations', 'entourage_size', 'special_requirements'],
  },

  // November (Den) — food, dietary, and guest-experience needs at the Den.
  noscar_den: {
    sectionTitle: 'November (Den) Guest Briefing',
    description: 'Food, dietary and guest-experience needs for each Papa at the Den',
    viewFields: NOSCAR_DEN_FIELDS,
    editableFields: [],
  },
  head_noscar_den: {
    sectionTitle: 'November (Den) Guest Briefing',
    description: 'Food, dietary and guest-experience needs for each Papa at the Den',
    viewFields: NOSCAR_DEN_FIELDS,
    editableFields: ['food_preferences', 'dietary_restrictions', 'needs_water_on_stage', 'water_temperature', 'needs_face_towels'],
  },

  // November Oscar — sees both nest + den fields (read-only)
  november_oscar: {
    sectionTitle: 'Papa NOScar Briefings',
    description: 'Full hospitality & accommodation briefing for each Papa',
    viewFields: [...NOSCAR_NEST_FIELDS, ...NOSCAR_DEN_FIELDS],
    editableFields: [],
  },

  // Victor Oscar — Theatre / Venue
  victor_oscar: {
    sectionTitle: 'Papa Venue Briefings',
    description: 'Stage and venue requirements for each Papa',
    viewFields: VICTOR_FIELDS,
    editableFields: [],
  },
  head_victor_oscar: {
    sectionTitle: 'Papa Venue Briefings',
    description: 'Stage and venue requirements for each Papa',
    viewFields: VICTOR_FIELDS,
    editableFields: ['speaking_schedule', 'mic_preference', 'has_slides', 'needs_clicker', 'uses_stage_props', 'stage_props_details', 'needs_water_on_stage', 'needs_face_towels'],
  },

  // Alpha Oscar — Airport / Eagle Square
  alpha_oscar: {
    sectionTitle: 'Papa Arrival Briefings',
    description: 'Flight details and airport logistics for each Papa',
    viewFields: ALPHA_FIELDS,
    editableFields: [],
    showsPassport: true,
  },
  head_alpha_oscar: {
    sectionTitle: 'Papa Arrival Briefings',
    description: 'Flight details and airport logistics for each Papa',
    viewFields: ALPHA_FIELDS,
    editableFields: ['flight_number', 'airline', 'flight_provider', 'flight_arrival_time', 'flight_departure_time'],
    showsPassport: true,
  },

  // Delta Oscar — Transport
  delta_oscar: {
    sectionTitle: 'Papa Transport Briefings',
    description: 'Entourage and transport details for each Papa',
    viewFields: DELTA_FIELDS,
    editableFields: [],
  },
  // Tango Oscar — same as delta but read-only
  tango_oscar: {
    sectionTitle: 'Papa Transport Briefings',
    description: 'Entourage and transport details for each Papa',
    viewFields: DELTA_FIELDS,
    editableFields: [],
  },
  head_tango_oscar: {
    sectionTitle: 'Papa Transport Briefings',
    description: 'Entourage and transport details for each Papa',
    viewFields: DELTA_FIELDS,
    editableFields: [],
  },
}

/** Returns field config for a role, or null if this role has no briefing */
export function getBriefingConfig(role: string): RoleBriefingConfig | null {
  return ROLE_BRIEFING_CONFIG[role] ?? null
}

/** True if this role can edit any Papa fields */
export function canEditBriefing(role: string): boolean {
  return (ROLE_BRIEFING_CONFIG[role]?.editableFields?.length ?? 0) > 0
}

/** Returns the set of field keys that admins / non-Oscar roles should not override via this API */
export const ALL_OSCAR_EDITABLE_FIELDS = new Set(
  Object.values(ROLE_BRIEFING_CONFIG).flatMap(c => c.editableFields)
)
