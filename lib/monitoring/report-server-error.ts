/**
 * Reports a handled server error to every error tracker (Sentry and PostHog).
 * For Route Handlers and Server Functions on the Node.js runtime.
 *
 * PostHog is sent after the response has gone (next/server `after`), so the
 * officer never waits for it.
 */
import * as Sentry from '@sentry/nextjs'
import { after } from 'next/server'

import { capturePostHogServerError } from './posthog-server'

type CaptureContext = Parameters<typeof Sentry.captureException>[1]

export function reportServerError(error: unknown, context?: CaptureContext): void {
  Sentry.captureException(error, context)
  try {
    after(() => capturePostHogServerError(error, context))
  } catch {
    // Outside a request (after() unavailable): send without waiting.
    void capturePostHogServerError(error, context)
  }
}
