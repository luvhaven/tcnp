/**
 * Session replay on its own, so `import()` of this file downloads the recorder
 * (about 40 KB) separately. Importing '@sentry/nextjs' that way instead would
 * bring the whole SDK a second time.
 */
export { replayIntegration } from '@sentry/nextjs'
