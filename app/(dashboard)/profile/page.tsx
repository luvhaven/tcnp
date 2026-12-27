"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useQueryClient } from "@tanstack/react-query"
import { motion } from "framer-motion"
import { toast } from "sonner"
import { notifyError } from '@/lib/notify'
import { mustSave } from '@/lib/save-check'
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser, type CurrentUser } from "@/hooks/useCurrentUser"
import { useMyUnitMemberships } from "@/hooks/useUnitAccess"
import { oscarLabel, unitSlugForOscarLabel } from "@/lib/second-oscar"
import { cn, normalizeOscarLabel } from "@/lib/utils"
import {
  birthdayFrom, birthdayParts, changedProfileFields, computeProfileCompletion, daysInBirthMonth, requiresProtocolTeam,
  type OwnProfileField, type ProfileEdits, type ProfileFields,
} from "@/lib/profile-completion"
import { LocationSharingControl } from "@/components/tracking/LocationSharingControl"
import { BackgroundTrackerControl } from "@/components/tracking/BackgroundTrackerControl"
import { DeviceNotificationControl } from "@/components/notifications/DeviceNotificationControl"
import { CompletionRing } from "@/components/profile/CompletionRing"
import { useCelebrate } from "@/components/providers/CelebrateProvider"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { HeadshotCropDialog } from "@/components/profile/HeadshotCropDialog"
import { looksLikeImage, uploadErrorForUser } from "@/lib/headshot-image"
import { PHOTO_CACHE_SECONDS } from "@/lib/photo-upload"
import { uploadPhotoWithThumb } from "@/lib/photo-thumb-upload"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { ErrorState } from "@/components/ui/error-state"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Camera, Loader2, CheckCircle2, Circle, ShieldCheck, KeyRound, User, Phone,
  Mail, MapPin, Cake, Briefcase, Sparkles, Save, Hourglass, ChevronRight,
} from "lucide-react"

// ─── Singleton client ───
const supabase = createClient()

function initials(name?: string | null, email?: string | null) {
  if (name) {
    const parts = name.trim().split(" ")
    return (parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase()
  }
  return (email ?? "??").slice(0, 2).toUpperCase()
}

const GENDERS = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "prefer_not_to_say", label: "Prefer not to say" },
]

/** "Team Strength" for a protocol team; any other value, such as executive, by its own name. */
function teamLabel(team?: string | null) {
  if (!team) return "Not assigned"
  const name = team.charAt(0).toUpperCase() + team.slice(1).replace(/_/g, " ")
  return ["strength", "wisdom", "swift"].includes(team) ? `Team ${name}` : name
}

/** Where each item of the checklist is filled in. The headshot opens the photo picker instead. */
const FIELD_IDS: Partial<Record<keyof ProfileFields, string>> = {
  full_name: "profile-full-name",
  phone: "profile-phone",
  date_of_birth: "profile-birth-month",
  gender: "profile-gender",
  city: "profile-city",
  local_government_area: "profile-lga",
  state: "profile-state",
  nearest_bus_stop_landmark: "profile-landmark",
  bio: "profile-bio",
}

function goToField(id?: string) {
  const field = id ? document.getElementById(id) : null
  field?.scrollIntoView?.({ block: "center" })
  field?.focus({ preventScroll: true })
}

/** What the officer has typed and not saved. Everything else on the page is the record itself. */
type Draft = {
  officerId: string
  edits: ProfileEdits
  /** A birthday with only its month or only its day chosen so far. */
  birth: { month: string; day: string } | null
}

const MONTHS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
]

