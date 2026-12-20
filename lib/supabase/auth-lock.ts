/**
 * The lock Supabase Auth takes around every session read, with a limit on how
 * long it waits.
 *
 * The library's own lock waits for ever. A lock left behind by a frozen tab,
 * a suspended installed app or a crashed page (a known browser fault, most
 * often on iPhones) therefore stopped every later session read, and the app
 * sat on its loading screen until the phone was restarted. Here the wait is
 * bounded: after `waitMs` the lock is taken over, which is what newer versions
 * of the library do themselves.
 *
 * No imports, so tests can run it on its own.
 */

type LockManagerLike = {
  request: (name: string, options: Record<string, unknown>, callback: (lock: unknown) => Promise<unknown>) => Promise<unknown>
}

/** What the library looks for to tell "busy, try later" from a real failure. */
class AuthLockBusyError extends Error {
  isAcquireTimeout = true
  constructor(name: string) {
    super(`Acquiring the lock "${name}" immediately failed`)
    this.name = 'AuthLockBusyError'
  }
}

export const AUTH_LOCK_WAIT_MS = 10_000

export function createBoundedAuthLock(waitMs: number = AUTH_LOCK_WAIT_MS, manager?: LockManagerLike | null) {
  return async function boundedAuthLock<R>(name: string, acquireTimeout: number, fn: () => Promise<R>): Promise<R> {
    const locks = manager !== undefined
      ? manager
      : (typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: LockManagerLike }).locks : undefined)
    // Browsers without the Locks API (older iPhones) ran without a lock before too.
    if (!locks || typeof locks.request !== 'function') return fn()

    // "Only if it is free right now": the background token refresh asks this
    // way and simply skips a turn when the answer is no.
    if (acquireTimeout === 0) {
      return await locks.request(name, { mode: 'exclusive', ifAvailable: true }, async lock => {
        if (!lock) throw new AuthLockBusyError(name)
        return await fn()
      }) as R
    }

    // Once the work has started its own result is the answer, even if the
    // lock is later taken away from this page by another one.
    let started: Promise<R> | undefined
    const run = () => (started = fn())
    const limit = acquireTimeout > 0 ? Math.min(acquireTimeout, waitMs) : waitMs
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), limit)
    try {
      return await locks.request(name, { mode: 'exclusive', signal: controller.signal }, run) as R
    } catch (error) {
      if (started) return await started
      if (!controller.signal.aborted) throw error
    } finally {
      clearTimeout(timer)
    }

    // Whoever holds it has held it past the limit: take it over.
    try {
      return await locks.request(name, { mode: 'exclusive', steal: true }, run) as R
    } catch (error) {
      if (started) return await started
      // A browser that cannot take a lock over still must not hang.
      void error
      return await fn()
    }
  }
}
