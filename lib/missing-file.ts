/**
 * A page that could not download one of its own files. Usually the app was
 * updated while it was open, so the file it asks for is no longer there; a
 * dropped connection looks the same. Only a full reload can fix it: trying the
 * page again asks for the same file.
 */
const MISSING_FILE = [
  /loading (css )?chunk .+ failed/i, // webpack
  /dynamically imported module/i, // Chrome, Firefox
  /importing a module script failed/i, // Safari
]

/** `error` is whatever was thrown, which may not be an Error. */
export function isMissingFileError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { name, code, message } = error as { name?: unknown; code?: unknown; message?: unknown }
  return name === 'ChunkLoadError' || code === 'CSS_CHUNK_LOAD_FAILED'
    || (typeof message === 'string' && MISSING_FILE.some(pattern => pattern.test(message)))
}

const KEY = 'tcnp-missing-file-reload'
/** Reloading again this soon would only loop: the person decides instead. */
const ONCE_EVERY_MS = 5 * 60_000

type Page = Pick<Window, 'sessionStorage' | 'document' | 'navigator'>

/**
 * Whether the page may reload itself: there is a connection, nothing is open
 * that a reload would throw away, and it has not just done so.
 */
export function mayReloadItself(page: Page, now = Date.now()): boolean {
  if (page.navigator.onLine === false) return false
  if (page.document.querySelector('[role="dialog"], [role="alertdialog"]')) return false
  try {
    const last = Number(page.sessionStorage.getItem(KEY) ?? 0)
    return !(Math.abs(now - last) < ONCE_EVERY_MS)
  } catch { return false }
}

/** Notes the reload. False when that cannot be kept, since nothing would then stop a loop. */
export function noteReload(page: Page, now = Date.now()): boolean {
  try {
    page.sessionStorage.setItem(KEY, String(now))
    return page.sessionStorage.getItem(KEY) === String(now)
  } catch { return false }
}

export const reloadPage = () => window.location.reload()
