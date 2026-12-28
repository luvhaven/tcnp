"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useQueryClient } from "@tanstack/react-query"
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
import { useCelebrate } from "@/components/providers/CelebrateProvider"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { HeadshotCropDialog } from "@/components/profile/HeadshotCropDialog"
import { looksLikeImage, uploadErrorForUser } from "@/lib/headshot-image"
import { PHOTO_CACHE_SECONDS } from "@/lib/photo-upload"
import { uploadPhotoWithThumb } from "@/lib/photo-thumb-upload"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { ErrorState } from "@/components/ui/error-state"
import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { Section } from "@/components/route/PageParts"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { AlertTriangle, Camera, Check, ChevronRight, Info } from "lucide-react"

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

  const fillIn = (key: keyof ProfileFields) => key === "photo_url" ? fileRef.current?.click() : goToField(FIELD_IDS[key])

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
    return (
      <div className="space-y-6">
        <PageHeader title="My profile" />
        <div role="status" className="rounded-xl bg-card p-4 sm:p-5">
          <span className="sr-only">Loading your profile</span>
          <div aria-hidden="true" className="space-y-6">
            <div className="flex items-center gap-4"><Skeleton className="h-[76px] w-[76px] shrink-0 rounded-full" /><Skeleton className="h-11 w-36" /></div>
            {["w-24", "w-20", "w-16"].map(width => <div key={width} className="space-y-2"><Skeleton className={`h-3.5 ${width}`} /><Skeleton className="h-14 w-full sm:h-11" /></div>)}
          </div>
        </div>
      </div>
    )
  }

  // The read failed (or came back empty): say so instead of spinning forever.
  if (!currentUser) {
    return (
      <div className="space-y-6">
        <PageHeader title="My profile" />
        <ErrorState
          className="rounded-xl bg-card"
          title="Your profile could not be loaded"
          description="Check your connection and try again."
          onRetry={() => void refetch()}
          retrying={isRefetching}
        />
      </div>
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

  const unit = normalizeOscarLabel(currentUser.oscar)

  return (
    <div className="space-y-6">
      <PageHeader
        title={currentUser.full_name || "My profile"}
        description={[currentUser.role && roleLabel, completion.officerDone ? null : `${requiredLeft.length} required left`].filter(Boolean).join(", ")}
      />

      <div className="grid gap-6 nav:grid-cols-[18rem_minmax(0,1fr)] nav:items-start">
        {/* It scrolls by itself where the window is too low to hold it. */}
        <div className="min-w-0 space-y-4 nav:sticky nav:top-[calc(var(--strip-h)+1.25rem)] nav:max-h-[calc(var(--app-h)-var(--strip-h)-2.5rem)] nav:overflow-y-auto">
          <Card>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-4 nav:flex-col nav:items-start">
                <Avatar className="h-[76px] w-[76px] nav:h-32 nav:w-32">
                  {photoUrl ? <AvatarImage src={photoUrl} full className="object-cover" /> : <AvatarFallback className="text-title-lg">{initials(currentUser.full_name, currentUser.email)}</AvatarFallback>}
                </Avatar>
                <div className="min-w-0">
                  <Button type="button" variant={photoUrl ? "outline" : "dark"} onClick={() => fileRef.current?.click()} pending={uploading} className="h-auto min-h-11 whitespace-normal py-2">
                    {!uploading && <Camera aria-hidden="true" />}
                    {uploading ? "Uploading" : photoUrl ? "Change photo" : "Add your photo"}
                  </Button>
                  <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFileSelected} />
                </div>
              </div>
              {(unit || otherOscars.length > 0 || currentUser.team) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {unit && <Badge variant="secondary" className="whitespace-normal">{unit}</Badge>}
                  {otherOscars.map((slug) => <Badge key={slug} variant="secondary" className="whitespace-normal">{oscarLabel(slug)}</Badge>)}
                  {currentUser.team && <Badge variant="secondary" className="whitespace-normal">{teamLabel(currentUser.team)}{currentUser.is_team_head ? ", head" : ""}</Badge>}
                </div>
              )}
              <div>
                <FilledBar percent={completion.percent} />
                <p className="mt-2 flex items-center justify-between gap-3 text-body">
                  {completion.officerDone
                    ? <span className="flex min-w-0 items-center gap-1.5"><Check className="h-[1.125rem] w-[1.125rem] shrink-0 text-success-text" aria-hidden="true" />{completion.percent === 100 ? "Profile complete" : "Required details done"}</span>
                    : <span className="min-w-0">{requiredLeft.length} required left</span>}
                  <span className="shrink-0 font-bold tabular-nums">{completion.percent}%</span>
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Only while something required is missing. */}
          {!completion.officerDone && (
            <Card>
              <CardContent>
                <h2 className="text-title-sm">Complete your profile</h2>
                <p className="mt-1 text-body text-muted-foreground">Command uses these details to assign you and to reach you. Tap one to fill it in.</p>
                <ul className="mt-2 divide-y divide-border">
                  {requiredLeft.map(spec => (
                    <li key={spec.key}>
                      <button type="button" onClick={() => fillIn(spec.key)} className="flex min-h-[52px] w-full items-center gap-2 py-2 text-left">
                        <span className="min-w-0 flex-1">
                          <span className="block text-row">{spec.label}</span>
                          <span className="block text-caption font-semibold text-warning-text">Required</span>
                        </span>
                        <ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
                {/* On a phone the form starts right below and says it beside each empty field. */}
                {stillToAdd.length > requiredLeft.length && (
                  <div className="mt-2 hidden flex-wrap gap-2 border-t pt-3 nav:flex">
                    {stillToAdd.filter(spec => !spec.required).map(spec => (
                      <Button key={spec.key} type="button" variant="outline" onClick={() => fillIn(spec.key)} className="h-auto min-h-11 whitespace-normal px-3 py-1.5 text-body">{spec.label}</Button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {completion.waitingFor.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-card px-3.5 py-3 text-body">
              <Info className="mt-px h-[1.125rem] w-[1.125rem] shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0"><span className="font-semibold">Waiting for an administrator to assign: </span>{labels(completion.waitingFor)}. There is nothing for you to do.</span>
            </p>
          )}
        </div>

        <form onSubmit={handleSave} className="min-w-0 space-y-6">
        <Section title="Identity">
        <Card>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            <Field label="Full name" htmlFor="profile-full-name" required blank={blank.has("full_name")} error={nameError}>
              <Input id="profile-full-name" autoComplete="name" value={form.full_name ?? ""} onChange={e => { set("full_name", e.target.value); setNameError("") }} placeholder="John Doe" aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? "profile-full-name-error" : undefined} />
            </Field>
            <Field label="Oscar unit" htmlFor="profile-oscar" required>
              <Input id="profile-oscar" value={form.oscar ?? "Not assigned"} disabled aria-describedby="profile-oscar-hint" />
              <p id="profile-oscar-hint" className="text-caption text-muted-foreground">
                Unit assignments are managed by your Head of Unit or an administrator.
              </p>
            </Field>
            <Field label="Phone" htmlFor="profile-phone" required blank={blank.has("phone")}>
              <Input id="profile-phone" type="tel" inputMode="tel" autoComplete="tel" value={form.phone ?? ""} onChange={e => set("phone", e.target.value)} placeholder="+234 800 000 0000" />
            </Field>
            <Field label="Email" htmlFor="profile-email">
              <Input id="profile-email" value={currentUser.email ?? ""} disabled />
            </Field>
            <Field label="Protocol team" htmlFor="profile-team" required={requiresProtocolTeam(currentUser.role)}>
              <Input id="profile-team" value={teamLabel(form.team)} disabled aria-describedby="profile-team-hint" />
              <p id="profile-team-hint" className="text-caption text-muted-foreground">
                {requiresProtocolTeam(currentUser.role)
                  ? "Prayer and protocol teams are assigned by Welfare or an administrator."
                  : "A protocol team is not required for your role."}
              </p>
            </Field>
          </CardContent>
        </Card>
        </Section>

        <Section title="Personal">
        <Card>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            <Field label="Birthday" htmlFor="profile-birth-month" blank={blank.has("date_of_birth")}>
              {/* The select reports a blank by itself when its value or its list of days
                  changes underneath it. That is not a choice, so it is ignored. */}
              <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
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
                <p id="profile-birthday-note" role="status" className="text-caption font-semibold text-warning-text">
                  {unfinishedBirthday.month ? "Choose the day too." : "Choose the month too."}
                </p>
              )}
            </Field>
            <Field label="Gender" htmlFor="profile-gender" blank={blank.has("gender")}>
              <Select value={form.gender ?? ""} onValueChange={v => { if (v) set("gender", v) }}>
                <SelectTrigger id="profile-gender"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {GENDERS.map(g => <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="City" htmlFor="profile-city" blank={blank.has("city")}>
              <Input id="profile-city" autoComplete="address-level2" value={form.city ?? ""} onChange={e => set("city", e.target.value)} placeholder="Lagos" />
            </Field>
            <Field label="Local government area" htmlFor="profile-lga" blank={blank.has("local_government_area")}>
              <Input id="profile-lga" autoComplete="address-level2" value={form.local_government_area ?? ""} onChange={e => set("local_government_area", e.target.value)} placeholder="e.g. Ikeja" />
            </Field>
            <Field label="State" htmlFor="profile-state" blank={blank.has("state")}>
              <Input id="profile-state" autoComplete="address-level1" value={form.state ?? ""} onChange={e => set("state", e.target.value)} placeholder="e.g. Lagos" />
            </Field>
            <Field label="Nearest bus stop / landmark" htmlFor="profile-landmark" blank={blank.has("nearest_bus_stop_landmark")}>
              <Input id="profile-landmark" value={form.nearest_bus_stop_landmark ?? ""} onChange={e => set("nearest_bus_stop_landmark", e.target.value)} placeholder="e.g. Allen Junction" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Short bio" htmlFor="profile-bio" blank={blank.has("bio")}>
                <Textarea id="profile-bio" rows={3} value={form.bio ?? ""} onChange={e => set("bio", e.target.value)} placeholder="A sentence or two about your protocol experience" />
              </Field>
            </div>
          </CardContent>
        </Card>
        </Section>

        <Section title="Location and notifications">
        <Card>
          <CardContent>
            <LocationSharingControl />
            <BackgroundTrackerControl className="my-4" />
            <DeviceNotificationControl />
          </CardContent>
        </Card>
        </Section>

        {stillToAdd.length > 0 && (
          <p className="px-2 text-body nav:px-0">
            <span className="font-semibold">Still to add: </span>
            {labels(stillToAdd)}.
            <span className="text-muted-foreground"> You can save now and add {stillToAdd.length === 1 ? "it" : "these"} later.</span>
          </p>
        )}

        {/* On a phone the save bar stays in reach, just above the bottom tab
            bar (--bottom-nav-h, globals.css), while the form scrolls. It is there
            only while there is something to save. */}
        {(dirty || saving) && (
        <div className="sticky bottom-[calc(var(--bottom-nav-h)+var(--safe-bottom)+0.75rem)] z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-2 pl-3.5 shadow-elevation-md nav:bottom-4">
          <p role="status" className="text-body font-semibold">Unsaved changes</p>
          <Button type="submit" pending={saving}>
            {saving ? "Saving" : "Save profile"}
          </Button>
        </div>
        )}
        <Button asChild variant="outline"><Link href="/change-password">Change password</Link></Button>
        </form>
      </div>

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

/** How much of the profile is filled in: a plain bar, so that it is not taken for a route. The words under it say the same. */
function FilledBar({ percent }: { percent: number }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-muted ring-1 ring-inset ring-input" aria-hidden="true">
      <div className="h-full rounded-full bg-foreground" style={{ width: `${percent}%` }} />
    </div>
  )
}

function Field({
  label, required, blank, error, htmlFor, children,
}: {
  label: string
  required?: boolean
  /** Nothing entered yet: said beside the label as a reminder, never drawn as an error. */
  blank?: boolean
  error?: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={htmlFor} className="flex flex-wrap items-baseline gap-x-1.5">
        {label}
        {blank
          ? <span className={cn("text-caption", required ? "font-semibold text-warning-text" : "font-normal text-muted-foreground")}>{required ? "Required, not added yet" : "Not added yet"}</span>
          : required && <span className="text-caption font-normal text-muted-foreground">(required)</span>}
      </Label>
      {children}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="flex items-start gap-1.5 text-caption font-semibold text-warning-text">
          <AlertTriangle className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
          <span className="min-w-0">{error}</span>
        </p>
      )}
    </div>
  )
}
