/**
 * How the Journeys page reads journeys. The server's first read and the page's
 * own reloads share these, so a refresh never shows different columns or rows
 * from the first paint.
 */
export const JOURNEY_LIST_SELECT = `
  *,
  papas!journeys_papa_id_fkey(title, full_name),
  cheetahs (call_sign, registration_number, driver_name, driver_phone),
  assigned_do:users!journeys_assigned_duty_officer_id_fkey (full_name),
  nests (name),
  eagle_squares (name, code),
  programs (name, status, end_date),
  journey_duty_officers (user_id, status)
`

/** Soft-deleted journeys are hidden, as in My Operations and Ops Monitor. */
export const NOT_DELETED_JOURNEYS = 'is_deleted.is.null,is_deleted.eq.false'

export const FINISHED_STATUSES = ['completed', 'cancelled'] as const
/** The same list as PostgREST's `in` operator wants it. */
export const FINISHED_STATUS_LIST = `(${FINISHED_STATUSES.join(',')})`

/**
 * Every unfinished journey is read in one go, so an old one that is still on
 * the road cannot sit behind "Load more". The bound only guards against a
 * runaway read; the page says so if it is ever reached.
 */
export const LIVE_JOURNEY_LIMIT = 300
export const FINISHED_PAGE_SIZE = 50

export const PLANNER_PAPA_COLUMNS = 'id, title, full_name, program_id'
export const PLANNER_CHEETAH_COLUMNS = 'id, call_sign, registration_number, papa_id, music_ministers_program_id'
export const PLANNER_PROGRAMME_COLUMNS = 'id, name, status, theatre_id, hop_user_id'
