/**
 * One "who is signed in?" request shared by everything that asks.
 *
 * `auth.getUser()` is a request to the sign-in server, and the library runs
 * them one at a time. Opening the dashboard asked seventeen times (the layout,
 * the bell, the badge, the tracker, each panel …), so the page waited for
 * seventeen round trips in a row before its real data was read: several
 * seconds on a phone. Every caller now shares the one request in flight, and
 * its answer is kept for a short while.
 *
 * Only a successful answer is kept, and it is dropped the moment the person
 * signs in, signs out or changes their account.
 *
 * No imports, so tests can run it on its own.
 */

type AuthLike = {
  getUser: (jwt?: string) => Promise<any>
  onAuthStateChange: (callback: (event: string) => void) => unknown
}

export const IDENTITY_KEEP_MS = 30_000

export function shareIdentityChecks(auth: AuthLike, keepMs: number = IDENTITY_KEEP_MS, now: () => number = Date.now) {
  const ask = auth.getUser.bind(auth)
  let shared: { at: number; answer: Promise<any> } | null = null

  auth.getUser = (jwt?: string) => {
    // Checking a specific token is a different question.
    if (jwt) return ask(jwt)
    if (shared && now() - shared.at < keepMs) return shared.answer
    const entry = { at: now(), answer: ask() }
    shared = entry
    const drop = () => { if (shared === entry) shared = null }
    entry.answer.then(result => { if (!result || result.error || !result.data?.user) drop() }, drop)
    return entry.answer
  }

  // A restored session and a renewed token are the same person as before.
  auth.onAuthStateChange(event => {
    if (event !== 'INITIAL_SESSION' && event !== 'TOKEN_REFRESHED') shared = null
  })
}
