/**
 * The signed-in officer's own profile, kept on the device between visits.
 *
 * Every page waits for "who am I and what is my role" before it reads its own
 * data. Remembering the last answer lets the app open straight into its pages
 * and read them at once; the profile is still read again in the background
 * and replaces this copy.
 *
 * It is used only when it belongs to the person the session cookie names, and
 * it is removed at sign-out. It never decides access: the server and the
 * database rules do that.
 *
 * No imports, so tests can run it on its own.
 */

const KEY = 'tcnp:current-user:v1'

type Remembered = { id: string } & Record<string, unknown>

const fromBase64Url = (text: string) => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')
  return decodeURIComponent(Array.from(atob(padded), char => '%' + char.charCodeAt(0).toString(16).padStart(2, '0')).join(''))
}

/** The user id in the Supabase session cookie, or null when it cannot be read. */
export function sessionCookieUserId(cookieText: string): string | null {
  try {
    const parts = new Map<string, string>()
    for (const piece of cookieText.split(';')) {
      const at = piece.indexOf('=')
      if (at < 0) continue
      const name = piece.slice(0, at).trim()
      const match = /^sb-[a-z0-9]+-auth-token(?:\.(\d+))?$/i.exec(name)
      if (match) parts.set(match[1] ?? '', decodeURIComponent(piece.slice(at + 1).trim()))
    }
    if (!parts.size) return null
    // A large session is split into numbered pieces.
    let value = parts.get('') ?? ''
    if (!value) for (let index = 0; parts.has(String(index)); index += 1) value += parts.get(String(index))
    if (!value) return null
    const session = JSON.parse(value.startsWith('base64-') ? fromBase64Url(value.slice(7)) : value)
    const id = session?.user?.id
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}

/** The remembered profile, only if it is the signed-in person's. */
export function readRememberedUser<T extends Remembered = Remembered>(): T | undefined {
  try {
    if (typeof window === 'undefined') return undefined
    const text = window.localStorage.getItem(KEY)
    if (!text) return undefined
    const saved = JSON.parse(text)
    if (!saved || typeof saved !== 'object' || typeof saved.id !== 'string') return undefined
    return sessionCookieUserId(document.cookie) === saved.id ? saved as T : undefined
  } catch {
    return undefined
  }
}

export function rememberUser(user: Remembered | null) {
  try {
    if (typeof window === 'undefined') return
    if (user) window.localStorage.setItem(KEY, JSON.stringify(user))
    else window.localStorage.removeItem(KEY)
  } catch { /* Storage may be full or disabled; the app works without it. */ }
}

export function forgetRememberedUser() {
  rememberUser(null)
}

export function rememberedUserId(): string | null {
  try {
    if (typeof window === 'undefined') return null
    const saved = JSON.parse(window.localStorage.getItem(KEY) || 'null')
    return saved && typeof saved.id === 'string' ? saved.id : null
  } catch {
    return null
  }
}
