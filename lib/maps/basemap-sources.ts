// Where every map in the app gets its background tiles.
//
// Rule: a source goes here only after looking at a tile it returns for this
// site, not just its status code. Sources that want a key answer "200 OK" with
// a picture of a notice ("API key required"), which Leaflet shows as the map.
// CARTO's basemaps did exactly that on the live map in December 2026.
//
// Both sources below are OpenStreetMap data, need no key, and identify the
// app by the Referer the browser sends (Referrer-Policy in next.config.js
// must keep sending the origin).

export type TileSource = { url: string; attribution: string; subdomains?: string; maxZoom: number }

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors'
export const OSM_ATTRIBUTION_HTML = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

/** OpenStreetMap's own tile server. No {r}: it has no retina tiles. */
export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

/** First choice, then a backup on separate servers (OpenStreetMap France). */
export const STREET_TILE_SOURCES: TileSource[] = [
  { url: OSM_TILE_URL, attribution: OSM_ATTRIBUTION, maxZoom: 19 },
  {
    url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors, tiles by OpenStreetMap France',
    subdomains: 'abc',
    maxZoom: 19,
  },
]

/** Dark mode recolours the same street tiles in the browser. */
export const DARK_TILE_FILTER = 'invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.9)'
