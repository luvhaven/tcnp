/**
 * The one password rule, for every form and route that sets a password. It was
 * 6 characters in some places and 8 in others, so an officer met a new rule
 * later on. Passwords already in use keep working; sign-in never checks this.
 *
 * 72 is the longest password the sign-in service reads in full.
 */
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 72
export const PASSWORD_HINT = `At least ${PASSWORD_MIN} characters`

/** What is wrong with a new password, in words for the officer, or null. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters`
  if (password.length > PASSWORD_MAX) return `Password must be at most ${PASSWORD_MAX} characters`
  return null
}
