"use client";

import { useState, useEffect, useCallback, useRef, type FormEvent } from "react";
import { safeDestination } from "@/lib/safe-destination";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Check, ChevronDown, Info, WifiOff } from "lucide-react";
import { PublicSheet, PUBLIC_ACTION } from "@/components/landing/PublicSheet";
import { PasswordInput } from "@/components/profile/PasswordInput";
import { Button } from "@/components/ui/button";
import { Field, type FieldControlProps } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { consumeResetPrefill } from "@/lib/password-reset-handoff";
import { friendlyErrorMessage } from "@/lib/notify";
import { useIsClient } from "@/hooks/useIsClient";
import { useOnlineStatus } from "@/hooks/useBrowserSnapshot";
import { PASSWORD_HINT, passwordProblem } from "@/app/api/auth/password-rule";
import {
  forgetPendingReset, postAuth, readPendingReset, readResetStatus, rememberPendingReset, signupProblems,
  type ResetStatus, type SignupField,
} from "./auth-client";

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * This page is public, so each unit goes by what it does, in plain
 * words. The values are what is stored.
 */
const OSCAR_OPTIONS = [
  { value: "Command", label: "Leadership" },
  { value: "Alpha Oscar", label: "Airport" },
  { value: "Tango Oscar", label: "Transport" },
  { value: "Victor Oscar", label: "Venues & seating" },
  { value: "November (Nest)", label: "Accommodation" },
  { value: "November (Den)", label: "Guest hospitality" },
  { value: "Serial Oscar", label: "Media" },
  { value: "Compliance Oscar", label: "Dress & grooming" },
  { value: "Welfare Oscar", label: "Welfare" },
  { value: "Training Oscar", label: "Training" },
];

const TEAM_OPTIONS = [
  { value: "strength", label: "Team Strength" },
  { value: "wisdom", label: "Team Wisdom" },
  { value: "swift", label: "Team Swift" },
];

// The server gives up on its own after 7 seconds; the rest is for the phone's
// connection, which on weak mobile data can need well over the 5 this left.
const LOGIN_REQUEST_TIMEOUT_MS = 30_000;
/** Longer for requests that change something: giving up early leaves the officer unsure whether it was done. */
const CHANGE_REQUEST_TIMEOUT_MS = 25_000;
/** An administrator takes minutes, and every check reads the database. */
const RESET_CHECK_MS = 8_000;

/** Why the officer is back here (lib/sign-out.ts sends the reason). */
const SIGN_OUT_REASONS: Record<string, string> = {
  expired: "Your session ended. Sign in to carry on where you were.",
  inactive: "This account is not active. Contact an administrator.",
};

/** Where each screen of this page stands, in the sheet's one heading. */
const TITLES: Record<AuthMode, string> = {
  login: "Sign in",
  signup: "Request access",
  signup_received: "Request received",
  request_reset: "Reset your password",
  waiting_approval: "Waiting for approval",
  reset_password: "Set a new password",
  rejected: "Reset not approved",
};

// ─── Sub-components ───────────────────────────────────────────────────────────

/** An email is never capitalised, corrected or underlined while it is typed. */
const EMAIL_INPUT = {
  type: "email", required: true, autoComplete: "email", autoCapitalize: "none", autoCorrect: "off", spellCheck: false, inputMode: "email",
} as const;

/** The phone's own list, dressed as the app's fields. */
function PlainSelect({ control, value, onChange, options }: {
  control: FieldControlProps;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="relative">
      <select
        {...control}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-14 w-full cursor-pointer appearance-none rounded-md border-[1.5px] border-input bg-card pl-3 pr-10 text-body-lg text-foreground sm:h-11"
      >
        <option value="">Not sure yet</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-[1.125rem] w-[1.125rem] -translate-y-1/2" aria-hidden="true" />
    </div>
  );
}

const TEXT_BUTTON = "h-auto min-h-11 whitespace-normal px-0 py-1 text-primary-text hover:bg-transparent hover:underline active:bg-transparent";
const LEAD = "mt-4 break-words text-body-lg text-muted-foreground";

