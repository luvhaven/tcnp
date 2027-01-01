import { isNativeShell, requestNative } from '@/lib/native-shell'

/**
 * Saves an export (CSV, Excel, PDF, JSON) for the officer.
 *
 * In a browser this is an ordinary download. Inside the phone app a download
 * goes nowhere, so the file is handed to the app, which opens the phone's
 * share sheet (save to Files or Drive, or send it on). Resolves once the file
 * has been handed over; rejects with a message fit to show the officer.
 */
export async function saveFile(blob: Blob, filename: string): Promise<void> {
  if (isNativeShell()) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error('The file could not be prepared. Please retry.'))
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
      reader.readAsDataURL(blob)
    })
    await requestNative('file:save', { name: filename, mime: blob.type.split(';')[0] || 'application/octet-stream', data }, 120_000)
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** The message to show when an export fails, whatever was thrown. */
export const saveFileError = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'The export could not be saved. Please retry.'

/** The phone app takes about 21 MB of file from a page and refuses the rest (mobile/src/files.ts). */
const NATIVE_FILE_LIMIT_BYTES = 20_000_000

/**
 * Safari opens a new tab only while the tap itself is being handled. Asking the
 * server for the link first ends that moment, and the tab is then blocked
 * without a word. Every browser on an iPhone or iPad is Safari underneath, and
 * an iPad calls itself a Mac.
 */
function opensTabsOnlyInTheTap(): boolean {
  const ua = navigator.userAgent || ''
  if (/iPad|iPhone|iPod/.test(ua)) return true
  if (!/Macintosh/.test(ua)) return false
  return (navigator.maxTouchPoints || 0) > 1 || (/Safari\//.test(ua) && !/Chrome\//.test(ua))
}

/**
 * Opens a stored document (a signed storage link).
 *
 * In most browsers it opens in a new tab. Two places cannot do that, so the
 * file is fetched here and saved instead:
 *  - inside the phone app a new tab means being thrown out to the phone's
 *    browser; the app's share sheet lets the officer open or save it. A file
 *    too large for the app does go to the phone's browser, which can take it.
 *  - Safari blocks the tab once the page has waited for the link.
 *
 * `inTap`: the link was already there and this is called straight from the tap,
 * so Safari allows the tab too (a large video is then not loaded into memory).
 */
export async function openStoredFile(url: string, filename: string, { inTap = false }: { inTap?: boolean } = {}): Promise<void> {
  const native = isNativeShell()
  if (!native && (inTap || !opensTabsOnlyInTheTap())) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error('The file could not be downloaded. Please retry.')
  // Asked before the file is read: the link lasts five minutes, and a large
  // download that the app then refuses would use most of it. The app hands any
  // address that is not TCNP's own to the phone's browser.
  if (native && Number(response.headers.get('content-length')) > NATIVE_FILE_LIMIT_BYTES) {
    void response.body?.cancel().catch(() => undefined)
    window.location.assign(url)
    return
  }
  const blob = await response.blob()
  if (native && blob.size > NATIVE_FILE_LIMIT_BYTES) {
    window.location.assign(url)
    return
  }
  await saveFile(blob, filename)
}
