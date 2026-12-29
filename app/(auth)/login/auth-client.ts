import { PASSWORD_HINT, passwordProblem } from "@/app/api/auth/password-rule";
import { UserFacingError } from "@/lib/notify";

// ─── The pending password reset, remembered on this device ───────────────────

/** lib/password-reset-handoff.ts writes the same key, in sessionStorage. */
export const RESET_STORAGE_KEY = "tcnp_reset_session";

/** As long as the secure cookie that belongs to the request (lib/security/reset-token.ts). */
const RESET_LIFETIME_MS = 2 * 60 * 60 * 1000;

export type PendingReset = { email: string; timestamp: number };

const stores = (): Storage[] => {
  const found: Storage[] = [];
  for (const read of [() => window.localStorage, () => window.sessionStorage]) {
    try { found.push(read()); } catch { /* Storage may be blocked. */ }
  }
  return found;
};

export function rememberPendingReset(email: string, timestamp = Date.now()) {
  // localStorage: a phone closes the app while the officer is calling an
  // administrator, and sessionStorage went with it, so the approval was lost.
  try { window.localStorage.setItem(RESET_STORAGE_KEY, JSON.stringify({ email, timestamp })); }
  catch { /* The request still stands; only the way back to it is lost. */ }
}

export function forgetPendingReset() {
  for (const store of stores()) {
    try { store.removeItem(RESET_STORAGE_KEY); } catch { /* Nothing to clear. */ }
  }
}

/** The newest reset asked for on this device, while its cookie is still good. */
export function readPendingReset(now = Date.now()): PendingReset | null {
  let newest: PendingReset | null = null;
  for (const store of stores()) {
    try {
      const saved = JSON.parse(store.getItem(RESET_STORAGE_KEY) || "null");
      if (typeof saved?.timestamp !== "number" || now - saved.timestamp >= RESET_LIFETIME_MS) continue;
      if (!newest || saved.timestamp > newest.timestamp) {
        newest = { email: typeof saved.email === "string" ? saved.email : "", timestamp: saved.timestamp };
      }
    } catch { /* A damaged note is no note. */ }
  }
  if (newest) rememberPendingReset(newest.email, newest.timestamp);
  return newest;
}

export type ResetStatus = {
  status: "pending" | "approved" | "rejected" | "expired" | "completed" | "none";
  rejectionReason?: string;
};

/** Null when there was no answer (no signal, a busy server). That says nothing about the request. */
export async function readResetStatus(): Promise<ResetStatus | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch("/api/auth/reset-password/status", { signal: controller.signal });
    if (!response.ok) return null;
    const answer = await response.json();
    return typeof answer?.status === "string" ? answer : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Requests ────────────────────────────────────────────────────────────────

/**
 * Posts to one of our sign-in routes. A refusal is thrown in the route's own
 * words and a silent line gives up with `tooLong`; anything else is left for
 * friendlyErrorMessage, which knows each browser's wording for "no connection".
 */
export async function postAuth(
  url: string,
  body: unknown,
  { timeoutMs, tooLong }: { timeoutMs: number; tooLong: string },
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify(body),
    });
    const answer = await response.json().catch(() => null);
    if (!response.ok && typeof answer?.error === "string") throw new UserFacingError(answer.error);
    // An error page instead of an answer: the caller's own sentence is shown.
    if (!response.ok || !answer) throw new Error(`${url} answered ${response.status} without a usable body`);
    return answer;
  } catch (error) {
    if (timedOut) throw new UserFacingError(tooLong);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// ─── The request-access form ─────────────────────────────────────────────────

export type SignupField = "fullName" | "email" | "password";

/** What still has to be corrected, in the order the fields appear. */
export function signupProblems(form: Record<SignupField, string>): Partial<Record<SignupField, string>> {
  const problems: Partial<Record<SignupField, string>> = {};
  if (!form.fullName.trim()) problems.fullName = "Enter your full name";
  if (!form.email.trim()) problems.email = "Enter your email address";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) problems.email = "Check this email address";
  if (!form.password) problems.password = `Choose a password. ${PASSWORD_HINT}.`;
  else {
    const weak = passwordProblem(form.password);
    if (weak) problems.password = weak;
  }
  return problems;
}
