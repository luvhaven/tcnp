/**
 * PostHog error tracking: the parts shared by the browser and the server.
 *
 * PostHog runs alongside Sentry and only receives errors: no page views, no
 * clicks, no screen recordings. This file has no imports so the tests can run
 * it directly.
 */

/** PostHog's EU servers, next to the Supabase project in Ireland. */
export const POSTHOG_DEFAULT_HOST = 'https://eu.i.posthog.com'

/** Properties PostHog fills with page addresses, which can carry sign-in tokens. */
export const POSTHOG_URL_PROPERTIES = ['$current_url', '$referrer', '$initial_referrer', '$pathname']

/** The project key, or undefined (PostHog then stays off: no code loads, nothing is sent). */
export function resolvePostHogKey(value: string | undefined): string | undefined {
  const key = value?.trim()
  return key ? key : undefined
}

/** The ingestion origin. Anything unparseable falls back to the EU host. */
export function resolvePostHogHost(value: string | undefined): string {
  const raw = value?.trim()
  if (!raw) return POSTHOG_DEFAULT_HOST
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url.origin : POSTHOG_DEFAULT_HOST
  } catch {
    return POSTHOG_DEFAULT_HOST
  }
}

/**
 * Turns the context the app already passes to Sentry.captureException
 * ({ tags, extra, level, contexts }) into flat PostHog event properties.
 */
export function captureContextToProperties(context: unknown): Record<string, unknown> {
  if (!context || typeof context !== 'object') return {}
  const { tags, extra, level, contexts } = context as {
    tags?: unknown; extra?: unknown; level?: unknown; contexts?: unknown
  }
  const properties: Record<string, unknown> = {}
  if (tags && typeof tags === 'object') Object.assign(properties, tags)
  if (extra && typeof extra === 'object') {
    for (const [key, value] of Object.entries(extra)) {
      properties[key in properties ? `extra_${key}` : key] = value
    }
  }
  if (contexts && typeof contexts === 'object') properties.contexts = contexts
  if (typeof level === 'string') properties.level = level
  return properties
}

/** A short, stable label for an error, used for de-duplication and ignore rules. */
export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const name = 'name' in error && typeof error.name === 'string' ? `${error.name}: ` : ''
    return `${name}${String((error as { message: unknown }).message)}`
  }
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)?.slice(0, 200) ?? String(error)
  } catch {
    return String(error)
  }
}

/**
 * Caps what one open app (or one server instance) can send, so a crash loop
 * on many phones cannot use up the free allowance: the same error at most
 * `perMessage` times a minute, and `total` errors in all.
 */
export function createErrorBudget({
  total = 50,
  perMessage = 5,
  windowMs = 60_000,
  now = () => Date.now(),
}: { total?: number; perMessage?: number; windowMs?: number; now?: () => number } = {}) {
  let used = 0
  const recent = new Map<string, number[]>()
  return (message: string): boolean => {
    if (used >= total) return false
    const time = now()
    const times = (recent.get(message) ?? []).filter(at => time - at < windowMs)
    if (times.length >= perMessage) {
      recent.set(message, times)
      return false
    }
    times.push(time)
    recent.set(message, times)
    if (recent.size > 200) recent.delete(recent.keys().next().value as string)
    used += 1
    return true
  }
}

/** Redacts sign-in tokens from the page-address properties PostHog adds. */
export function scrubUrlProperties(
  properties: Record<string, unknown> | undefined,
  redact: (url: string) => string,
): void {
  if (!properties) return
  for (const key of POSTHOG_URL_PROPERTIES) {
    const value = properties[key]
    if (typeof value === 'string') properties[key] = redact(value)
  }
}
