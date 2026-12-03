/**
 * Reports a handled browser error to every error tracker (Sentry and PostHog).
 * Takes the same context as Sentry.captureException ({ tags, extra, level }).
 * Use reportServerError in Route Handlers.
 */
import * as Sentry from '@sentry/nextjs'

import { capturePostHogError } from './posthog-browser'

type CaptureContext = Parameters<typeof Sentry.captureException>[1]

export function reportError(error: unknown, context?: CaptureContext): void {
  Sentry.captureException(error, context)
  capturePostHogError(error, context)
}
