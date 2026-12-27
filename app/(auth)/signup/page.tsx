import { redirect } from 'next/navigation'

/** Requesting access is part of the sign-in page. This address is public
 *  (proxy.ts) and people type it, so it leads there instead of to "not found". */
export default function SignupPage() {
  redirect('/login?mode=signup')
}
