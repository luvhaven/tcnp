/**
 * A second way in to TCNP, for phones whose network cannot reach Vercel.
 *
 * Runs on Cloudflare. The phone talks to Cloudflare; Cloudflare talks to
 * Vercel. It keeps nothing and decides nothing: sign-in, permissions and data
 * rules stay where they are. Setup: gateway/README.md.
 */
const OWN_HEADERS = ['x-tcnp-gateway-key', 'x-tcnp-client-ip']

const gateway = {
  async fetch(request, env) {
    const here = new URL(request.url)
    const app = new URL(env.APP_ORIGIN)
    const target = new URL(here.pathname + here.search, app)

    const headers = new Headers(request.headers)
    // Only this gateway may set these; never pass on a visitor's own.
    for (const name of OWN_HEADERS) headers.delete(name)
    if (env.GATEWAY_KEY) {
      headers.set('x-tcnp-gateway-key', env.GATEWAY_KEY)
      headers.set('x-tcnp-client-ip', request.headers.get('cf-connecting-ip') || '')
    }

    // The app refuses changes sent from other sites by comparing Origin with
    // its own address. Translate our address only; any other site keeps its
    // own name and is still refused.
    if (headers.get('origin') === here.origin) headers.set('origin', app.origin)
    const referer = headers.get('referer')
    if (referer && referer.startsWith(here.origin + '/')) headers.set('referer', app.origin + referer.slice(here.origin.length))

    const init = { method: request.method, headers, redirect: 'manual' }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body
      init.duplex = 'half'
    }
    // Build files never change under the same name. Everything else may be one
    // officer's own data and must not be kept.
    if (!here.pathname.startsWith('/_next/static/')) init.cache = 'no-store'

    let answer
    try {
      answer = await fetch(target, init)
    } catch {
      return new Response('TCNP is not answering. Please try again in a moment.', { status: 502, headers: { 'cache-control': 'no-store' } })
    }

    const out = new Response(answer.body, answer)
    const location = answer.headers.get('location')
    if (location) {
      const to = new URL(location, target)
      if (to.origin === app.origin) out.headers.set('location', here.origin + to.pathname + to.search + to.hash)
    }
    return out
  },
}

export default gateway
