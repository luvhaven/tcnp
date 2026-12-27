// Who the preview can sign in as. The persona and data mode travel inside the
// fake access token, so browser reads and server route handlers agree.
import { Buffer } from 'node:buffer'

export const MOCK_PORT = Number(process.env.UI_PREVIEW_MOCK_PORT || 54999)
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`

export const officerId = n => `0f000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const PERSONAS = {
  leadership: { n: 1, about: 'Super Admin: sees everything, platform controls included' },
  captain: { n: 2, about: 'Captain (executive access)' },
  duty: { n: 3, about: 'Duty Officer (Delta Oscar) leading a journey that is under way' },
  'den-head': { n: 4, about: 'Head of November (Den)' },
  'tango-head': { n: 5, about: 'Head of Tango' },
  member: { n: 6, about: 'Plain unit member with nothing assigned' },
}

/** normal: the full data. empty: only the officer's own account. error: every other read answers 500. */
export const MODES = ['normal', 'empty', 'error']

const encode = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')

export function decodeToken(authorization) {
  try {
    const claims = JSON.parse(Buffer.from(String(authorization).replace(/^Bearer /i, '').split('.')[1], 'base64url').toString())
    return PERSONAS[claims.preview_persona] ? claims : null
  } catch { return null }
}

export function authUser(persona, profile) {
  const at = '2026-01-05T08:00:00.000Z'
  return {
    id: officerId(PERSONAS[persona].n), aud: 'authenticated', role: 'authenticated',
    email: profile?.email ?? `${persona}@example.test`, email_confirmed_at: at, confirmed_at: at, last_sign_in_at: at,
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { full_name: profile?.full_name ?? persona }, identities: [], created_at: at, updated_at: at,
  }
}

export function makeSession(persona, mode = 'normal', profile) {
  if (!PERSONAS[persona]) throw new Error(`Unknown persona "${persona}". Use: ${Object.keys(PERSONAS).join(', ')}`)
  if (!MODES.includes(mode)) throw new Error(`Unknown mode "${mode}". Use: ${MODES.join(', ')}`)
  const user = authUser(persona, profile)
  const now = Math.floor(Date.now() / 1000), exp = now + 7 * 86400
  const claims = {
    iss: `${MOCK_URL}/auth/v1`, sub: user.id, aud: 'authenticated', role: 'authenticated', email: user.email,
    iat: now, exp, aal: 'aal1', session_id: `5e551000-0000-4000-8000-${String(PERSONAS[persona].n).padStart(12, '0')}`,
    is_anonymous: false, preview_persona: persona, preview_mode: mode,
  }
  return {
    access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.${encode('preview-signature')}`,
    token_type: 'bearer', expires_in: exp - now, expires_at: exp, refresh_token: `preview:${persona}:${mode}`, user,
  }
}

/** The cookies @supabase/ssr reads: "base64-" + base64url(JSON), split at 3180 characters. */
export function sessionCookies(session, name = 'sb-127-auth-token') {
  const value = `base64-${encode(session)}`
  if (value.length <= 3180) return [{ name, value }]
  return (value.match(/.{1,3180}/g) ?? []).map((chunk, index) => ({ name: `${name}.${index}`, value: chunk }))
}
