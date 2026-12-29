/**
 * Pure helpers behind the per-Papa meal ordering screen (#73).
 *
 * The ordering component is a phone-in-hand interface used standing in front of
 * a Papa, so everything that can be decided without the network lives here and
 * is tested directly — the component is left holding only state and markup.
 */

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snacks' | 'all_day'

export const MEAL_TYPES: { value: MealType; label: string }[] = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snacks', label: 'Snacks' },
  { value: 'all_day', label: 'All day' },
]

export type OrderStatus = 'draft' | 'submitted' | 'fulfilled' | 'cancelled'

export type PapaMealOrder = {
  id: string
  program_id: string | null
  papa_id: string
  menu_id: string | null
  order_date: string
  meal_type: string
  selected_items: unknown
  note: string | null
  status: string
  taken_by: string | null
  taken_at: string | null
}

/** Shown to officers. `submitted` is an order they confirmed; the app does not contact the vendor. */
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  draft: 'Draft',
  submitted: 'Confirmed',
  fulfilled: 'Served',
  cancelled: 'Cancelled',
}

export type MenuForSlot = {
  id: string
  program_id: string | null
  menu_date: string
  meal_type: string
  title: string
  items: unknown
  vendors?: { id: string; name: string; is_active: boolean } | null
}

export type OrderablePapa = {
  id: string
  full_name?: string | null
  title?: string | null
  program_id?: string | null
  dietary_restrictions?: string | null
  food_preferences?: string | null
  special_requirements?: string | null
}

/**
 * The dish names on an order are a SNAPSHOT, never indexes into
 * program_menus.items — officers reorder and rewrite that array freely, so a
 * positional reference would silently re-point an old order at a different dish.
 * Rows written before this shape settled, or by hand, may still be anything;
 * coerce rather than throw, because a malformed row must not block the floor
 * from re-taking the order.
 */
export function normalizeSelectedItems(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const labels = value
    .map(entry => {
      if (typeof entry === 'string') return entry.trim()
      if (entry && typeof entry === 'object' && typeof (entry as any).label === 'string') {
        return (entry as any).label.trim()
      }
      return ''
    })
    .filter(Boolean)
  return Array.from(new Set(labels))
}

/**
 * The menus one Papa may order from: his programme's own, then the general ones
 * (no programme). With every programme on screen the menus used to be pooled,
 * so a Papa was offered dishes from a programme he is not on.
 */
export function menusForProgramme(menus: MenuForSlot[], programId: string | null | undefined): MenuForSlot[] {
  return [
    ...menus.filter(menu => menu.program_id && menu.program_id === programId),
    ...menus.filter(menu => !menu.program_id),
  ]
}

/** Dishes on an order that the menu no longer offers. They are still ordered, so they must be shown. */
export function offMenuItems(ordered: string[], available: string[]): string[] {
  return ordered.filter(label => !available.includes(label))
}

/** Dish names a Papa can be offered for one date and meal, de-duplicated across menus. */
export function menuItemsForSlot(menus: MenuForSlot[], date: string, mealType: string): string[] {
  const seen = new Set<string>()
  for (const menu of menus) {
    if (menu.menu_date !== date) continue
    // 'all_day' menus are on offer at every sitting, and a Papa ordering an
    // all_day meal may pick from any of that day's menus.
    if (menu.meal_type !== mealType && menu.meal_type !== 'all_day' && mealType !== 'all_day') continue
    for (const label of normalizeSelectedItems(menu.items)) seen.add(label)
  }
  return Array.from(seen)
}

/** The menu an order should be attributed to: the exact meal match wins over an all-day menu. */
export function menuForSlot(menus: MenuForSlot[], date: string, mealType: string): MenuForSlot | null {
  const sameDay = menus.filter(menu => menu.menu_date === date)
  return (
    sameDay.find(menu => menu.meal_type === mealType) ??
    sameDay.find(menu => menu.meal_type === 'all_day') ??
    null
  )
}

export function toggleItem(selected: string[], label: string): string[] {
  return selected.includes(label) ? selected.filter(item => item !== label) : [...selected, label]
}

/**
 * One order per Papa per meal per day, matching the unique index. Reopening a
 * Papa must show the order already taken rather than starting a second one.
 */
export function orderKey(papaId: string, date: string, mealType: string): string {
  return `${papaId}|${date}|${mealType}`
}

export function findExistingOrder(
  orders: PapaMealOrder[],
  papaId: string,
  date: string,
  mealType: string
): PapaMealOrder | null {
  const key = orderKey(papaId, date, mealType)
  return orders.find(order => orderKey(order.papa_id, order.order_date, order.meal_type) === key) ?? null
}

export const NO_DIETARY_NOTE = 'No dietary restriction recorded'

/**
 * What the officer must be able to read without leaving the ordering screen.
 * The Nest arrivals card uses this too, so the two never disagree. A
 * restriction does not hide the preferences: both are needed to order well.
 */
export function dietaryNotes(papa: Pick<OrderablePapa, 'dietary_restrictions' | 'food_preferences'> | null | undefined): string {
  const restrictions = papa?.dietary_restrictions?.trim()
  const preferences = papa?.food_preferences?.trim()
  return [restrictions, preferences && `Preferences: ${preferences}`].filter(Boolean).join('\n') || NO_DIETARY_NOTE
}