export default function ProfilePage() {
  const { data: currentUser, isLoading, isRefetching, refetch } = useCurrentUser()
  // A second Oscar is a unit membership; the sidebar has already loaded these.
  const { memberships } = useMyUnitMemberships()
  const firstOscarSlug = unitSlugForOscarLabel(normalizeOscarLabel(currentUser?.oscar))
  const otherOscars = useMemo(
    () => Array.from(new Set(memberships.map((membership) => membership.slug))).filter((slug) => slug !== firstOscarSlug).sort(),
    [memberships, firstOscarSlug],
  )
  const queryClient = useQueryClient()
  const celebrate = useCelebrate()
  const confirm = useConfirm()
  const fileRef = useRef<HTMLInputElement>(null)

  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [nameError, setNameError] = useState("")
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [cropOpen, setCropOpen] = useState(false)

  // The page opens on the copy this phone remembers, and the current record
  // follows. Only what the officer has typed is kept over it, so a number
  // corrected on another device is shown here and is never put back.
  const saved = useMemo<ProfileFields>(() => ({
    ...currentUser,
    oscar: normalizeOscarLabel(currentUser?.oscar),
  }), [currentUser])
  const mine = draft && draft.officerId === currentUser?.id ? draft : null
  const edits = mine?.edits
  const form = useMemo<ProfileFields>(() => ({ ...saved, ...edits }), [saved, edits])
  const photoUrl = currentUser?.photo_url ?? null
  const changes = useMemo(() => changedProfileFields(edits ?? {}, saved), [edits, saved])
  const unfinishedBirthday = mine?.birth ?? null
  const dirty = Object.keys(changes).length > 0 || unfinishedBirthday !== null

  const change = (next: (previous: Draft) => Partial<Draft>) => {
    const officerId = currentUser?.id
    if (!officerId) return
    setDraft(previous => {
      const base = previous?.officerId === officerId ? previous : { officerId, edits: {}, birth: null }
      return { ...base, ...next(base) }
    })
  }
  const set = (key: OwnProfileField, value: string | null) =>
    change(previous => {
      const next = { ...previous.edits, [key]: value }
      // Typed back to what is on the record: no longer an edit, so a newer record may replace it.
      if ((value ?? "") === (saved[key] ?? "")) delete next[key]
      return { edits: next }
    })

  const { month: monthVal, day: dayVal } = unfinishedBirthday ?? birthdayParts(form.date_of_birth)
  const handleBirthdayChange = (month: string, day: string) => {
    const birthday = birthdayFrom(month, day)
    change(previous => {
      const next = { ...previous.edits }
      if (birthday) next.date_of_birth = birthday
      else delete next.date_of_birth
      return { edits: next, birth: birthday ? null : { month, day } }
    })
  }

  // Leaving with details not saved: ask first. A tap on any link of the app is
  // held here, and followed if the officer still wants to go.
  useEffect(() => {
    if (!dirty) return
    let leaving = false
    const onClick = (event: MouseEvent) => {
      if (leaving || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!link || link.target === "_blank" || link.hasAttribute("download") || link.origin !== window.location.origin || link.pathname === window.location.pathname) return
      event.preventDefault()
      event.stopPropagation()
      void confirm({
        title: "Leave without saving?",
        message: "The details you changed on this page have not been saved.",
        confirmText: "Leave",
        cancelText: "Stay here",
      }).then(leave => {
        if (!leave) return
        leaving = true
        if (link.isConnected) link.click()
        else window.location.assign(link.href)
      })
    }
    document.addEventListener("click", onClick, true)
    return () => document.removeEventListener("click", onClick, true)
  }, [dirty, confirm])

  const completion = useMemo(() => computeProfileCompletion(form), [form])

  // Oscar and team are assigned by someone else, so reminding the officer to
  // "add" them would send them in circles.
  const stillToAdd = completion.toFill
  const requiredLeft = stillToAdd.filter(spec => spec.required)
  const blank = new Set(stillToAdd.map(spec => spec.key))
  const labels = (specs: typeof stillToAdd) => specs.map(spec => spec.label).join(", ")

  /** The date the profile was first complete, for the record about to be saved. */
  const completedAt = (next: ProfileFields) =>
    computeProfileCompletion(next).isComplete ? currentUser?.profile_completed_at ?? new Date().toISOString() : null

  /** Puts what was just saved on every screen at once; the fresh read follows. */
  const showSaved = (values: Partial<CurrentUser>) => {
    queryClient.setQueryData<CurrentUser | null>(["currentUser"], old => old ? { ...old, ...values } : old)
    queryClient.invalidateQueries({ queryKey: ["currentUser"] })
  }

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Reset the input so choosing the same file again still fires onChange
    e.target.value = ""
    if (!file) return
    // Some phones give HEIC photos an empty type, so the name is checked too.
    if (!looksLikeImage(file)) { toast.error("Please choose a photo (JPG or PNG)."); return }
    if (file.size > 15 * 1024 * 1024) { toast.error("This photo is over 15 MB. Choose a smaller photo, or take a screenshot of it and use that."); return }
    // Full-length or group photos are common here — open the cropper so the
    // officer can isolate just the headshot before it's uploaded.
    setPendingFile(file)
    setCropOpen(true)
  }

  const handleCroppedUpload = async (blob: Blob) => {
    if (!currentUser) return
    setCropOpen(false)
    setUploading(true)
    try {
      // Stored with a small copy for lists (lib/photo-thumb.ts).
      const put = (to: string, file: Blob) => supabase.storage.from("avatars").upload(to, file, { contentType: file.type, cacheControl: PHOTO_CACHE_SECONDS, upsert: true })
      const { path, error: upErr } = await uploadPhotoWithThumb(put, `${currentUser.id}/headshot-${Date.now()}`, blob)
      if (upErr) throw uploadErrorForUser(upErr)
      const url = supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl
      // Persist immediately so the headshot survives even if they don't hit Save
      // A photo can complete the profile but never undo that, so the date is only ever added here.
      const completed = completedAt({ ...saved, photo_url: url })
      const values = { photo_url: url, ...(completed ? { profile_completed_at: completed } : {}) }
      await mustSave(supabase.from("users").update({ ...values, updated_at: new Date().toISOString() }).eq("id", currentUser.id).select("id"))
      showSaved(values)
      if (completed && !currentUser.profile_completed_at) celebrate("Profile complete. Thank you!")
      else toast.success("Headshot updated")
    } catch (err) {
      notifyError(err, "Your headshot couldn't be uploaded. Check your connection and try again.", { tags: { area: "profile-headshot" } })
    } finally {
      setUploading(false)
      setPendingFile(null)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentUser || saving) return
    // The record cannot be without a name: sending a blank one lost the whole save.
    if (!form.full_name?.trim()) {
      setNameError("Enter your full name")
      goToField("profile-full-name")
      return
    }
    if (!Object.keys(changes).length) {
      if (unfinishedBirthday) goToField(unfinishedBirthday.month ? "profile-birth-day" : "profile-birth-month")
      return
    }
    setSaving(true)
    try {
      const sent = edits ?? {}
      // changedProfileFields never leaves a blank name in, checked above.
      const values = { ...changes, profile_completed_at: completedAt({ ...saved, ...changes }) } as Partial<CurrentUser>
      await mustSave(
        supabase.from("users").update({ ...values, updated_at: new Date().toISOString() } as any).eq("id", currentUser.id).select("id"),
      )
      showSaved(values)
      // Anything typed while this was being sent is still unsaved.
      change(previous => ({
        edits: Object.fromEntries(Object.entries(previous.edits).filter(([key, value]) => value !== sent[key as OwnProfileField])),
      }))

      if (values.profile_completed_at && !currentUser.profile_completed_at) {
        celebrate("Profile complete. Thank you!")
      } else {
        const description = unfinishedBirthday
          ? "Your birthday is not saved yet: choose both the month and the day."
          // Saving is never blocked; this is only a nudge towards 100%.
          : stillToAdd.length ? `Still to add: ${labels(stillToAdd)}` : undefined
        toast.success("Profile saved", { description, duration: description ? 8000 : undefined })
      }
    } catch (err) {
      notifyError(err, "Your profile could not be saved. Your changes are still here; please try again.")
    } finally {
      setSaving(false)
    }
  }

  if (isLoading) {
    return <div className="flex items-center justify-center py-24" aria-label="Loading your profile"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" /></div>
  }

  // The read failed (or came back empty): say so instead of spinning forever.
  if (!currentUser) {
    return (
      <ErrorState
        className="mx-auto max-w-xl rounded-xl border"
        title="Your profile could not be loaded"
        description="Check your connection and try again."
        onRetry={() => void refetch()}
        retrying={isRefetching}
      />
    )
  }

  const ROLE_LABELS: Record<string, string> = {
    noscar_den: "November (Den)",
    head_noscar_den: "Head, November (Den)",
    noscar_nest: "November (Nest)",
    head_noscar_nest: "Head, November (Nest)",
    hospitality_oscar: "November (Nest)",
    head_hospitality_oscar: "Head, November (Nest)",
  }
  const roleLabel = ROLE_LABELS[currentUser.role ?? ""] ?? (currentUser.role ?? "").replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase())

  return (
    <div className="space-y-6 page-enter">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl border bg-card p-6">
        <div className="absolute -right-10 -top-16 h-56 w-56 rounded-full bg-primary/10 blur-3xl" />
        <div className="relative z-10 flex flex-col items-center gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
            {/* Headshot with upload */}
            <div className="relative">
              <Avatar className="h-24 w-24 border-4 border-border shadow-xl">
                {photoUrl ? <AvatarImage src={photoUrl} full className="object-cover" /> : <AvatarFallback className="bg-primary/15 text-2xl font-semibold text-primary">{initials(currentUser.full_name, currentUser.email)}</AvatarFallback>}
              </Avatar>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="absolute -bottom-2 -right-2 flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-2 ring-background transition-all hover:brightness-110 disabled:opacity-60"
                aria-label="Change headshot"
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
              </button>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFileSelected} />
            </div>
            <div className="text-center sm:text-left">
              <h1 className="text-2xl font-bold tracking-tight">{currentUser.full_name || "Your Name"}</h1>
              <p className="text-sm text-muted-foreground">{currentUser.email}</p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                {currentUser.role && <Badge className="border-0 bg-primary-wash text-primary uppercase text-caption tracking-wide">{roleLabel}</Badge>}
                {normalizeOscarLabel(currentUser.oscar) && <Badge variant="outline" className="text-caption">{normalizeOscarLabel(currentUser.oscar)}</Badge>}
                {otherOscars.map((slug) => <Badge key={slug} variant="outline" className="text-caption">{oscarLabel(slug)}</Badge>)}
                {currentUser.team && <Badge variant="outline" className="text-caption uppercase">{currentUser.is_team_head ? '★ ' : ''}{currentUser.team}</Badge>}
              </div>
            </div>
          </div>

          {/* Completion ring */}
          <div className="flex flex-col items-center gap-1">
            <CompletionRing percent={completion.percent} />
            {completion.officerDone ? (
              <span className="flex items-center gap-1 text-caption text-success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {completion.percent === 100 ? "Profile complete" : "Required details done"}</span>
            ) : (
              <span className="text-caption text-muted-foreground">{requiredLeft.length} required left</span>
            )}
          </div>
        </div>
        {!photoUrl && (
          <Button type="button" className="relative z-10 mt-5 w-full gap-2 sm:w-auto" onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
            {uploading ? "Uploading…" : "Add your photo"}
          </Button>
        )}
      </div>

      {/* Completion checklist (only while incomplete) */}
      {!completion.officerDone && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="border-warning/50 bg-warning/5">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-warning" aria-hidden="true" /> Complete your profile
              </CardTitle>
              <CardDescription>Command uses these details to assign you and to reach you. Tap one to fill it in.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {stillToAdd.map(spec => (
                  <li key={spec.key}>
                    <button
                      type="button"
                      onClick={() => spec.key === "photo_url" ? fileRef.current?.click() : goToField(FIELD_IDS[spec.key])}
                      className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    >
                      <Circle className={cn("h-3.5 w-3.5 shrink-0", spec.required ? "text-warning" : "text-muted-foreground")} aria-hidden="true" />
                      <span className={spec.required ? "font-medium" : "text-muted-foreground"}>{spec.label}</span>
                      {spec.required && <Badge variant="outline" className="border-warning/50 text-caption uppercase text-warning">required</Badge>}
                      <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {completion.waitingFor.length > 0 && (
        <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
          <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span><span className="font-medium">Waiting for an administrator to assign: </span>{labels(completion.waitingFor)}. There is nothing for you to do.</span>
        </p>
      )}

      {/* Edit form */}
      <form onSubmit={handleSave} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><User className="h-4 w-4 text-primary" /> Identity</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" icon={User} htmlFor="profile-full-name" required blank={blank.has("full_name")} error={nameError}>
              <Input id="profile-full-name" autoComplete="name" value={form.full_name ?? ""} onChange={e => { set("full_name", e.target.value); setNameError("") }} placeholder="John Doe" aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? "profile-full-name-error" : undefined} />
            </Field>
            <Field label="Oscar unit" icon={Briefcase} htmlFor="profile-oscar" required>
              <Input id="profile-oscar" value={form.oscar ?? "Not assigned"} disabled className="opacity-75" aria-describedby="profile-oscar-hint" />
              <p id="profile-oscar-hint" className="mt-1 text-caption text-muted-foreground">
                Unit assignments are managed by your Head of Unit or an administrator.
              </p>
            </Field>
            <Field label="Phone" icon={Phone} htmlFor="profile-phone" required blank={blank.has("phone")}>
              <Input id="profile-phone" type="tel" inputMode="tel" autoComplete="tel" value={form.phone ?? ""} onChange={e => set("phone", e.target.value)} placeholder="+234 800 000 0000" />
            </Field>
            <Field label="Email" icon={Mail} htmlFor="profile-email">
              <Input id="profile-email" value={currentUser.email ?? ""} disabled className="opacity-70" />
            </Field>
            <Field label="Protocol team" icon={ShieldCheck} htmlFor="profile-team" required={requiresProtocolTeam(currentUser.role)}>
              <Input id="profile-team" value={teamLabel(form.team)} disabled className="opacity-75" aria-describedby="profile-team-hint" />
              <p id="profile-team-hint" className="mt-1 text-caption text-muted-foreground">
                {requiresProtocolTeam(currentUser.role)
                  ? "Prayer and protocol teams are assigned by Welfare or an administrator."
                  : "A protocol team is not required for your role."}
              </p>
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Cake className="h-4 w-4 text-primary" /> Personal</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Birthday" icon={Cake} htmlFor="profile-birth-month" blank={blank.has("date_of_birth")}>
              {/* The select reports a blank by itself when its value or its list of days
                  changes underneath it. That is not a choice, so it is ignored. */}
              <div className="grid grid-cols-2 gap-2">
                <Select value={monthVal} onValueChange={v => { if (v) handleBirthdayChange(v, dayVal) }}>
                  <SelectTrigger id="profile-birth-month" aria-label="Birthday month"><SelectValue placeholder="Month" /></SelectTrigger>
                  <SelectContent>
                    {MONTHS.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={dayVal} onValueChange={v => { if (v) handleBirthdayChange(monthVal, v) }}>
                  <SelectTrigger id="profile-birth-day" aria-label="Birthday day" aria-describedby={unfinishedBirthday ? "profile-birthday-note" : undefined}><SelectValue placeholder="Day" /></SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: daysInBirthMonth(monthVal) }, (_, i) => {
                      const val = String(i + 1).padStart(2, "0")
                      return <SelectItem key={val} value={val}>{i + 1}</SelectItem>
                    })}
                  </SelectContent>
                </Select>
              </div>
              {unfinishedBirthday && (
                <p id="profile-birthday-note" role="status" className="text-sm text-warning">
                  {unfinishedBirthday.month ? "Choose the day too." : "Choose the month too."}
                </p>
              )}
            </Field>
            <Field label="Gender" icon={User} htmlFor="profile-gender" blank={blank.has("gender")}>
              <Select value={form.gender ?? ""} onValueChange={v => { if (v) set("gender", v) }}>
                <SelectTrigger id="profile-gender"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {GENDERS.map(g => <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="City" icon={MapPin} htmlFor="profile-city" blank={blank.has("city")}>
              <Input id="profile-city" autoComplete="address-level2" value={form.city ?? ""} onChange={e => set("city", e.target.value)} placeholder="Lagos" />
            </Field>
            <Field label="Local government area" icon={MapPin} htmlFor="profile-lga" blank={blank.has("local_government_area")}>
              <Input id="profile-lga" autoComplete="address-level2" value={form.local_government_area ?? ""} onChange={e => set("local_government_area", e.target.value)} placeholder="e.g. Ikeja" />
            </Field>
            <Field label="State" icon={MapPin} htmlFor="profile-state" blank={blank.has("state")}>
              <Input id="profile-state" autoComplete="address-level1" value={form.state ?? ""} onChange={e => set("state", e.target.value)} placeholder="e.g. Lagos" />
            </Field>
            <Field label="Nearest bus stop / landmark" icon={MapPin} htmlFor="profile-landmark" blank={blank.has("nearest_bus_stop_landmark")}>
              <Input id="profile-landmark" value={form.nearest_bus_stop_landmark ?? ""} onChange={e => set("nearest_bus_stop_landmark", e.target.value)} placeholder="e.g. Allen Junction" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Short bio" icon={Sparkles} htmlFor="profile-bio" blank={blank.has("bio")}>
                <Textarea id="profile-bio" rows={3} value={form.bio ?? ""} onChange={e => set("bio", e.target.value)} placeholder="A sentence or two about your protocol experience…" />
              </Field>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><MapPin className="h-4 w-4 text-primary" aria-hidden="true" /> Location & notifications</CardTitle>
          </CardHeader>
          <CardContent>
            <LocationSharingControl />
            <BackgroundTrackerControl className="my-4" />
            <DeviceNotificationControl />
          </CardContent>
        </Card>

        {stillToAdd.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/5 px-3 py-2.5 text-sm">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <p>
              <span className="font-medium">Still to add: </span>
              {labels(stillToAdd)}.
              <span className="text-muted-foreground"> You can save now and add {stillToAdd.length === 1 ? "it" : "these"} later.</span>
            </p>
          </div>
        )}

        {/* On a phone the save bar stays in reach, just above the bottom tab
            bar (--bottom-nav-h, globals.css), while the form scrolls. It is there
            only while there is something to save. */}
        {(dirty || saving) && (
        <div className="sticky bottom-[calc(var(--bottom-nav-h)+var(--safe-bottom)+0.75rem)] z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background/95 p-2 pl-3 shadow-elevation-md backdrop-blur-md sm:static sm:z-auto sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none">
          <p role="status" className="text-sm font-medium">Unsaved changes</p>
          <Button type="submit" className="gap-2" disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
            {saving ? "Saving…" : "Save Profile"}
          </Button>
        </div>
        )}
      </form>

      <Link href="/change-password" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <KeyRound className="h-4 w-4" aria-hidden="true" /> Change password
      </Link>

      <HeadshotCropDialog
        file={pendingFile}
        open={cropOpen}
        onClose={() => { setCropOpen(false); setPendingFile(null) }}
        onCropped={handleCroppedUpload}
        onChooseAnother={() => { setCropOpen(false); setPendingFile(null); fileRef.current?.click() }}
      />
    </div>
  )
}

function Field({
  label, icon: Icon, required, blank, error, htmlFor, children,
}: {
  label: string
  icon: React.ComponentType<{ className?: string }>
  required?: boolean
  /** Nothing entered yet: draws a soft gold outline as a reminder, never an error. */
  blank?: boolean
  error?: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("space-y-1.5", blank && "[&_input]:border-warning/70 [&_textarea]:border-warning/70 [&_button]:border-warning/70")}>
      <Label htmlFor={htmlFor} className="flex items-center gap-1.5 text-caption">
        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
        {label}
        {required && <span className="text-warning" aria-hidden="true">*</span>}
        {blank && <span className="font-normal text-warning">· not added yet</span>}
      </Label>
      {children}
      {error && <p id={`${htmlFor}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
