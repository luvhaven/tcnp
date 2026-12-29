/**
 * Virus scan for uploaded documents. The scanner is a separate service (the
 * scanner folder), because ClamAV cannot run inside a Vercel function.
 *
 * DOCUMENT_SCAN_MODE:
 *   off (or unset)  Not scanning. A document that passed the content check is
 *                   treated as clean.
 *   required        A document must be found clean before it can be sent.
 *                   Needs DOCUMENT_SCAN_URL and DOCUMENT_SCAN_TOKEN.
 */
import { reportServerError } from '@/lib/monitoring/report-server-error'

/** `unavailable` means no answer. It is never treated as clean. */
export type ScanVerdict = 'clean' | 'infected' | 'unavailable'

/** Under the 60 seconds the verify route may take. */
const SCAN_TIMEOUT_MS = 45_000

export async function scanDocument(bytes: Buffer): Promise<ScanVerdict> {
  const mode = process.env.DOCUMENT_SCAN_MODE?.trim().toLowerCase()
  if (!mode || mode === 'off') return 'clean'
  // Any other value, including a typo, means scanning is required.
  try {
    const token = process.env.DOCUMENT_SCAN_TOKEN?.trim()
    const url = new URL(process.env.DOCUMENT_SCAN_URL?.trim() || 'missing:')
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    if (!token || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) {
      throw new Error('Set DOCUMENT_SCAN_URL (https) and DOCUMENT_SCAN_TOKEN')
    }
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(bytes),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(SCAN_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`The document scanner answered ${response.status}`)
    const status = (await response.json())?.status
    if (status === 'clean' || status === 'infected') return status
    throw new Error('The document scanner gave an unknown answer')
  } catch (error) {
    reportServerError(error, { tags: { feature: 'documents', stage: 'scan' } })
    return 'unavailable'
  }
}