export function hasDietaryRestriction(papa: Pick<OrderablePapa, 'dietary_restrictions' | 'food_preferences'> | null | undefined): boolean {
  return dietaryNotes(papa) !== NO_DIETARY_NOTE
}

/** An allergy or dietary note the Den wrote about a Papa (den_guest_notes). */
export type DietaryDenNote = { papa_id: string; category: 'allergy' | 'dietary'; note: string }

/** One Papa's Den notes about food, allergies first. */
export function denDietaryNotes(notes: DietaryDenNote[], papaId: string): DietaryDenNote[] {
  return notes
    .filter(note => note.papa_id === papaId)
    .sort((a, b) => Number(b.category === 'allergy') - Number(a.category === 'allergy'))
}

/**
 * Why the Den's food notes for this Papa may be missing, or null when they were
 * read. Without it, "No dietary restriction recorded" would be a guess.
 */
export function denNotesCaveat(state: { readable: boolean; loaded: boolean; failed: boolean; shown: number }): string | null {
  // A note on screen proves this officer may read this Papa's notes.
  if (state.shown > 0) return null
  if (!state.readable) return 'Den allergy notes are not shown to you. Check with a Den officer.'
  if (state.loaded) return null
  return state.failed
    ? 'The Den allergy notes could not be loaded. Check with a Den officer.'
    : 'Still checking the Den allergy notes.'
}

export function papaDisplayName(papa: OrderablePapa | null | undefined): string {
  if (!papa) return 'Papa'
  return [papa.title, papa.full_name].filter(Boolean).join(' ') || 'Papa'
}

export type OrderDraft = {
  papaId: string
  programId: string | null
  menuId: string | null
  date: string
  mealType: string
  selectedItems: string[]
  note: string
  status: OrderStatus
  takenBy: string | null
}

/**
 * Build the row to write. Returned without an id: the caller upserts on
 * (papa_id, order_date, meal_type) so re-ordering updates the existing order
 * instead of tripping the unique index with a second row.
 */
export function buildOrderPayload(draft: OrderDraft) {
  const selected = normalizeSelectedItems(draft.selectedItems)
  if (selected.length === 0 && !draft.note.trim()) {
    // Written for the officer, so notifyError must show it as it is. This file
    // imports nothing, hence the flag rather than UserFacingError.
    throw Object.assign(new Error('Choose at least one item, or add a note about what the Papa asked for'), { userFacing: true })
  }
  return {
    papa_id: draft.papaId,
    program_id: draft.programId || null,
    menu_id: draft.menuId || null,
    order_date: draft.date,
    meal_type: draft.mealType,
    selected_items: selected,
    note: draft.note.trim() || null,
    status: draft.status,
    taken_by: draft.takenBy || null,
    taken_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

/** Progress line for the day: how many of the Papas on screen have an order taken. */
export function orderProgress(papas: OrderablePapa[], orders: PapaMealOrder[], date: string, mealType: string) {
  const taken = papas.filter(papa => {
    const order = findExistingOrder(orders, papa.id, date, mealType)
    return !!order && order.status !== 'cancelled'
  }).length
  return { taken, total: papas.length }
}

/** Confirmed orders for one meal: what the kitchen has to make, including plates already served. */
export function confirmedOrders(orders: PapaMealOrder[], date: string, mealType: string): PapaMealOrder[] {
  return orders.filter(order =>
    order.order_date === date && order.meal_type === mealType && (order.status === 'submitted' || order.status === 'fulfilled'))
}

/**
 * The meal's confirmed orders as plain text to send to the vendor: how many of
 * each dish, then who asked for what. Empty when nothing is confirmed.
 */
export function orderListText(options: {
  papas: OrderablePapa[]
  orders: PapaMealOrder[]
  date: string
  mealType: string
  heading?: string
}): string {
  const names = new Map(options.papas.map(papa => [papa.id, papaDisplayName(papa)]))
  // An order whose Papa is not on screen has no name to print, and "Papa: Rice"
  // would send the vendor a plate nobody can place.
  const rows = confirmedOrders(options.orders, options.date, options.mealType)
    .filter(order => names.has(order.papa_id))
    .map(order => ({ name: names.get(order.papa_id)!, items: normalizeSelectedItems(order.selected_items), note: order.note?.trim() }))
    .sort((a, b) => a.name.localeCompare(b.name))
  if (rows.length === 0) return ''

  const totals = new Map<string, number>()
  for (const row of rows) for (const item of row.items) totals.set(item, (totals.get(item) ?? 0) + 1)
  const meal = MEAL_TYPES.find(entry => entry.value === options.mealType)?.label ?? options.mealType

  return [
    [options.heading, `${meal}, ${options.date}`].filter(Boolean).join('\n'),
    totals.size > 0 && ['Totals', ...[...totals]
      .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
      .map(([item, count]) => `${count} x ${item}`)].join('\n'),
    ['Orders', ...rows.map(row => `${row.name}: ${row.items.join(', ') || 'see note'}${row.note ? ` (${row.note})` : ''}`)].join('\n'),
  ].filter(Boolean).join('\n\n')
}
