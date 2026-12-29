/** @type {import('next').NextConfig} */

const { withSentryConfig } = require('@sentry/nextjs/config')
const { PHASE_PRODUCTION_BUILD } = require('next/constants')

const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : '*.supabase.co'

// PostHog error reports go straight from the browser to PostHog (EU), not
// through Vercel, so its ingestion host must be allowed in connect-src.
const postHogOrigin = (() => {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://eu.i.posthog.com')
    return url.protocol === 'https:' ? url.origin : 'https://eu.i.posthog.com'
  } catch {
    return 'https://eu.i.posthog.com'
  }
})()

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-XSS-Protection', value: '1; mode=block' },
  { key: 'Permissions-Policy', value: 'geolocation=(self), microphone=(self), camera=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      // Scripts: self + inline (Next.js requires unsafe-inline for hydration)
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.youtube.com https://s.ytimg.com",
      // Styles: self + inline + Google Fonts
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      // Fonts: self + Google Fonts CDN
      "font-src 'self' https://fonts.gstatic.com",
      // Images: Allow any image host because map tiles (TomTom, OSM, OpenSky) are highly dynamic and use many varying subdomains.
      "img-src * data: blob: 'unsafe-inline'",
      // Leaflet loads basemap and traffic tiles as cross-origin image requests.
      // Explicitly allow the tile hosts here so a production CSP does not
      // silently block the live map even though img-src permits their images.
      `connect-src 'self' https://${supabaseHost} wss://${supabaseHost} https://tile.openstreetmap.org https://*.tile.openstreetmap.fr https://opensky-network.org https://www.youtube.com https://www.youtube-nocookie.com ${postHogOrigin}`,
      // Workers: self + blob (Next.js SW, Leaflet workers)
      "worker-src 'self' blob:",
      // Privacy-enhanced YouTube embeds are used by the members-only Training workspace.
      "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
      // Objects: none
      "object-src 'none'",
      // Upgrade insecure requests in production
      "upgrade-insecure-requests",
    ].join('; '),
  },
]

const nextConfig = {
  outputFileTracingIncludes: {
    '/api/officers/status-report': ['./public/tcnp_logo.png'],
  },
  // Development and production previously shared `.next`. Running `next
  // build` while the dev server was open could overwrite the dev client
  // manifest and produce "__webpack_modules__[moduleId] is not a function".
  // Separate output directories make those workflows safe to run side by side.
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.supabase.co',
      },
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  poweredByHeader: false,
  // TypeScript and ESLint errors MUST pass — they are your safety net.
  // Re-enable these only during an emergency hotfix and fix immediately after.
  // typescript: { ignoreBuildErrors: true },  // ← DO NOT UNCOMMENT without team approval
  // eslint: { ignoreDuringBuilds: true },      // ← DO NOT UNCOMMENT without team approval
  webpack(config) {
    // Work around lucide-react packaging issue where TriangleAlert references
    // a non-existent ./icons/triangle-alert.js file. Alias it to alert-triangle.
    config.resolve = config.resolve || {}
    config.resolve.alias = config.resolve.alias || {}
    config.resolve.alias['./icons/triangle-alert.js'] = 'lucide-react/dist/esm/icons/alert-triangle.js'

    return config
  },
  async headers() {
    return [
      {
        source: '/notification-worker.js',
        headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
      },
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ]
  },
};

