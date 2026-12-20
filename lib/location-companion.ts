/**
 * Background location for phones that cannot run the TCNP app.
 *
 * A web page (browser tab or Home Screen app) only gets the phone's location
 * while it is open on screen: no browser on iPhone or Android delivers it
 * with the phone locked, and nothing a page does changes that. TCNP's own
 * iPhone app would need a paid Apple developer account to install.
 *
 * So the officer pairs a free tracker app that is already in the App Store
 * and Play Store, Traccar Client, with TCNP. That app does the one thing the
 * web cannot: it keeps reading the location in the background and posts each
 * position to TCNP's server (app/api/location/track). Everything else, such
 * as who may be seen and the sharing switch, stays in TCNP.
 *
 * The details below were read from Traccar Client's source (v10.3, December
 * 2026): github.com/traccar/traccar-client and traccar-client-sdk.
 *
 * This file is used by both the server and the browser: no Node-only imports.
 */

/** Stored with the device token so the tracker app can be told apart. */
export const COMPANION_PLATFORM = 'traccar'

export const TRACKER_APP_NAME = 'Traccar Client'
export const TRACKER_APP_STORE_URL = 'https://apps.apple.com/app/traccar-client/id843156974'
export const TRACKER_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=org.traccar.client'

/** The address scheme Traccar Client registers on iPhone and Android. */
const TRACKER_SCHEME = 'org.traccar.client://'
/** Switches tracking on or off inside the tracker app. */
export const TRACKER_START_LINK = `${TRACKER_SCHEME}action/start`
export const TRACKER_STOP_LINK = `${TRACKER_SCHEME}action/stop`

/**
 * One tracker per officer. The id is stable, so connecting again (a new
 * phone, or a reinstall) retires the previous token instead of leaving two
 * phones able to report for the same officer.
 */
export function companionDeviceId(userId: string): string {
  return `companion-${userId}`
}

/**
 * How the tracker app is set up:
 *
 *   accuracy=high      GPS-grade positions without the extra sensor work of
 *                      the app's "highest" setting, which drains the battery.
 *   distance=0         Report on time, not on distance moved. The app ignores
 *                      the interval whenever a distance is set.
 *   interval=15        A position every 15 seconds, moving or not, so an
 *                      officer standing still is not mistaken for a dead phone.
 *   stop_detection     Off: with it on the app stops reading the location a
 *                      minute after the phone stops moving.
 *   buffer             Off: a position that cannot be sent is dropped, not
 *                      queued. A live map wants where the officer is now, not
 *                      a replay of the last half hour when signal returns.
 */
const TRACKER_SETTINGS: ReadonlyArray<[string, string]> = [
  ['accuracy', 'high'],
  ['distance', '0'],
  ['interval', '15'],
  ['stop_detection', 'false'],
  ['buffer', 'false'],
]

/**
 * The link that sets the tracker app up in one tap. The app asks the officer
 * to confirm, then stores the server address and this officer's token (the
 * app calls it the "device identifier" and sends it with every position).
 */
export function companionSetupLink(trackUrl: string, token: string): string {
  const query = new URLSearchParams([['url', trackUrl], ['id', token], ...TRACKER_SETTINGS])
  return `${TRACKER_SCHEME}?${query.toString()}`
}

const KNOTS_PER_METRE_PER_SECOND = 1.94384

export type TrackerUpload = {
  /** The officer's device token, or null when the request carries none. */
  token: string | null
  /** The position in the shape parseDeviceFix (lib/location-device-token) accepts, or null when there is none. */
  fix: Record<string, number | null> | null
}

const number = (value: string | null): number | null => {
  if (value === null || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Reads one upload from Traccar Client: a form post with
 * `id, lat, lon, timestamp, accuracy, altitude, speed, bearing, batt, charge`.
 * `timestamp` is in seconds and `speed` in knots; TCNP stores milliseconds
 * and metres per second. The app also sends "heartbeats" with no position.
 */
export function parseTrackerUpload(body: string): TrackerUpload {
  const form = new URLSearchParams(body)
  const token = form.get('id')?.trim() || null
  const latitude = number(form.get('lat')), longitude = number(form.get('lon'))
  if (latitude === null || longitude === null) return { token, fix: null }
  const speed = number(form.get('speed')), timestamp = number(form.get('timestamp'))
  return {
    token,
    fix: {
      latitude,
      longitude,
      accuracy: number(form.get('accuracy')),
      altitude: number(form.get('altitude')),
      heading: number(form.get('bearing')),
      speed: speed === null ? null : speed / KNOTS_PER_METRE_PER_SECOND,
      batteryLevel: number(form.get('batt')),
      recordedAt: timestamp === null ? null : timestamp * 1000,
    },
  }
}

export type CompanionStatus = {
  /** A tracker app holds a working token for this officer. */
  connected: boolean
  /** When a position from it last reached the map (ms since epoch), if ever. */
  lastSentAt: number | null
}
