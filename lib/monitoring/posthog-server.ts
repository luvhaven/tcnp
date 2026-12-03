/**
 * Server errors to PostHog, alongside Sentry. Node.js runtime only.
 *
 * Sends only when an error happens, straight to PostHog, with a short
 * timeout so a slow PostHog can never hold up a response for long. Without
 * NEXT_PUBLIC_POSTHOG_KEY it does nothing.
 */
import { PostHog } from 'posthog-node'

import {
  captureContextToProperties,
  createErrorBudget,
  errorMessage,
  resolvePostHogHost,
  resolvePostHogKey,
} from './posthog-shared'
import { matchesIgnoredError, resolveEnvironment, resolveRelease } from './sentry-shared'

const KEY = resolvePostHogKey(process.env.NEXT_PUBLIC_POSTHOG_KEY)
const HOST = resolvePostHogHost(process.env.NEXT_PUBLIC_POSTHOG_HOST)

let client: PostHog | null = null
const withinBudget = createErrorBudget({ total: 200 })

function getClient(): PostHog | null {
  if (!KEY) return null
  client ??= new PostHog(KEY, {
    host: HOST,
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 3_000,
    fetchRetryCount: 1,
    disableGeoip: true,
    enableExceptionAutocapture: false,
  })
  return client
}

/** Sends one server error. Resolves (never rejects) once sent or given up. */
export async function capturePostHogServerError(error: unknown, context?: unknown): Promise<void> {
  const posthog = getClient()
  if (!posthog) return
  const message = errorMessage(error)
  if (matchesIgnoredError(message) || !withinBudget(message)) return
  try {
    await posthog.captureExceptionImmediate(error, {
      properties: {
        ...captureContextToProperties(context),
        environment: resolveEnvironment(),
        release: resolveRelease(),
        side: 'server',
      },
    })
  } catch {
    // Reporting must never break a response.
  }
}
