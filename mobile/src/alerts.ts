import { Linking, PermissionsAndroid, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'

/**
 * TCNP's alerts as the phone's own notifications, also with the app closed.
 *
 * A web view has no push, so the app has its own (modules/tcnp-push). It gets a
 * push address from Google's push service with TCNP's own key, the way Chrome
 * does, and the page saves that address like any browser's. From then on the
 * server needs to know nothing about the app.
 *
 * Android only: on iPhone officers use the Home Screen app, which has push.
 */
export type PushDevice = { endpoint: string; keys: { p256dh: string; auth: string } }
export type OpenedAlert = { id: string; url: string }
export type AlertPermission = 'granted' | 'denied' | 'undetermined'

type Listening = { remove(): void }
type PushModule = {
  addListener(event: 'opened', listener: () => void): Listening
  addListener(event: 'arrived', listener: (event: { id: string }) => void): Listening
  allowed(): boolean
  prepare(): void
  current(): PushDevice | null
  subscribe(serverKey: string): Promise<PushDevice>
  unsubscribe(): Promise<void>
  setOwner(userId: string | null): void
  setQuiet(quiet: boolean): void
  setListening(listening: boolean): void
  close(tags: string[]): void
  closeAll(): void
  takeOpened(): OpenedAlert | null
}

const push = Platform.OS === 'android' ? requireOptionalNativeModule<PushModule>('TcnpPush') : null
export const ALERTS_SUPPORTED = push !== null

function need(): PushModule {
  if (!push) throw new Error('This version of the TCNP app does not support that yet. Please update the app.')
  return push
}

let refused = false
/** From Android 13 the phone asks; before that, TCNP is allowed unless switched off in Settings. */
const canAsk = () => Platform.OS === 'android' && Platform.Version >= 33 && !refused

export function getAlertPermission(): AlertPermission {
  return need().allowed() ? 'granted' : canAsk() ? 'undetermined' : 'denied'
}

/** Asks the phone; once it no longer asks, opens TCNP's page in its Settings. */
export async function enableAlerts(): Promise<AlertPermission> {
  const native = need()
  native.prepare()
  if (native.allowed()) return 'granted'
  if (canAsk()) {
    const answer = await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS')
    if (native.allowed()) return 'granted'
    if (answer === 'denied') return 'undetermined'
    refused = true
  }
  await Linking.openSettings().catch(() => undefined)
  return 'denied'
}

export const currentDevice = () => need().current()
export async function subscribe(serverKey: unknown): Promise<PushDevice> {
  const native = need()
  if (typeof serverKey !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(serverKey)) throw new Error('Incomplete request.')
  native.prepare()
  try { return await native.subscribe(serverKey) }
  catch { throw new Error('This phone could not register for notifications. Check your connection and that Google Play services is up to date, then try again.') }
}
export async function unsubscribe() {
  const native = need()
  await native.unsubscribe()
  native.closeAll()
}

/** Whose alerts this phone shows, and whether it stays silent. */
export function setAlertOptions(options: { owner?: unknown; quiet?: unknown }) {
  if (options.owner === null || typeof options.owner === 'string') need().setOwner(options.owner)
  if (typeof options.quiet === 'boolean') need().setQuiet(options.quiet)
}

/** Whether a signed-in page is up to show and sound what arrives in front. Without one the phone does. */
export const setPageListening = (listening: boolean) => push?.setListening(listening)

/** Takes alerts out of the phone's tray once they were dealt with in TCNP. */
export function closeAlerts(tags: unknown) {
  if (Array.isArray(tags)) push?.close(tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 200))
}

export const takeOpenedAlert = () => push?.takeOpened() ?? null

/** An alert was tapped, or arrived while TCNP is in front. */
export function subscribeToAlerts(on: { opened(): void; arrived(id: string): void }) {
  if (!push) return () => {}
  const subscriptions = [push.addListener('opened', on.opened), push.addListener('arrived', ({ id }) => on.arrived(id))]
  return () => subscriptions.forEach(subscription => subscription.remove())
}
