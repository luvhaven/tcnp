"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import { safeDestination } from "@/lib/safe-destination";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Eye,
  EyeOff,
  Loader2,
  ChevronDown,
  ArrowLeft,
  KeyRound,
  Clock,
  CheckCircle2,
  Info,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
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
 * This page is public, so each unit goes by what it does, in the home page's
 * words (components/landing/LandingPage.tsx). The values are what is stored.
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

const LINK_CLS =
  "inline-flex min-h-11 items-center justify-center rounded px-2 text-sm text-orange-300 underline-offset-4 " +
  "hover:text-orange-200 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400";

const EYE_CLS =
  "absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-lg text-gray-300 " +
  "transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50";

// ─── Sub-components ───────────────────────────────────────────────────────────

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label
      htmlFor={htmlFor}
      className="block text-xs font-semibold text-gray-300 mb-1.5 uppercase tracking-[0.15em]"
    >
      {children}
    </label>
  );
}

/** The rule or what to correct, under its field and read with it. */
function FieldNote({ id, error, hint }: { id: string; error?: string; hint?: string }) {
  if (!error && !hint) return null;
  return (
    <p id={id} role={error ? "alert" : undefined} className={`mt-1.5 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
      {error || hint}
    </p>
  );
}

const INPUT_CLS =
  "w-full px-4 py-3 rounded-xl border border-white/10 bg-white/5 text-white placeholder-gray-400 text-base " +
  "focus:outline-none focus:ring-2 focus:ring-orange-500/60 focus:border-orange-500/40 focus:bg-white/10 " +
  "transition-all duration-200 shadow-inner";

function GlassInput({
  id,
  type = "text",
  value,
  onChange,
  required,
  placeholder,
  autoComplete,
  autoCapitalize,
  autoCorrect,
  spellCheck,
  inputMode,
  className = "",
  invalid,
  describedBy,
  children,
}: {
  id: string;
  type?: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  required?: boolean;
  placeholder?: string;
  autoComplete?: string;
  autoCapitalize?: string;
  autoCorrect?: string;
  spellCheck?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  className?: string;
  invalid?: boolean;
  describedBy?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="relative">
      <input
        id={id}
        type={type}
        value={value}
        onChange={onChange}
        required={required}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        spellCheck={spellCheck}
        inputMode={inputMode}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`${INPUT_CLS} ${invalid ? "border-destructive" : ""} ${className}`}
      />
      {children}
    </div>
  );
}

function GlassSelect({
  id,
  value,
  onChange,
  required,
  children,
}: {
  id: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="relative">
      <select
        id={id}
        value={value}
        onChange={onChange}
        required={required}
        className={`${INPUT_CLS} appearance-none pr-10 cursor-pointer`}
        style={{ colorScheme: "dark" }}
      >
        {children}
      </select>
      <ChevronDown
        className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none"
        aria-hidden="true"
      />
    </div>
  );
}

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
  const [showPassword, setShowPassword] = useState(false);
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
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // A reset asked for earlier on this device that is not finished yet.
  const [resetWaiting, setResetWaiting] = useState(false);
  const [resetCheckFailed, setResetCheckFailed] = useState(false);

  // Until the app is running, a tap on Sign In would reload the page with the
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

  const handleLogin = async (e: React.FormEvent) => {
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

  const handleSignup = async (e: React.FormEvent) => {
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

  const handleRequestReset = async (e: React.FormEvent) => {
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

  const handleConfirmReset = async (e: React.FormEvent) => {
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

  const isResetFlow =
    mode === "request_reset" ||
    mode === "waiting_approval" ||
    mode === "reset_password" ||
    mode === "rejected";

  return (
    <main className="dark min-h-dvh flex items-center justify-center bg-gray-950 relative overflow-x-hidden overflow-y-auto py-6 selection:bg-orange-500/30">
      {/* Background Image — composited once, no JS animation */}
      <div className="absolute inset-0 z-0" aria-hidden="true">
        <Image
          src="/tcnp_cinematic_bg.png"
          alt=""
          fill
          className="object-cover opacity-40 brightness-75 contrast-110"
          priority
          sizes="100vw"
        />
        {/* Gradient overlays — static, GPU-composited */}
        <div className="absolute inset-0 bg-gradient-to-t from-gray-950 via-gray-950/50 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-r from-gray-950/70 via-transparent to-gray-950/70" />
      </div>

      {/* Ambient light blobs */}
      <div className="absolute inset-0 z-0 pointer-events-none" aria-hidden="true">
        <div
          className="absolute top-[-20%] left-[-10%] w-[50%] h-[60%] rounded-full opacity-30"
          style={{
            background: "radial-gradient(circle, rgba(37,99,235,0.35) 0%, transparent 70%)",
            willChange: "transform",
            animation: "floatBlob1 18s ease-in-out infinite alternate",
          }}
        />
        <div
          className="absolute bottom-[-15%] right-[-10%] w-[55%] h-[55%] rounded-full opacity-25"
          style={{
            background: "radial-gradient(circle, rgba(234,88,12,0.3) 0%, transparent 70%)",
            willChange: "transform",
            animation: "floatBlob2 22s ease-in-out infinite alternate",
          }}
        />
      </div>

      {/* ── Main card ─────────────────────────────────────────────────────── */}
      <div className="w-full max-w-[26.25rem] relative z-10 px-5 sm:px-4">
        <div
          className="rounded-[2rem] border border-white/10 p-6 sm:p-10 overflow-hidden"
          onInput={() => { typing.current = true; }}
          style={{
            background: "rgba(0,0,0,0.4)",
            backdropFilter: "blur(24px)",
            WebkitBackdropFilter: "blur(24px)",
            boxShadow:
              "0 0 0 1px rgba(255,255,255,0.05), 0 32px 80px rgba(0,0,0,0.7), 0 8px 24px rgba(0,0,0,0.5)",
            animation: "cardEnter 0.5s cubic-bezier(0.16,1,0.3,1) both",
          }}
        >
          {/* Card inner glow */}
          <div
            className="absolute -top-32 -left-32 w-80 h-80 rounded-full pointer-events-none"
            style={{ background: "radial-gradient(circle, rgba(234,88,12,0.08) 0%, transparent 65%)" }}
            aria-hidden="true"
          />

          {/* ── Header ──────────────────────────────────────────────── */}
          <div className="text-center mb-6 relative z-10">
            <div className="flex justify-center mb-4">
              <div className="relative h-16 w-16 ring-1 ring-white/10 rounded-2xl overflow-hidden drop-shadow-[0_0_20px_rgba(255,255,255,0.25)]">
                <Image
                  src="/tcnp_logo.png"
                  alt="TCNP logo"
                  fill
                  sizes="64px"
                  className="object-contain p-1"
                  priority
                />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white leading-none">
              TCN Protocol
            </h1>
            <p className="text-xs font-semibold tracking-[0.22em] text-orange-300/60 uppercase mt-1.5">
              Central Application
            </p>
          </div>

          {/* ── Top Navigation Bar for Reset Flow ────────────────────── */}
          {isResetFlow ? (
            <div className="flex items-center justify-between mb-6 pb-2.5 border-b border-white/10 relative z-10">
              <button
                type="button"
                onClick={switchToLogin}
                className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded px-2 text-sm text-gray-300 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to Sign In</span>
              </button>
              <span className="text-xs uppercase font-bold tracking-widest text-orange-400/90">
                Password reset
              </span>
            </div>
          ) : mode === "signup_received" ? null : (
            /* ── Mode toggle  ─────────────────────────────────── */
            <div
              className="relative flex bg-white/5 rounded-2xl p-1 mb-7"
              role="group"
              aria-label="Sign in or request access"
            >
              <div
                className="absolute inset-y-1 rounded-xl bg-white/10 border border-white/10 transition-all duration-300"
                style={{
                  left: mode === "login" ? "4px" : "50%",
                  right: mode === "login" ? "50%" : "4px",
                }}
                aria-hidden="true"
              />
              <button
                type="button"
                aria-pressed={mode === "login"}
                onClick={switchToLogin}
                className={`relative z-10 min-h-11 flex-1 py-2 text-sm font-semibold rounded-xl transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${
                  mode === "login" ? "text-white" : "text-gray-300 hover:text-white"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                aria-pressed={mode === "signup"}
                onClick={switchToSignup}
                className={`relative z-10 min-h-11 flex-1 py-2 text-sm font-semibold rounded-xl transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${
                  mode === "signup" ? "text-white" : "text-gray-300 hover:text-white"
                }`}
              >
                Request Access
              </button>
            </div>
          )}

          {signOutReason && mode === "login" && (
            <p role="status" className="mb-5 flex items-start gap-2 rounded-lg border border-white/10 bg-white/5 p-3 text-sm leading-6 text-foreground">
              <Info className="mt-1 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
              {signOutReason}
            </p>
          )}

          {/* ── 1. Login Form ─────────────────────────────────────────── */}
          {mode === "login" && (
            <form
              id="login-form"
              onSubmit={handleLogin}
              className="space-y-5 relative z-10"
              style={{ animation: "formEnter 0.3s cubic-bezier(0.16,1,0.3,1) both" }}
              noValidate
            >
              <div>
                <FieldLabel htmlFor="login-email">Email Address</FieldLabel>
                <GlassInput
                  id="login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="email"
                />
              </div>

              <div>
                <FieldLabel htmlFor="login-password">Password</FieldLabel>
                <GlassInput
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="pr-12"
                >
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className={EYE_CLS}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </GlassInput>
              </div>

              <button
                type="submit"
                disabled={loading || !appRunning}
                aria-busy={loading}
                className="relative w-full flex items-center justify-center gap-2.5 overflow-hidden text-white font-bold py-3.5 px-4 rounded-xl transition-all duration-300 disabled:opacity-60 disabled:cursor-not-allowed hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60"
                style={{
                  background: "linear-gradient(135deg, #9a3412 0%, #c2410c 100%)",
                  boxShadow: loading ? "none" : "0 0 24px rgba(234,88,12,0.35), 0 4px 12px rgba(0,0,0,0.3)",
                }}
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span className="relative z-10 text-base">
                  {loading ? "Signing in…" : "Sign In"}
                </span>
              </button>

              <div className="flex flex-col items-center">
                {resetWaiting && (
                  <button type="button" onClick={continueReset} className={`${LINK_CLS} font-semibold`}>
                    Continue your password reset
                  </button>
                )}
                <button type="button" onClick={handleForgotPassword} className={LINK_CLS}>
                  Forgot your password?
                </button>
              </div>
            </form>
          )}

          {/* ── 2. Request Reset Form ───────────────────────────────── */}
          {mode === "request_reset" && (
            <form
              onSubmit={handleRequestReset}
              className="space-y-5 relative z-10"
              style={{ animation: "formEnter 0.3s cubic-bezier(0.16,1,0.3,1) both" }}
              noValidate
            >
              <div className="text-center space-y-1 mb-2">
                <div className="w-10 h-10 rounded-full bg-orange-500/10 border border-orange-500/30 flex items-center justify-center mx-auto text-orange-400 mb-2">
                  <KeyRound className="h-5 w-5" />
                </div>
                <h2 ref={headingRef} tabIndex={-1} className="outline-none text-lg font-bold text-white tracking-tight">Request Password Reset</h2>
                <p className="text-sm text-gray-300 leading-relaxed">
                  Enter the email you sign in with. An administrator has to approve before you can set a new password.
                </p>
              </div>

              <div>
                <FieldLabel htmlFor="reset-email">Your Email</FieldLabel>
                <GlassInput
                  id="reset-email"
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="email"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="relative w-full flex items-center justify-center gap-2.5 overflow-hidden text-white font-bold py-3.5 px-4 rounded-xl transition-all duration-300 disabled:opacity-60 disabled:cursor-not-allowed hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60"
                style={{
                  background: "linear-gradient(135deg, #9a3412 0%, #c2410c 100%)",
                  boxShadow: loading ? "none" : "0 0 24px rgba(234,88,12,0.35), 0 4px 12px rgba(0,0,0,0.3)",
                }}
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span className="relative z-10 text-base">
                  {loading ? "Sending request…" : "Ask an administrator"}
                </span>
              </button>

              <button
                type="button"
                onClick={switchToLogin}
                className="min-h-11 w-full text-center text-sm text-gray-300 hover:text-white transition-colors"
              >
                Cancel
              </button>
            </form>
          )}

          {/* ── 3. Waiting for an administrator ──────── */}
          {mode === "waiting_approval" && (
            <div
              className="space-y-6 relative z-10 text-center py-2"
              style={{ animation: "formEnter 0.3s cubic-bezier(0.16,1,0.3,1) both" }}
            >
              {/* Radar pulse animation */}
              <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                <div
                  className="absolute inset-0 rounded-full border-2 border-orange-500/30 animate-ping"
                  style={{ animationDuration: "3s" }}
                />
                <div
                  className="absolute inset-2 rounded-full border border-orange-500/50 animate-pulse"
                  style={{ animationDuration: "2s" }}
                />
                <div className="relative w-12 h-12 rounded-full bg-orange-500/20 border border-orange-500/50 flex items-center justify-center text-orange-400 shadow-[0_0_20px_rgba(234,88,12,0.4)]">
                  <Clock className="h-6 w-6 animate-pulse" />
                </div>
              </div>

              <div className="space-y-2">
                <h2 ref={headingRef} tabIndex={-1} className="outline-none text-xl font-bold text-white tracking-tight">Waiting for approval</h2>
                {/* The server never says whether an email has an account, so neither does this. */}
                <p className="text-sm text-gray-300 leading-relaxed px-2">
                  If <strong className="break-all text-orange-300 font-semibold">{resetEmail || "this email"}</strong> belongs
                  to an active account, administrators have been asked to approve a reset.
                </p>
                <button type="button" onClick={openResetForm} className={LINK_CLS}>
                  Not your email? Change it
                </button>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-left space-y-2">
                <p role="status" className={`flex items-center gap-2 text-sm font-semibold ${online && !resetCheckFailed ? "text-gray-200" : "text-warning"}`}>
                  {online && !resetCheckFailed
                    ? "This page checks for you"
                    : <><WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />{online ? "Could not check just now, still trying" : "No connection, still trying"}</>}
                </p>
                <p className="text-sm text-gray-300 leading-relaxed">
                  You can close the app and come back here within 2 hours. Once an administrator approves, you set a new
                  password on this phone or computer.
                </p>
              </div>

              <button
                type="button"
                onClick={switchToLogin}
                className="min-h-11 w-full text-center text-sm text-gray-200 hover:text-white transition-colors border border-white/10 rounded-xl hover:bg-white/5"
              >
                Back to sign in
              </button>
            </div>
          )}

          {/* ── 4. Set New Password Form (Approved) ─────────────────── */}
          {mode === "reset_password" && (
            <form
              onSubmit={handleConfirmReset}
              className="space-y-5 relative z-10"
              style={{ animation: "formEnter 0.3s cubic-bezier(0.16,1,0.3,1) both" }}
              noValidate
            >
              <div className="text-center space-y-1 mb-2">
                <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400 mb-2">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <span className="inline-block px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  Request Approved
                </span>
                <h2 ref={headingRef} tabIndex={-1} className="outline-none text-xl font-bold text-white tracking-tight mt-1">Create New Password</h2>
                <p className="text-sm text-gray-300 leading-relaxed">
                  Choose a new secure password for <strong className="text-white">{resetEmail}</strong>.
                </p>
              </div>

              <div>
                <FieldLabel htmlFor="new-password">New Password</FieldLabel>
                <GlassInput
                  id="new-password"
                  type={showNewPassword ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                  className="pr-12"
                  describedBy="new-password-note"
                >
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    className={EYE_CLS}
                    aria-label={showNewPassword ? "Hide password" : "Show password"}
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </GlassInput>
                <FieldNote id="new-password-note" hint={PASSWORD_HINT} />
              </div>

              <div>
                <FieldLabel htmlFor="confirm-password">Confirm Password</FieldLabel>
                <GlassInput
                  id="confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  placeholder="Re-enter new password"
                  autoComplete="new-password"
                  className="pr-12"
                >
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className={EYE_CLS}
                    aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                  >
                    {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </GlassInput>
              </div>

              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="relative w-full flex items-center justify-center gap-2.5 overflow-hidden text-white font-bold py-3.5 px-4 rounded-xl transition-all duration-300 disabled:opacity-60 disabled:cursor-not-allowed hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60"
                style={{
                  background: "linear-gradient(135deg, #15803d 0%, #16a34a 100%)",
                  boxShadow: loading ? "none" : "0 0 24px rgba(22,163,74,0.35), 0 4px 12px rgba(0,0,0,0.3)",
                }}
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span className="relative z-10 text-base">
                  {loading ? "Updating Password…" : "Save New Password"}
                </span>
              </button>
            </form>
          )}

          {/* ── 5. Rejected View ────────────────────────────────────── */}
          {mode === "rejected" && (
            <div
              className="space-y-6 relative z-10 text-center py-2"
              style={{ animation: "formEnter 0.3s cubic-bezier(0.16,1,0.3,1) both" }}
            >
              <div className="w-12 h-12 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto text-rose-400">
                <ShieldAlert className="h-6 w-6" />
              </div>

              <div className="space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-rose-500/15 text-rose-400 border border-rose-500/30">
                  Request Declined
                </span>
                <h2 ref={headingRef} tabIndex={-1} className="outline-none text-xl font-bold text-white tracking-tight">Reset not approved</h2>
                <p className="text-sm text-gray-300 leading-relaxed px-2">
                  An administrator has declined the reset request for{" "}
                  <strong className="text-white font-semibold">{resetEmail}</strong>.
                </p>
                {rejectionReason && (
                  <p className="mt-2 text-xs text-rose-300/90 bg-rose-950/40 border border-rose-500/20 p-2.5 rounded-lg">
                    Note: {rejectionReason}
                  </p>
                )}
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={() => closeDeclinedReset(openResetForm)}
                  className="min-h-11 w-full text-center text-sm font-semibold px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white transition-colors"
                >
                  Send another request
                </button>
                <button
                  type="button"
                  onClick={() => closeDeclinedReset(switchToLogin)}
                  className="min-h-11 w-full text-center text-sm text-gray-300 hover:text-white transition-colors"
                >
                  Back to sign in
                </button>
              </div>
            </div>
          )}

          {/* ── 6. Signup Form ────────────────────────────────────────── */}
          {mode === "signup" && (
            <form
              id="signup-form"
              onSubmit={handleSignup}
              className="space-y-4 relative z-10"
              style={{ animation: "formEnter 0.3s cubic-bezier(0.16,1,0.3,1) both" }}
              noValidate
            >
              {/* Row: name + phone */}
              <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
                <div>
                  <FieldLabel htmlFor="signup-name">Full Name</FieldLabel>
                  <GlassInput
                    id="signup-name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    placeholder="Amina Okafor"
                    autoComplete="name"
                    invalid={!!problems.fullName}
                    describedBy={problems.fullName ? "signup-name-note" : undefined}
                  />
                  <FieldNote id="signup-name-note" error={problems.fullName} />
                </div>
                <div>
                  <FieldLabel htmlFor="signup-phone">Phone (optional)</FieldLabel>
                  <GlassInput
                    id="signup-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+234 800 000 0000"
                    autoComplete="tel"
                    inputMode="tel"
                  />
                </div>
              </div>

              <div>
                <FieldLabel htmlFor="signup-email">Email Address</FieldLabel>
                <GlassInput
                  id="signup-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="email"
                  invalid={!!problems.email}
                  describedBy={problems.email ? "signup-email-note" : undefined}
                />
                <FieldNote id="signup-email-note" error={problems.email} />
              </div>

              <div>
                <FieldLabel htmlFor="signup-password">Password</FieldLabel>
                <GlassInput
                  id="signup-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  invalid={!!problems.password}
                  describedBy="signup-password-note"
                  autoComplete="new-password"
                  className="pr-12"
                >
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className={EYE_CLS}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </GlassInput>
                <FieldNote id="signup-password-note" error={problems.password} hint={PASSWORD_HINT} />
              </div>

              {/* Row: Oscar + Team */}
              <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
                <div>
                  <FieldLabel htmlFor="signup-oscar">Unit (if known)</FieldLabel>
                  <GlassSelect
                    id="signup-oscar"
                    value={oscar}
                    onChange={(e) => setOscar(e.target.value)}
                  >
                    <option value="" className="bg-gray-900 text-gray-400">
                      Select…
                    </option>
                    {OSCAR_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value} className="bg-gray-900 text-white">
                        {o.label}
                      </option>
                    ))}
                  </GlassSelect>
                </div>
                <div>
                  <FieldLabel htmlFor="signup-team">Team (if known)</FieldLabel>
                  <GlassSelect
                    id="signup-team"
                    value={team}
                    onChange={(e) => setTeam(e.target.value)}
                  >
                    <option value="" className="bg-gray-900 text-gray-400">
                      Select…
                    </option>
                    {TEAM_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value} className="bg-gray-900 text-white">
                        {t.label}
                      </option>
                    ))}
                  </GlassSelect>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="relative w-full flex items-center justify-center gap-2.5 overflow-hidden rounded-xl py-3.5 px-4 text-white font-bold transition-all duration-200 border border-white/15 hover:bg-white/15 hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:opacity-60 disabled:cursor-not-allowed"
                style={{ background: "rgba(255,255,255,0.08)" }}
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span className="text-base">
                  {loading ? "Submitting…" : "Submit Request"}
                </span>
              </button>
            </form>
          )}

          {/* ── 7. Request received ─────────────────────────────────── */}
          {mode === "signup_received" && (
            <div className="relative z-10 space-y-4 py-2 text-center">
              <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden="true" />
              <h2 ref={headingRef} tabIndex={-1} className="outline-none text-xl font-bold tracking-tight text-foreground">Request received</h2>
              <p className="text-sm leading-relaxed text-foreground">
                An administrator must approve your account before you can sign in
                {email.trim() ? <> as <strong className="break-all font-semibold">{email.trim().toLowerCase()}</strong></> : null}.
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                You can close this page. If you hear nothing, ask the person who invited you.
              </p>
              <button
                type="button"
                onClick={switchToLogin}
                className="min-h-11 w-full rounded-xl border border-white/10 text-sm font-semibold text-foreground transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
              >
                Back to sign in
              </button>
            </div>
          )}

          {/* Under the button that was tapped, whichever form it is on. */}
          {!online && mode !== "waiting_approval" && mode !== "signup_received" && (
            <p role="status" className="mt-4 flex items-start gap-2 text-sm leading-6 text-warning">
              <WifiOff className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
              You are offline. This needs a connection.
            </p>
          )}

          {formError && (
            <p
              ref={errorRef}
              role="alert"
              className="mt-4 rounded-lg border border-red-400/40 bg-red-950/40 p-3 text-sm leading-6 text-red-100"
            >
              {formError}
            </p>
          )}

          {formNotice && (
            <p
              role="status"
              className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/40 p-3 text-sm leading-6 text-emerald-100 flex items-start gap-2"
            >
              <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              <span>{formNotice}</span>
            </p>
          )}

          {/* ── Footer ──────────────────────────────────────────────── */}
          <p className="mt-6 text-center text-xs text-gray-300 relative z-10">
            Every account is approved by an administrator.
          </p>
        </div>
      </div>

      {/* ── CSS for keyframes ─────────────────────────────────────── */}
      <style>{`
        @keyframes cardEnter {
          from { opacity: 0; transform: translateY(16px) scale(0.98); }
          to   { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes formEnter {
          from { opacity: 0; transform: translateY(6px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes floatBlob1 {
          from { transform: translate(0, 0) scale(1); }
          to   { transform: translate(4%, 3%) scale(1.05); }
        }
        @keyframes floatBlob2 {
          from { transform: translate(0, 0) scale(1); }
          to   { transform: translate(-4%, -3%) scale(1.08); }
        }
      `}</style>
    </main>
  );
}
