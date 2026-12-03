/**
 * Browser errors to PostHog, alongside Sentry.
 *
 * Errors only: no page views, clicks, screen recordings, surveys or feature
 * flags, and no cookies (memory-only storage).
 *
 * PostHog's code (about 133 KB compressed) is downloaded only when the first
 * error happens, so a phone that never hits an error never downloads it and
 * the first screen is never slowed. The error is held meanwhile and sent once
 * PostHog has loaded. It never fetches extra scripts from PostHog, and it
 * sends directly to PostHog, not through Vercel.
 *
 * Without NEXT_PUBLIC_POSTHOG_KEY nothing loads and nothing is sent.
 */
import type { PostHog } from 'posthog-js/dist/module.slim.no-external'

import {
  captureContextToProperties,
  createErrorBudget,
  errorMessage,
  resolvePostHogHost,
  resolvePostHogKey,
  scrubUrlProperties,
} from './posthog-shared'
import { matchesIgnoredError, redactUrl, resolveEnvironment, resolveRelease } from './sentry-shared'

const KEY = resolvePostHogKey(process.env.NEXT_PUBLIC_POSTHOG_KEY)
const HOST = resolvePostHogHost(process.env.NEXT_PUBLIC_POSTHOG_HOST)
const MAX_HELD = 20

let client: PostHog | null = null
let loading: Promise<void> | null = null
let held: Array<{ error: unknown; properties: Record<string, unknown> }> = []
let started = false
let officer: Record<string, unknown> = {}
const withinBudget = createErrorBudget()

function send(error: unknown, properties: Record<string, unknown>) {
  try {
    client?.captureException(error, properties)
  } catch {
    // Reporting must never break the app.
  }
}

/** Sends one error to PostHog, loading PostHog first if this is the first error. */
export function capturePostHogError(error: unknown, context?: unknown): void {
  if (!KEY || typeof window === 'undefined') return
  const message = errorMessage(error)
  if (matchesIgnoredError(message) || !withinBudget(message)) return
  const properties = {
    ...captureContextToProperties(context),
    ...officer,
    environment: resolveEnvironment(),
    release: resolveRelease(),
  }
  if (client) {
    send(error, properties)
    return
  }
  if (held.length < MAX_HELD) held.push({ error, properties })
  loading ??= load()
}

/** Who was signed in when an error happened: ids and unit only, never names or contact details. */
export function setPostHogOfficer(info: { id: string; role?: string | null; unit?: string | null; team?: string | null } | null): void {
  officer = info
    ? { officer_id: info.id, role: info.role ?? 'unknown', unit: info.unit ?? 'unassigned', team: info.team ?? 'unassigned' }
    : {}
}

async function load() {
  try {
    const [{ posthog }, { ErrorTrackingExtensions }] = await Promise.all([
      import('posthog-js/dist/module.slim.no-external'),
      import('posthog-js/dist/extension-bundles'),
    ])
    posthog.init(KEY as string, {
      api_host: HOST,
      // Error tracking only; everything else stays off and is not even loaded.
      __extensionClasses: { ...ErrorTrackingExtensions },
      capture_exceptions: false, // the app forwards errors itself (see below), so none are counted twice
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_performance: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true, // no feature-flag request
      person_profiles: 'never',
      persistence: 'memory', // no cookies or local storage
      save_referrer: false,
      mask_personal_data_properties: true,
      before_send: (event) => {
        scrubUrlProperties(event?.properties, redactUrl)
        return event
      },
    })
    client = posthog
    const waiting = held
    held = []
    for (const item of waiting) send(item.error, item.properties)
  } catch {
    // PostHog unavailable (blocked, offline): Sentry still reports. Try
    // again on the next error.
    loading = null
  }
}

/**
 * Called once from instrumentation-client.ts: listens for uncaught errors
 * from the start. Costs two event listeners; nothing is downloaded here.
 */
export function startPostHog(): void {
  if (!KEY || started || typeof window === 'undefined') return
  started = true

  window.addEventListener('error', (event) => {
    const error = event.error ?? event.message
    if (error) capturePostHogError(error, { tags: { mechanism: 'window.onerror' } })
  })
  window.addEventListener('unhandledrejection', (event) => {
    capturePostHogError(event.reason, { tags: { mechanism: 'unhandledrejection' } })
  })
}