const withPWA = require("@ducanh2912/next-pwa").default({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  scope: "/",
  sw: "sw.js",
  // Never keep a copy of the start page. "/" answers a signed-in officer with
  // a redirect to the dashboard, and the default start-page cache stored that
  // redirect as an empty page. A phone that then fell back to the copy (weak
  // signal, a timeout) opened to a blank white screen. Without the copy a
  // failed load shows /offline.html, which reloads itself.
  cacheStartUrl: false,
  // In next-pwa 10.2.9 the option above is read but never used: the start-page
  // route and the page script that refills its cache are both switched by
  // dynamicStartUrl. Keep both off.
  dynamicStartUrl: false,
  // iOS specific settings
  extendDefaultHandler: false,
  // Cache pages navigated to on the client so they work offline later
  cacheOnFrontEndNav: false,
  aggressiveFrontEndNavCaching: false,
  // Never reload on reconnect: phones flap offline/online on weak signal, and a
  // reload throws away whatever the officer was typing or uploading. The app
  // reconnects itself (syncService on online/visibilitychange, React Query
  // refetch, the online-status banner), and /offline.html reloads itself.
  reloadOnOnline: false,
  // Serve the branded offline page when a navigation misses cache while offline
  fallbacks: {
    document: "/offline.html",
  },
  // Map tiles MUST bypass the service worker entirely (NetworkOnly). The map
  // works on localhost and for logged-out visitors because no service worker
  // is intercepting requests there (next-pwa is disabled in dev, and the SW is
  // only registered after login). For a logged-in user the SW is active, and
  // next-pwa's default "cross-origin" route (NetworkFirst, a 32-entry cache
  // shared with every CDN asset, a 10s timeout, and a document-fallback error
  // handler) chokes on the 30-40+ simultaneous tile requests a single map view
  // fires — producing the blank/white map. Registering a NetworkOnly route for
  // the tile hosts ahead of that catch-all makes the SW pass tile requests
  // straight to the network, exactly as if no SW existed — matching the
  // known-good localhost behavior.
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    disableDevLogs: true,
    runtimeCaching: [
      {
        // The Sentry tunnel must always reach the network. Workbox only
        // intercepts GET requests so the POSTed error reports already bypass
        // the service worker, but declaring it first makes that explicit and
        // survives any future reordering of these rules.
        urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname.startsWith('/monitoring'),
        handler: "NetworkOnly",
      },
      {
        // Opening a page: always the network, but for 25 seconds at most, then
        // /offline.html, which says what is wrong and opens the app when it
        // gets through. The general rule below has no `options`, so next-pwa
        // never attached the fallback to it: a failed page load showed the
        // browser's own error, or nothing in an installed app. Written as a
        // function because Workbox refuses a time limit on "NetworkOnly". It
        // is copied into the worker as text, so it can use nothing from here.
        urlPattern: ({ url, request }) => url.origin === self.location.origin && request.mode === 'navigate',
        handler: async ({ request }) => {
          // Cancel the stalled request, not just stop waiting for it: the
          // browser holds the next request for the same page behind it.
          const controller = new AbortController();
          let page = request;
          try { page = new Request(request, { signal: controller.signal }); } catch { /* Older browsers: no cancelling. */ }
          let timer;
          try {
            return await Promise.race([
              fetch(page),
              new Promise((_, reject) => {
                timer = setTimeout(() => { controller.abort(); reject(new Error('Page load timed out')); }, 25000);
              }),
            ]);
          } catch {
            return (await caches.match('/offline.html', { ignoreSearch: true })) || Response.error();
          } finally {
            clearTimeout(timer);
          }
        },
      },
      {
        urlPattern: ({ url }) => url.origin === self.location.origin && !url.pathname.startsWith('/_next/static/') && !/\.(?:png|svg|ico|woff2?)$/.test(url.pathname),
        handler: "NetworkOnly",
      },
      {
        // Authentication and user-scoped REST responses must never enter a
        // shared Workbox cache. Always pass Supabase requests to the network.
        urlPattern: /^https:\/\/[a-z0-9]+\.supabase\.co\//i,
        handler: "NetworkOnly",
      },
      {
        urlPattern: /^https:\/\/(tile\.openstreetmap\.org|[a-c]\.tile\.openstreetmap\.(org|fr))\//i,
        handler: "NetworkOnly",
      },
    ],
  },
});

const sentryBuildOptions = {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sentryUrl: process.env.SENTRY_URL,

  // Only log upload details in CI, where the output is actually read.
  silent: !process.env.CI,

  // Route browser events through `<app>/monitoring` on our own origin instead
  // of straight to ingest.sentry.io. Two reasons this is required here:
  //  1. The Content-Security-Policy above restricts `connect-src` to self and
  //     Supabase. A direct ingest call would be blocked in production.
  //  2. Ad/tracker blockers drop requests to sentry.io, which would silently
  //     hide errors from exactly the users most likely to be running one.
  // NOTE: `monitoring` is excluded from the proxy.ts matcher so reports from
  // logged-out users are not redirected to /login.
  tunnelRoute: '/monitoring',

  // Upload source maps for code pulled in by the client bundle beyond the
  // default set, so minified stack traces resolve to real file:line.
  widenClientFileUpload: true,

  sourcemaps: {
    // Source maps are uploaded to Sentry, then deleted from the deployed
    // output so application source is not publicly downloadable.
    deleteSourcemapsAfterUpload: true,
  },

  // Strips Sentry's own debug logging from the production bundle.
  disableLogger: true,

  // We are not using Sentry Cron monitors for Vercel cron jobs.
  automaticVercelMonitors: false,
};

const configuredApp = withSentryConfig(withPWA(nextConfig), sentryBuildOptions);

module.exports = async (phase, context) => {
  if (phase === PHASE_PRODUCTION_BUILD && process.env.VERCEL_ENV === 'production') {
    const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
    if (!url || !key) throw new Error('Production Supabase credentials are required to verify the officer access schema.');

    const schemaProbe = new URL('/rest/v1/users?select=has_admin_access&limit=0', url);
    const response = await fetch(schemaProbe, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error('Production officer access schema is unavailable. Apply the Supabase migration 20261109120000 before deploying.');
    }
  }

  return typeof configuredApp === 'function' ? configuredApp(phase, context) : configuredApp;
};