// ─── Main Component ───────────────────────────────────────────────────────────

export type AuthMode =
  | "login"
  | "signup"
  | "signup_received"
  | "request_reset"
  | "waiting_approval"
  | "reset_password"
  | "rejected";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [formNotice, setFormNotice] = useState("");
  // Why the officer was signed out, when it was not their own doing.
  const [signOutReason, setSignOutReason] = useState("");
  const [mode, setMode] = useState<AuthMode>("login");

  // Signup fields
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [role] = useState("viewer");
  const [oscar, setOscar] = useState("");
  const [team, setTeam] = useState("");
  const [signupTried, setSignupTried] = useState(false);

  // Password reset fields
  const [resetEmail, setResetEmail] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // A reset asked for earlier on this device that is not finished yet.
  const [resetWaiting, setResetWaiting] = useState(false);
  const [resetCheckFailed, setResetCheckFailed] = useState(false);

  // Until the app is running, a tap on Sign in would reload the page with the
  // password in its address.
  const appRunning = useIsClient();
  const online = useOnlineStatus();
  const typing = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const router = useRouter();

  // The error sits under the button, which on a phone is often below the screen.
  useEffect(() => { if (formError) errorRef.current?.scrollIntoView?.({ block: "nearest" }); }, [formError]);

  // These screens replace the form that had the focus.
  useEffect(() => {
    if (mode !== "login" && mode !== "signup") headingRef.current?.focus();
  }, [mode]);

  // ─── Password reset: where the request stands ───────────────────────────────

  /** Moves to the screen for this answer. "pending" stays where it is. */
  const showResetStatus = useCallback((answer: ResetStatus) => {
    if (answer.status === "approved") {
      setFormError("");
      setMode("reset_password");
    } else if (answer.status === "rejected") {
      setRejectionReason(answer.rejectionReason || "");
      setMode("rejected");
    } else if (answer.status !== "pending") {
      forgetPendingReset();
      setResetWaiting(false);
      if (answer.status === "completed") {
        setMode("login");
      } else {
        setFormError("Your reset request has expired. Please send a new one.");
        setMode("request_reset");
      }
    }
  }, []);

  // ─── What this visit is for ─────────────────────────────────────────────────

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    // Arrived from "Forgot password?" on the change-password screen.
    const prefill = consumeResetPrefill();
    const pending = readPendingReset();
    if (prefill !== null && (!pending || (prefill && prefill.toLowerCase() !== pending.email.toLowerCase()))) {
      setResetEmail(prefill);
      setEmail(prefill);
      setMode("request_reset");
      setFormNotice("Request a password reset. An administrator will approve it, then you can set a new password here.");
      return;
    }
    if (query.get("mode") === "signup") {
      setMode("signup");
      // Still one tap away on the sign-in tab.
      setResetWaiting(pending !== null);
      return;
    }
    setSignOutReason(SIGN_OUT_REASONS[query.get("reason") ?? ""] ?? "");
    if (!pending) return;

    // A reset is under way. Go back to it, but only on a real answer (an error
    // says nothing about the request) and never from under someone who has
    // started typing: they get the link on the sign-in form instead.
    setResetEmail(pending.email);
    setResetWaiting(true);
    let left = false;
    void readResetStatus().then((answer) => {
      if (left || !answer) return;
      if (answer.status === "approved" || answer.status === "pending" || answer.status === "rejected") {
        if (typing.current) return;
        if (answer.status === "pending") setMode("waiting_approval");
        else showResetStatus(answer);
      } else {
        // Used, expired or gone: nothing to go back to, and nothing to announce.
        forgetPendingReset();
        setResetWaiting(false);
      }
    });
    return () => { left = true; };
  }, [showResetStatus]);

  // ─── Waiting for an administrator ───────────────────────────────────────────

  useEffect(() => {
    if (mode !== "waiting_approval") return;

    let left = false;
    let checking = false;
    // Only while the officer is looking, and at once when they come back.
    const check = async () => {
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      const answer = await readResetStatus();
      checking = false;
      if (left) return;
      setResetCheckFailed(!answer);
      if (!answer) return;
      if (answer.status === "approved") toast.success("Request approved. Set your new password.");
      showResetStatus(answer);
    };

    void check();
    const timer = setInterval(check, RESET_CHECK_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      left = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [mode, showResetStatus]);

  // ─── Handlers ───────────────────────────────────────────────────────────────

  const clearMessages = () => {
    setFormError("");
    setFormNotice("");
    setSignOutReason("");
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    clearMessages();
    setLoading(true);
    let loginSuccess = false;
    const address = email.trim().toLowerCase();

    try {
      await postAuth("/api/auth/login", { email: address, password }, {
        timeoutMs: LOGIN_REQUEST_TIMEOUT_MS,
        tooLong: "Sign-in is taking longer than expected. Check your connection and try again.",
      });

      loginSuccess = true;
      // They remembered it after all: their reset is not needed any more.
      if (readPendingReset()?.email === address) forgetPendingReset();
      toast.success("Signed in securely.");
      await new Promise((resolve) => setTimeout(resolve, 200));

      if (typeof window !== "undefined") {
        window.location.href = safeDestination(new URLSearchParams(window.location.search).get("next"));
      } else {
        router.replace("/dashboard");
      }
    } catch (err) {
      if (!loginSuccess) {
        // The phone has a connection but the request failed: the network may not carry TCNP.
        const message = err instanceof TypeError && navigator.onLine !== false
          ? "TCNP could not be reached on this network. Try again, or switch between Wi-Fi and mobile data."
          : friendlyErrorMessage(err, "Sign-in did not work. Please try again.");
        setFormError(message);
        toast.error(message);
      }
    } finally {
      if (!loginSuccess) setLoading(false);
    }
  };

  const problems = signupTried ? signupProblems({ fullName, email, password }) : {};

  const handleSignup = async (e: FormEvent) => {
    e.preventDefault();
    clearMessages();
    setSignupTried(true);
    const found = signupProblems({ fullName, email, password });
    const first = (Object.keys(found) as SignupField[])[0];
    if (first) {
      const FIELD_IDS: Record<SignupField, string> = { fullName: "signup-name", email: "signup-email", password: "signup-password" };
      document.getElementById(FIELD_IDS[first])?.focus();
      return;
    }
    setLoading(true);
    try {
      await postAuth("/api/auth/signup", {
        email: email.trim().toLowerCase(),
        password,
        full_name: fullName.trim(),
        phone: phone.trim() || undefined,
        role,
        oscar: oscar.trim() || undefined,
        team: team || undefined,
      }, {
        timeoutMs: CHANGE_REQUEST_TIMEOUT_MS,
        tooLong: "There was no answer in time. Your entries are still here, so try again. If you are then told the email is already in use, your request did arrive.",
      });
      // Registration never opts this browser into live location, including on shared devices.
      const { setLocationSharingEnabled } = await import('@/lib/location-sharing');
      setLocationSharingEnabled(false);
      setMode("signup_received");
      setPassword("");
      setSignupTried(false);
    } catch (err) {
      setFormError(friendlyErrorMessage(err, "Your request could not be sent. Your entries are still here; please try again."));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async (e: FormEvent) => {
    e.preventDefault();
    const targetEmail = (resetEmail || email).trim().toLowerCase();
    if (!targetEmail || !targetEmail.includes("@")) {
      setFormError("Please enter a valid email address.");
      return;
    }

    clearMessages();
    setLoading(true);

    try {
      await postAuth("/api/auth/reset-password/request", { email: targetEmail }, {
        timeoutMs: CHANGE_REQUEST_TIMEOUT_MS,
        tooLong: "There was no answer in time. Check your connection and try again.",
      });
      setResetEmail(targetEmail);
      // The way back to this request; its token stays in an httpOnly cookie.
      rememberPendingReset(targetEmail);
      setResetWaiting(true);
      setMode("waiting_approval");
    } catch (err) {
      setFormError(friendlyErrorMessage(err, "Your reset request could not be sent. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async (e: FormEvent) => {
    e.preventDefault();
    const weak = passwordProblem(newPassword);
    if (weak) {
      setFormError(weak);
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError("Passwords do not match. Please re-enter.");
      return;
    }

    clearMessages();
    setLoading(true);

    try {
      await postAuth("/api/auth/reset-password/confirm", { newPassword }, {
        timeoutMs: CHANGE_REQUEST_TIMEOUT_MS,
        tooLong: "There was no answer in time. Your new password may already be saved: try signing in with it before you try again.",
      });

      // The route has already ended every session of this account. This clears
      // what is left on this device, which may belong to someone else, so it
      // must not reach their other devices.
      const supabase = createClient();
      if (supabase) {
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      }

      forgetPendingReset();
      setResetWaiting(false);

      // Transition to login screen with success notice
      setMode("login");
      setEmail(resetEmail || email);
      setPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setFormNotice("Password reset. Sign in with your new password.");
      toast.success("Password reset. Sign in with your new password.");
    } catch (err) {
      setFormError(friendlyErrorMessage(err, "Your password could not be updated. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  const switchToSignup = () => {
    clearMessages();
    setMode("signup");
  };

  const switchToLogin = () => {
    clearMessages();
    setMode("login");
  };

  /** A new request. Sending it replaces any earlier one, approved or not. */
  const openResetForm = () => {
    clearMessages();
    setMode("request_reset");
  };

  /** Back to the request already made; that screen checks it at once. */
  const continueReset = () => {
    const pending = readPendingReset();
    clearMessages();
    if (!pending) {
      setResetWaiting(false);
      setMode("request_reset");
      return;
    }
    setResetEmail(pending.email);
    setMode("waiting_approval");
  };

  const handleForgotPassword = () => {
    const typed = email.trim().toLowerCase();
    const pending = readPendingReset();
    // Asking again would throw away an approval that is waiting for them.
    if (pending && (!typed || typed === pending.email)) { continueReset(); return; }
    setResetEmail(email.trim());
    openResetForm();
  };

  /** The officer has read that it was declined; do not show it again. */
  const closeDeclinedReset = (next: () => void) => {
    forgetPendingReset();
    setResetWaiting(false);
    next();
  };

  /** Under the button that was tapped, whichever form it is on. */
  const answer = (
    <>
      {!online && mode !== "waiting_approval" && mode !== "signup_received" && (
        <p role="status" className="flex items-start gap-2 text-body font-semibold text-warning-text">
          <WifiOff className="mt-px h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
          You are offline. This needs a connection.
        </p>
      )}
      {formError && (
        <p ref={errorRef} role="alert" className="flex items-start gap-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">
          <AlertTriangle className="mt-px h-[1.125rem] w-[1.125rem] shrink-0 text-warning-text" aria-hidden="true" />
          <span className="min-w-0 break-words">{formError}</span>
        </p>
      )}
    </>
  );

  /** What the officer should know before they start typing. */
  const note = (mode === "login" && signOutReason) || formNotice;
  const NoteIcon = mode === "login" && !signOutReason ? Check : Info;

  return (
    <PublicSheet
      title={TITLES[mode]}
      titleRef={headingRef}
      low={mode === "signup" || mode === "reset_password"}
      footer={<p>Members only. Every account is approved by leadership.</p>}
    >
      <div onInput={() => { typing.current = true; }}>
        {note && (
          <p role="status" className="mt-4 flex items-start gap-2 rounded-lg bg-muted px-3.5 py-2.5 text-body">
            <NoteIcon className={`mt-px h-[1.125rem] w-[1.125rem] shrink-0 ${NoteIcon === Check ? "text-success-text" : "text-muted-foreground"}`} aria-hidden="true" />
            <span className="min-w-0">{note}</span>
          </p>
        )}

        {/* ── 1. Sign in ──────────────────────────────────────────── */}
        {mode === "login" && (
          <form id="login-form" onSubmit={handleLogin} className="mt-5 space-y-5" noValidate>
            <Field id="login-email" label="Email address">
              {(control) => <Input {...control} {...EMAIL_INPUT} value={email} onChange={(e) => setEmail(e.target.value)} />}
            </Field>
            <Field id="login-password" label="Password">
              {(control) => (
                <PasswordInput {...control} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
              )}
            </Field>
            {/* Off until the app is running, but drawn as it will be: it must not flash grey on every visit. */}
            <Button
              type="submit" pending={loading} disabled={!appRunning}
              className={`${PUBLIC_ACTION} disabled:bg-primary disabled:text-primary-foreground`}
            >
              {loading ? "Signing in" : "Sign in"}
            </Button>
            {answer}
            <div className="!mt-2">
              {resetWaiting && (
                <Button type="button" variant="outline" onClick={continueReset} className="mb-1 mt-2 w-full">
                  Continue your password reset
                </Button>
              )}
              <div className="flex flex-wrap items-center justify-between gap-x-6">
                <Button type="button" variant="ghost" onClick={handleForgotPassword} className={TEXT_BUTTON}>Forgot password</Button>
                <Button type="button" variant="ghost" onClick={switchToSignup} className={TEXT_BUTTON}>Create an account</Button>
              </div>
            </div>
          </form>
        )}

        {/* ── 2. Ask for a reset ──────────────────────────────────── */}
        {mode === "request_reset" && (
          <form onSubmit={handleRequestReset} className="space-y-5" noValidate>
            <p className={LEAD}>Enter the email you sign in with. An administrator has to approve before you can set a new password.</p>
            <Field id="reset-email" label="Email address">
              {(control) => <Input {...control} {...EMAIL_INPUT} value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} />}
            </Field>
            <Button type="submit" pending={loading} className={PUBLIC_ACTION}>{loading ? "Sending" : "Ask an administrator"}</Button>
            {answer}
            <Button type="button" variant="ghost" onClick={switchToLogin} className="w-full">Back to sign in</Button>
          </form>
        )}

        {/* ── 3. Waiting for an administrator ─────────────────────── */}
        {mode === "waiting_approval" && (
          <div className="space-y-5">
            {/* The server never says whether an email has an account, so neither does this. */}
            <p className={LEAD}>
              If <strong className="break-all font-bold text-foreground">{resetEmail || "this email"}</strong> belongs
              to an active account, administrators have been asked to approve a reset.
            </p>
            <div className="rounded-lg bg-muted p-4">
              <p role="status" className={`flex items-start gap-2 text-row ${online && !resetCheckFailed ? "" : "text-warning-text"}`}>
                {online && !resetCheckFailed
                  ? "This page checks for you"
                  : <><WifiOff className="mt-px h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />{online ? "Could not check just now, still trying" : "No connection, still trying"}</>}
              </p>
              <p className="mt-1 text-body text-muted-foreground">
                You can close the app and come back here within 2 hours. Once an administrator approves, you set a new
                password on this phone or computer.
              </p>
            </div>
            <Button type="button" variant="outline" size="lg" onClick={switchToLogin} className="w-full">Back to sign in</Button>
            <Button type="button" variant="ghost" onClick={openResetForm} className={`${TEXT_BUTTON} w-full`}>Not your email? Change it</Button>
          </div>
        )}

        {/* ── 4. Approved: set a new password ─────────────────────── */}
        {mode === "reset_password" && (
          <form onSubmit={handleConfirmReset} className="space-y-5" noValidate>
            <p className={LEAD}>
              Your request was approved. Choose a new password{resetEmail ? <> for <strong className="break-all font-bold text-foreground">{resetEmail}</strong></> : null}.
            </p>
            <Field id="new-password" label="New password" hint={PASSWORD_HINT}>
              {(control) => (
                <PasswordInput {...control} name="new password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required autoComplete="new-password" />
              )}
            </Field>
            <Field id="confirm-password" label="New password again">
              {(control) => (
                <PasswordInput {...control} name="the second password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required autoComplete="new-password" />
              )}
            </Field>
            <Button type="submit" pending={loading} className={PUBLIC_ACTION}>{loading ? "Saving" : "Save new password"}</Button>
            {answer}
            <Button type="button" variant="ghost" onClick={switchToLogin} className="w-full">Back to sign in</Button>
          </form>
        )}

        {/* ── 5. Declined ─────────────────────────────────────────── */}
        {mode === "rejected" && (
          <div className="space-y-5">
            <p className={LEAD}>
              An administrator has declined the reset request for{" "}
              <strong className="break-all font-bold text-foreground">{resetEmail}</strong>.
            </p>
            {rejectionReason && <p className="break-words rounded-lg bg-muted px-3.5 py-2.5 text-body">Note: {rejectionReason}</p>}
            <Button type="button" onClick={() => closeDeclinedReset(openResetForm)} className={PUBLIC_ACTION}>Send another request</Button>
            <Button type="button" variant="ghost" onClick={() => closeDeclinedReset(switchToLogin)} className="w-full">Back to sign in</Button>
          </div>
        )}

        {/* ── 6. Request access ───────────────────────────────────── */}
        {mode === "signup" && (
          <form id="signup-form" onSubmit={handleSignup} className="mt-5 space-y-5" noValidate>
            <Field id="signup-name" label="Full name" error={problems.fullName}>
              {(control) => <Input {...control} value={fullName} onChange={(e) => setFullName(e.target.value)} required autoComplete="name" />}
            </Field>
            <Field id="signup-email" label="Email address" error={problems.email}>
              {(control) => <Input {...control} {...EMAIL_INPUT} value={email} onChange={(e) => setEmail(e.target.value)} />}
            </Field>
            <Field id="signup-password" label="Password" hint={PASSWORD_HINT} error={problems.password}>
              {(control) => (
                <PasswordInput {...control} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" />
              )}
            </Field>
            <Field id="signup-phone" label="Phone (optional)">
              {(control) => <Input {...control} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" inputMode="tel" />}
            </Field>
            <div className="grid gap-5 sm:grid-cols-2 sm:gap-3">
              <Field id="signup-oscar" label="Unit (if known)">
                {(control) => <PlainSelect control={control} value={oscar} onChange={setOscar} options={OSCAR_OPTIONS} />}
              </Field>
              <Field id="signup-team" label="Team (if known)">
                {(control) => <PlainSelect control={control} value={team} onChange={setTeam} options={TEAM_OPTIONS} />}
              </Field>
            </div>
            <Button type="submit" pending={loading} className={PUBLIC_ACTION}>{loading ? "Sending" : "Send request"}</Button>
            {answer}
            <div className="!mt-2 flex flex-wrap items-center gap-x-2 text-body">
              <span>Already have an account?</span>
              <Button type="button" variant="ghost" onClick={switchToLogin} className={TEXT_BUTTON}>Sign in</Button>
            </div>
          </form>
        )}

        {/* ── 7. Request received ─────────────────────────────────── */}
        {mode === "signup_received" && (
          <div className="space-y-5">
            <p className="mt-4 flex items-start gap-2 text-body-lg">
              <Check className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0 text-success-text" aria-hidden="true" />
              <span className="min-w-0">
                An administrator must approve your account before you can sign in
                {email.trim() ? <> as <strong className="break-all font-bold">{email.trim().toLowerCase()}</strong></> : null}.
              </span>
            </p>
            <p className="text-body-lg text-muted-foreground">You can close this page. If you hear nothing, ask the person who invited you.</p>
            <Button type="button" variant="outline" size="lg" onClick={switchToLogin} className="w-full">Back to sign in</Button>
          </div>
        )}
      </div>
    </PublicSheet>
  );
}
