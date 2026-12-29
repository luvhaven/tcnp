"use client"

import { useMemo, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Camera, Car, Loader2, Star } from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { looksLikeImage, photoToBlob, uploadErrorForUser } from "@/lib/headshot-image"
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS, photoExtension } from "@/lib/photo-upload"
import { notifyError, UserFacingError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"

type Driver = { id: string; full_name: string; phone?: string | null }

type Props = {
  driver: Driver | null
  onOpenChange: (open: boolean) => void
  canEdit: boolean
  programs: Array<{ id: string; name: string }>
  cheetahs: Array<{ id: string; call_sign?: string | null; registration_number?: string | null; reg_no?: string | null }>
}

/** Photos and average ratings for every driver, read once for the roster cards. */
export function useDriverProfileSummaries(enabled: boolean) {
  const supabase = createClient()
  return useQuery({
    queryKey: ["tango-driver-profile-summaries"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      // Each read degrades on its own: before the photo column exists, or for an
      // officer who may not read feedback, the roster still renders.
      const [photos, feedback] = await Promise.all([
        (supabase as any).from("tango_drivers").select("id, photo_url"),
        (supabase as any).from("driver_feedback").select("driver_id, rating").not("driver_id", "is", null).limit(5000),
      ])
      const photoById = new Map<string, string>()
      for (const row of photos.error ? [] : photos.data ?? []) if (row.photo_url) photoById.set(row.id, row.photo_url)
      const ratingById = new Map<string, { total: number; count: number }>()
      for (const row of feedback.error ? [] : feedback.data ?? []) {
        const entry = ratingById.get(row.driver_id) ?? { total: 0, count: 0 }
        entry.total += row.rating; entry.count += 1
        ratingById.set(row.driver_id, entry)
      }
      return { photoById, ratingById }
    },
  })
}

const day = (value: string | null | undefined) => value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" }) : "—"
const time = (value: string | null | undefined) => value ? new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : null

/** The trip went ahead with this driver: started, and neither the trip nor the booking was cancelled. */
export function wasDriven(row: { status?: string | null; journeys?: { status?: string | null } | null }): boolean {
  return row.status !== "cancelled" && !["planned", "scheduled", "planning", "cancelled"].includes(row.journeys?.status ?? "planned")
}

export function Stars({ value, label }: { value: number | null; label?: string }) {
  if (value == null) return <span className="text-xs text-muted-foreground">No ratings yet</span>
  return (
    <span className="inline-flex items-center gap-1 text-sm" aria-label={`${label ?? "Rating"} ${value.toFixed(1)} out of 5`}>
      <Star className="h-4 w-4 fill-amber-400 text-amber-400" aria-hidden="true" />
      <span className="font-semibold tabular-nums">{value.toFixed(1)}</span>
      <span className="text-xs text-muted-foreground">/ 5</span>
    </span>
  )
}

export default function DriverProfileDialog({ driver, onOpenChange, canEdit, programs, cheetahs }: Props) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const driverId = driver?.id ?? null

  const profile = useQuery({
    queryKey: ["tango-driver-profile", driverId],
    enabled: Boolean(driverId),
    queryFn: async () => {
      const [photo, roster, driven, feedback] = await Promise.all([
        (supabase as any).from("tango_drivers").select("photo_url, created_at").eq("id", driverId).maybeSingle(),
        (supabase as any).from("tango_driver_assignments").select("id, program_id, cheetah_id, role, starts_at, ends_at, status, programs(name)").eq("driver_id", driverId).order("starts_at", { ascending: false }).limit(100),
        (supabase as any).from("journey_cheetahs").select("id, cheetah_id, status, created_at, journeys(id, origin, destination, status, etd, scheduled_departure, completed_at, program_id, programs(name))").eq("driver_id", driverId).order("created_at", { ascending: false }).limit(100),
        (supabase as any).from("driver_feedback").select("id, rating, safety_rating, punctuality_rating, cleanliness_rating, notes, created_at, journey_id").eq("driver_id", driverId).order("created_at", { ascending: false }).limit(100),
      ])
      if (roster.error) throw roster.error
      if (driven.error) throw driven.error
      return {
        photoUrl: photo.error ? null : (photo.data?.photo_url ?? null),
        since: photo.error ? null : (photo.data?.created_at ?? null),
        roster: roster.data ?? [],
        driven: (driven.data ?? []).filter((row: any) => row.journeys),
        feedback: feedback.error ? [] : (feedback.data ?? []),
      }
    },
  })

  const programName = useMemo(() => new Map(programs.map((p) => [p.id, p.name])), [programs])
  const vehicleName = useMemo(() => new Map(cheetahs.map((c) => [c.id, c.call_sign || c.registration_number || c.reg_no || "Cheetah"])), [cheetahs])

  const averages = useMemo(() => {
    const rows = profile.data?.feedback ?? []
    const avg = (key: string) => {
      const values = rows.map((row: any) => row[key]).filter((v: unknown): v is number => typeof v === "number")
      return values.length ? values.reduce((a: number, b: number) => a + b, 0) / values.length : null
    }
    return { overall: avg("rating"), safety: avg("safety_rating"), punctuality: avg("punctuality_rating"), cleanliness: avg("cleanliness_rating"), count: rows.length }
  }, [profile.data])

  // A planned or cancelled trip is listed below but is not one the driver drove.
  const drivenCount = (profile.data?.driven ?? []).filter(wasDriven).length
  const programmesServed = useMemo(() => {
    const ids = new Set<string>()
    for (const row of profile.data?.roster ?? []) if (row.program_id && row.status !== "cancelled") ids.add(row.program_id)
    for (const row of profile.data?.driven ?? []) if (row.journeys?.program_id && wasDriven(row)) ids.add(row.journeys.program_id)
    return [...ids]
  }, [profile.data])

  const uploadPhoto = useMutation({
    mutationFn: async (file: File) => {
      if (!driverId) return
      if (!looksLikeImage(file)) throw new UserFacingError("Choose a photo (JPEG, PNG or WebP).")
      // 800px at 82%: a WebP where the browser can make one, otherwise a JPEG.
      const photo = await photoToBlob(file, 800, LIGHT_PHOTO.quality, "image/webp")
      const path = `${driverId}/${crypto.randomUUID()}.${photoExtension(photo)}`
      const { error: uploadError } = await supabase.storage.from("tango-driver-photos").upload(path, photo, { contentType: photo.type, cacheControl: PHOTO_CACHE_SECONDS })
      if (uploadError) throw uploadErrorForUser(uploadError)
      const { data } = supabase.storage.from("tango-driver-photos").getPublicUrl(path)
      await mustSave((supabase as any).from("tango_drivers").update({ photo_url: data.publicUrl }).eq("id", driverId).select("id"))
    },
    onSuccess: () => {
      toast.success("Driver photo saved")
      void queryClient.invalidateQueries({ queryKey: ["tango-driver-profile", driverId] })
      void queryClient.invalidateQueries({ queryKey: ["tango-driver-profile-summaries"] })
    },
    onError: (error) => notifyError(error, "The photo could not be saved"),
  })

  return (
    <Dialog open={Boolean(driver)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{driver?.full_name ?? "Driver"}</DialogTitle>
          <DialogDescription>Driving history with TCNP, the programmes served and what Duty Officers rated.</DialogDescription>
        </DialogHeader>

        {profile.isPending ? (
          <div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" /></div>
        ) : profile.data === undefined ? (
          <ErrorState title="The driver profile could not be loaded" onRetry={() => void profile.refetch()} retrying={profile.isFetching} className="py-8" />
        ) : (
          <div className="space-y-6">
            <section className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl border bg-muted">
                {profile.data.photoUrl
                  ? <img src={profile.data.photoUrl} alt={`${driver?.full_name}`} className="h-full w-full object-cover" />
                  : <div className="flex h-full w-full items-center justify-center text-2xl font-semibold text-muted-foreground">{(driver?.full_name ?? "?").slice(0, 1)}</div>}
              </div>
              <div className="min-w-0 space-y-1.5">
                <Stars value={averages.overall} label="Overall rating" />
                <p className="text-sm text-muted-foreground">
                  {averages.count} rating{averages.count === 1 ? "" : "s"} · {drivenCount} journey{drivenCount === 1 ? "" : "s"} driven · {programmesServed.length} programme{programmesServed.length === 1 ? "" : "s"}
                  {profile.data.since ? ` · with us since ${day(profile.data.since)}` : ""}
                </p>
                {canEdit && (
                  <>
                    <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => {
                      const file = event.target.files?.[0]
                      if (file) uploadPhoto.mutate(file)
                      event.target.value = ""
                    }} />
                    <Button type="button" size="sm" variant="outline" className="gap-2" disabled={uploadPhoto.isPending} onClick={() => fileInput.current?.click()}>
                      {uploadPhoto.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
                      {profile.data.photoUrl ? "Change photo" : "Add photo"}
                    </Button>
                  </>
                )}
              </div>
            </section>

            {averages.count > 0 && (
              <section className="grid grid-cols-3 large-text:grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-2 text-center">
                {([["Safety", averages.safety], ["Punctuality", averages.punctuality], ["Cleanliness", averages.cleanliness]] as const).map(([label, value]) => (
                  <div key={label} className="rounded-xl border p-3">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{value == null ? "—" : value.toFixed(1)}</p>
                  </div>
                ))}
              </section>
            )}

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Programmes</h3>
              {profile.data.roster.length === 0 ? <p className="text-sm text-muted-foreground">Not booked for a programme yet.</p> : (
                <ul className="divide-y rounded-xl border text-sm">
                  {profile.data.roster.map((row: any) => (
                    <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                      <span className="font-medium">{row.programs?.name ?? programName.get(row.program_id) ?? "Programme"}</span>
                      <span className="text-xs text-muted-foreground">{day(row.starts_at)} – {day(row.ends_at)}{row.cheetah_id ? ` · ${vehicleName.get(row.cheetah_id) ?? "Cheetah"}` : ""} · {row.role}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Journeys</h3>
              {profile.data.driven.length === 0 ? <p className="text-sm text-muted-foreground">No journeys yet.</p> : (
                <ul className="divide-y rounded-xl border text-sm">
                  {profile.data.driven.map((row: any) => (
                    <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                      <span className="flex items-center gap-2"><Car className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{row.journeys.origin} → {row.journeys.destination}</span>
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {time(row.journeys.etd || row.journeys.scheduled_departure) ?? day(row.created_at)}
                        {row.journeys.program_id ? ` · ${row.journeys.programs?.name ?? programName.get(row.journeys.program_id) ?? "Programme"}` : ""}
                        <Badge variant={row.journeys.status === "completed" ? "outline" : "secondary"}>{String(row.journeys.status).replace(/_/g, " ")}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">What Duty Officers said</h3>
              {profile.data.feedback.length === 0 ? <p className="text-sm text-muted-foreground">No feedback yet.</p> : (
                <ul className="space-y-2 text-sm">
                  {profile.data.feedback.map((row: any) => (
                    <li key={row.id} className="rounded-xl border p-3">
                      <div className="flex items-center justify-between gap-2"><Stars value={row.rating} /><span className="text-xs text-muted-foreground">{day(row.created_at)}</span></div>
                      {row.notes && <p className="mt-1.5 text-muted-foreground">{row.notes}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
