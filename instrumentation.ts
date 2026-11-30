/**
 * Server-side observability entry point.
 *
 * `register()` runs once per server instance before any request is handled;
 * `onRequestError` receives every error Next.js catches while rendering a
 * Server Component, running a Server Action or serving a Route Handler.
 */
import * as Sentry from '@sentry/nextjs'
import type { Instrumentation } from 'next'

import { isNextNavigationSignal } from '@/lib/monitoring/sentry-shared'

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config')
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config')
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  // redirect() / notFound() surface here as thrown errors with a digest.
  if (isNextNavigationSignal(error)) return

  Sentry.captureRequestError(error, request, context)

  // PostHog alongside Sentry (Node.js runtime only; no key, no-op). Next.js
  // asks for async work here to be awaited; it gives up after 3 seconds.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { capturePostHogServerError } = await import('@/lib/monitoring/posthog-server')
    await capturePostHogServerError(error, {
      tags: { route: context.routePath, route_type: context.routeType, method: request.method },
    })
  }
}
