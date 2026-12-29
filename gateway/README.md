# Second address for TCNP

Some mobile networks intermittently fail to reach sites hosted on Vercel, while
Wi-Fi on the same phone works. This gateway gives those officers a second
address that reaches the same app through Cloudflare.

## Set up (once)

From this folder, signed in to your own Cloudflare account:

1. `npx wrangler login`
2. `npx wrangler deploy` prints the address, such as `https://tcnp.<account>.workers.dev`.
3. Make a long random value. Run `npx wrangler secret put GATEWAY_KEY` and paste
   it, then add the same value as `GATEWAY_KEY` in Vercel (Production) and
   redeploy. Without it the address still works, but its officers share one
   rate limit.

To use your own domain instead, add it to Cloudflare and attach it to the worker
under Settings, then Domains & Routes.

## For an officer

Open the new address on mobile data, sign in, add it to the Home Screen, allow
notifications, and remove the old icon. A phone treats it as a separate app, so
sign-in and notifications are set up again there.

Cloudflare's free plan allows 100,000 requests a day. Give this address to
officers who need it, not to everyone.
