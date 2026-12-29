/**
 * The officer's text size for this device: a percentage of the normal size.
 *
 * It is the root font size, and the app is laid out in rem, so buttons, rows
 * and icons grow with their words and nothing is cut off. globals.css reads the
 * --text-size variable; postcss.config.mjs makes sizes written in px follow too.
 *
 * It stops at 130%: a 360px phone then has the room of a 277px one, and beyond
 * that names and buttons no longer fit beside each other. Above 100% the page is
 * marked data-large-text, which switches on the large-text: classes that let a
 * tight row wrap (tailwind.config.ts).
 */
export const TEXT_SIZES = [90, 100, 110, 120, 130] as const
export type TextSize = (typeof TEXT_SIZES)[number]
export const DEFAULT_TEXT_SIZE: TextSize = 100
export const TEXT_SIZE_KEY = 'tcnp-text-size'
const CHANGE_EVENT = 'tcnp-text-size-change'

export function normalizeTextSize(value: unknown): TextSize {
  return TEXT_SIZES.find(size => String(size) === String(value)) ?? DEFAULT_TEXT_SIZE
}

/** The next size up or down, or the same one at either end. */
export function stepTextSize(size: TextSize, step: 1 | -1): TextSize {
  return TEXT_SIZES[TEXT_SIZES.indexOf(size) + step] ?? size
}

// Set only when the device refuses to store the choice; it then lasts until the page closes.
let unsaved: TextSize | null = null

export function readTextSize(): TextSize {
  if (unsaved !== null) return unsaved
  try { return normalizeTextSize(localStorage.getItem(TEXT_SIZE_KEY)) } catch { return DEFAULT_TEXT_SIZE }
}

/** Puts a size on the page. TEXT_SIZE_BOOTSTRAP_SCRIPT does the same before first paint. */
export function applyTextSize(size: TextSize) {
  const root = document.documentElement
  root.style.setProperty('--text-size', `${size}%`)
  root.toggleAttribute('data-large-text', size > DEFAULT_TEXT_SIZE)
}

export function setTextSize(next: TextSize) {
  const size = normalizeTextSize(next)
  try { localStorage.setItem(TEXT_SIZE_KEY, String(size)); unsaved = null } catch { unsaved = size }
  // Everything resizes at once. Left to animate, the menu and cards would drift
  // for a moment after every step, under the finger on the slider.
  const root = document.documentElement
  root.toggleAttribute('data-text-resizing', true)
  applyTextSize(size)
  void root.offsetWidth // lay the page out now, while nothing animates
  root.toggleAttribute('data-text-resizing', false)
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function subscribeTextSize(notify: () => void) {
  const storage = (event: StorageEvent) => { if (event.key === TEXT_SIZE_KEY || event.key === null) { unsaved = null; notify() } }
  window.addEventListener('storage', storage)
  window.addEventListener(CHANGE_EVENT, notify)
  return () => { window.removeEventListener('storage', storage); window.removeEventListener(CHANGE_EVENT, notify) }
}

// Applies the saved size before first paint, so the page never jumps, and again
// when it is changed in another tab.
export const TEXT_SIZE_BOOTSTRAP_SCRIPT = `(()=>{var k='${TEXT_SIZE_KEY}',a=function(){try{var s=localStorage.getItem(k),r=document.documentElement;if(${JSON.stringify(TEXT_SIZES.map(String))}.indexOf(s)<0)s='${DEFAULT_TEXT_SIZE}';r.style.setProperty('--text-size',s+'%');r.toggleAttribute('data-large-text',s>${DEFAULT_TEXT_SIZE})}catch(e){}};a();window.addEventListener('storage',function(e){if(e.key===k||e.key===null)a()})})()`
