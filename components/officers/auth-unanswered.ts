/**
 * True when `getUser()` got no answer (a dropped or slow request, or the auth
 * server failing). A missing or refused session is an answer: signed out.
 */
export function authUnanswered(user: unknown, error: { name?: string; status?: number } | null): boolean {
  if (user || !error || error.name === 'AuthSessionMissingError') return false
  return !error.status || error.status >= 500
}
