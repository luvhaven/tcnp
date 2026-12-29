import type L from 'leaflet'

/** What a pin on the live map shows now. `icon` is the icon's own HTML. */
export type PinView = { lat: number; lng: number; icon: string; popup: string }

type PinMarker = Pick<L.Marker, 'setLatLng' | 'setIcon' | 'getPopup'>

/**
 * Changes only what is different on a pin that is already on the map.
 *
 * The page redraws every few seconds to age the pins. Replacing every icon
 * each time made the map stutter on older phones and could take a pin away
 * from under the officer's finger. Changing the text of an open popup, or
 * moving its pin, also made Leaflet pull the map back to it after the officer
 * had dragged it away, so both are done without moving the map.
 */
export function updatePin(marker: PinMarker, before: PinView, next: PinView, makeIcon: () => L.DivIcon): void {
  const popup = marker.getPopup()
  const autoPan = popup?.options.autoPan
  if (popup) popup.options.autoPan = false
  try {
    if (before.lat !== next.lat || before.lng !== next.lng) marker.setLatLng([next.lat, next.lng])
    if (before.icon !== next.icon) marker.setIcon(makeIcon())
    if (before.popup !== next.popup) popup?.setContent(next.popup)
  } finally {
    // Opening a pin still brings its popup into view.
    if (popup) popup.options.autoPan = autoPan
  }
}
