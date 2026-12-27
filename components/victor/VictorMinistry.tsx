"use client"

import { openStoredFile } from "@/lib/save-file"
import { useRef, useState, type ChangeEvent, type FormEvent } from "react"
import { ClipboardCheck, Download, FileUp, Loader2, Mic2, PackageOpen, Presentation, Search, UserPlus } from "lucide-react"
import { notifyError, UserFacingError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { VictorSectionProps } from "@/components/victor/VictorPosts"
import { useVictorAccreditations, useVictorAssets, useVictorMinisters, useVictorPapas, victorOpsKeys, type Row } from "@/components/victor/victor-ops-data"

const PRESENTATION_BUCKET = "papa-presentations"
const BLANK_MINISTER = { existingId: "new", title: "", fullName: "", organization: "", email: "", phone: "", papaId: "none" }
const words = (value: string) => { const text = value.replaceAll("_", " "); return text.charAt(0).toUpperCase() + text.slice(1) }
const named = (person: Row | undefined, fallback: string) => person ? [person.title, person.full_name].filter(Boolean).join(" ") : fallback

function requirementValue(value: unknown) {
  if (typeof value === "boolean") return value ? "Yes" : "No"
  return value == null || value === "" ? "Not supplied" : String(value)
}

/**
 * Saves when the officer leaves the field, and says whether it was saved. A
 * failed save used to leave the new text on screen as if it had gone through.
 */
export function SavedOnBlur({ label, value, disabled, onSave }: { label: string; value: string; disabled: boolean; onSave: (next: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle")
  // What was just saved, and the value it replaced. If the list could not be
  // refreshed after the save, the old value would come back marked "Saved".
  const [kept, setKept] = useState<{ text: string; over: string } | null>(null)
  if (kept && kept.over !== value) setKept(null)
  const stored = kept && kept.over === value ? kept.text : value
  const save = async () => {
    if (draft === null || state === "saving") return
    const next = draft.trim()
    if (next === stored) { setDraft(null); setState("idle"); return }
    setState("saving")
    const saved = await onSave(next)
    setState(saved ? "saved" : "failed")
    if (saved) { setKept({ text: next, over: value }); setDraft(null) }
  }
  return (
    <Field label={label} error={state === "failed" ? "Not saved. Tap here and leave the field to try again." : undefined} hint={state === "saving" ? "Saving…" : state === "saved" ? "Saved" : undefined}>
      {(control) => <Input {...control} value={draft ?? stored} readOnly={state === "saving"} disabled={disabled} onChange={(event) => { setDraft(event.target.value); if (state !== "failed") setState("idle") }} onBlur={() => void save()} />}
    </Field>
  )
}

export default function VictorMinistry({ venue, canManage, currentUserId, action, isBusy }: VictorSectionProps) {
  const supabase = createClient()
  const db = supabase as any
  const papasQuery = useVictorPapas(venue.program_id)
  const assetsQuery = useVictorAssets(venue.program_id)
  const ministersQuery = useVictorMinisters()
  const accreditationsQuery = useVictorAccreditations(venue.program_id)
  const papas = papasQuery.data ?? []
  // A music minister has no slides to upload.
  const speakers = papas.filter((papa) => !papa.is_music_minister)
  const ministers = ministersQuery.data ?? []
  const accreditations = (accreditationsQuery.data ?? []).filter((record) => !venue.theatre_id || record.theatre_id === venue.theatre_id)

  const [chosenSpeakerId, setChosenSpeakerId] = useState("")
  const [assetFile, setAssetFile] = useState<File | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [ministerForm, setMinisterForm] = useState(BLANK_MINISTER)
  const [search, setSearch] = useState("")
  const speakerId = (speakers.find((papa) => papa.id === chosenSpeakerId) ?? speakers[0])?.id ?? ""

  const uploadPresentation = (event: FormEvent) => {
    event.preventDefault()
    void action("asset:upload", "Presentation uploaded.", async () => {
      if (!speakerId || !assetFile || !currentUserId) throw new UserFacingError("Choose a Papa and a presentation file.")
      if (assetFile.size > 25 * 1024 * 1024) throw new UserFacingError("Presentation files must be 25 MB or smaller.")
      const extension = assetFile.name.split(".").pop()?.toLowerCase()
      if (!extension || !["pdf", "ppt", "pptx"].includes(extension)) throw new UserFacingError("Upload a PDF, PPT, or PPTX presentation.")
      const safeName = assetFile.name.replace(/[^a-zA-Z0-9._-]/g, "-")
      // Papa id is deliberately the first path segment. Storage RLS uses it to
      // let the Papa's assigned DO upload while keeping the bucket private.
      const path = `${speakerId}/${venue.program_id}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from(PRESENTATION_BUCKET).upload(path, assetFile, { contentType: assetFile.type || undefined })
      if (uploadError) throw uploadError
      const { error: recordError } = await db.from("presentation_assets").insert({
        papa_id: speakerId,
        program_id: venue.program_id,
        title: assetFile.name.replace(/\.[^.]+$/, ""),
        storage_path: path,
        original_name: assetFile.name,
        mime_type: assetFile.type || null,
        file_size: assetFile.size,
        uploaded_by: currentUserId,
      })
      if (recordError) {
        await supabase.storage.from(PRESENTATION_BUCKET).remove([path])
        throw recordError
      }
      setAssetFile(null)
      // Otherwise the box still names the file that was just sent.
      if (fileInput.current) fileInput.current.value = ""
    }, [victorOpsKeys.assets(venue.program_id)])
  }

  const downloadPresentation = async (asset: Row) => {
    if (openingId) return
    setOpeningId(asset.id)
    try {
      const { data: signed, error } = await supabase.storage.from(PRESENTATION_BUCKET).createSignedUrl(asset.storage_path, 300, { download: asset.original_name || true })
      if (error) throw error
      await openStoredFile(signed.signedUrl, asset.original_name || asset.storage_path.split("/").pop() || "presentation")
    } catch (error) {
      notifyError(error, "The presentation could not be opened")
    } finally {
      setOpeningId(null)
    }
  }

  const addMinister = (event: FormEvent) => {
    event.preventDefault()
    void action("minister:new", "Senior minister added to this programme.", async () => {
      let ministerId = ministerForm.existingId
      if (ministerId === "new") {
        if (!ministerForm.fullName.trim()) throw new UserFacingError("Enter the senior minister's name.")
        const { data: created, error } = await db.from("senior_ministers").insert({
          title: ministerForm.title.trim() || null,
          full_name: ministerForm.fullName.trim(),
          organization: ministerForm.organization.trim() || null,
          email: ministerForm.email.trim() || null,
          phone: ministerForm.phone.trim() || null,
          created_by: currentUserId,
        }).select("id").single()
        if (error) throw error
        ministerId = created.id
        // From here the person exists. If adding them to the programme fails,
        // trying again adds this record, not a second copy of them.
        setMinisterForm((current) => ({ ...current, existingId: created.id }))
      }
      const { error } = await db.from("program_senior_ministers").insert({
        senior_minister_id: ministerId,
        program_id: venue.program_id,
        theatre_id: venue.theatre_id,
        papa_id: ministerForm.papaId === "none" ? null : ministerForm.papaId,
        accreditation_status: "pending",
        arrival_status: "expected",
        added_by: currentUserId,
      })
      if (error?.code === "23505") throw new UserFacingError("This senior minister is already on the list for this theatre.")
      if (error) throw error
      setMinisterForm(BLANK_MINISTER)
    }, [victorOpsKeys.ministers, victorOpsKeys.accreditations(venue.program_id)])
  }

  const updateAccreditation = (record: Row, patch: Row) => action(`accreditation:${record.id}:${Object.keys(patch).join()}`, "Senior minister updated.", async () => {
    await mustSave(db.from("program_senior_ministers").update({
      ...patch,
      ...(patch.accreditation_status === "revoked" ? { accreditation_status: "declined" } : {}),
      ...(patch.arrival_status === "no_show" ? { arrival_status: "cancelled" } : {}),
    }).eq("id", record.id).select("id"))
  }, [victorOpsKeys.accreditations(venue.program_id)])

  const needle = search.trim().toLowerCase()
  const shown = accreditations
    .map((record) => ({ record, minister: ministers.find((item) => item.id === record.senior_minister_id) }))
    .filter(({ minister }) => !needle || [minister?.full_name, minister?.title, minister?.organization].filter(Boolean).join(" ").toLowerCase().includes(needle))
  const chosenMinister = ministers.find((minister) => minister.id === ministerForm.existingId)

  return (
    <>
      <Card>
        <CardHeader><CardTitle className="text-base">What each Papa needs on stage</CardTitle><CardDescription className="text-caption">From the Papa form, with the presentations sent so far.</CardDescription></CardHeader>
        <CardContent>
          <ListState query={papasQuery} isEmpty={papas.length === 0} errorTitle="The Papas could not be loaded" empty={<div className="rounded-xl border border-dashed p-8 text-center text-caption text-muted-foreground">No Papas are assigned to this programme.</div>}>
            {assetsQuery.isError && !assetsQuery.data && <p role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-caption text-destructive">The presentations could not be loaded, so none are listed below.<Button type="button" size="sm" variant="outline" pending={assetsQuery.isFetching} onClick={() => void assetsQuery.refetch()}>Retry</Button></p>}
            <div className="grid gap-3 lg:grid-cols-2">
              {papas.map((papa) => {
                const assets = (assetsQuery.data ?? []).filter((asset) => asset.papa_id === papa.id)
                return (
                  <div key={papa.id} className="rounded-xl border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><p className="break-words text-sm font-semibold">{named(papa, "Papa")}</p><p className="text-caption text-muted-foreground">{Number(papa.entourage_count || 0)} expected in entourage</p></div>
                      <Badge variant={papa.has_slides && !papa.is_music_minister ? "default" : "secondary"} className="shrink-0 text-caption">{papa.is_music_minister ? "Music minister" : papa.has_slides ? "Slides expected" : "No slides"}</Badge>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-caption">
                      <div className="rounded-lg bg-muted/50 p-2"><Mic2 className="mb-1 h-3.5 w-3.5" aria-hidden="true" /><span className="text-muted-foreground">Microphone</span><p className="mt-0.5 font-medium">{requirementValue(papa.mic_preference)}</p></div>
                      {papa.is_music_minister ? (
                        <div className="rounded-lg bg-muted/50 p-2"><PackageOpen className="mb-1 h-3.5 w-3.5" aria-hidden="true" /><span className="text-muted-foreground">Special requirements</span><p className="mt-0.5 whitespace-pre-wrap font-medium">{requirementValue(papa.special_requirements)}</p></div>
                      ) : (
                        <>
                          <div className="rounded-lg bg-muted/50 p-2"><ClipboardCheck className="mb-1 h-3.5 w-3.5" aria-hidden="true" /><span className="text-muted-foreground">Clicker</span><p className="mt-0.5 font-medium">{requirementValue(papa.needs_clicker)}</p></div>
                          <div className="col-span-2 rounded-lg bg-muted/50 p-2"><PackageOpen className="mb-1 h-3.5 w-3.5" aria-hidden="true" /><span className="text-muted-foreground">Stage props</span><p className="mt-0.5 font-medium">{papa.uses_stage_props ? requirementValue(papa.stage_props_details || "Needed, but not described yet") : "None requested"}</p></div>
                        </>
                      )}
                    </div>
                    {assets.length > 0 && (
                      <div className="mt-3 space-y-1.5">
                        {assets.map((asset) => (
                          <button key={asset.id} type="button" disabled={openingId === asset.id} onClick={() => void downloadPresentation(asset)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-caption hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <span className="min-w-0 truncate"><Presentation className="mr-1.5 inline h-3.5 w-3.5" aria-hidden="true" />{asset.title || asset.original_name}</span>
                            {openingId === asset.id ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-label="Opening" /> : <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </ListState>
          {canManage && speakers.length > 0 && (
            <form onSubmit={uploadPresentation} className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-[14rem_minmax(0,1fr)_auto] sm:items-end">
              <Field label="Papa">{(control) => <Select value={speakerId} onValueChange={setChosenSpeakerId}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent>{speakers.map((papa) => <SelectItem key={papa.id} value={papa.id}>{papa.full_name}</SelectItem>)}</SelectContent></Select>}</Field>
              <Field label="Presentation (PDF or PowerPoint, up to 25 MB)">{(control) => <Input {...control} ref={fileInput} type="file" accept=".pdf,.ppt,.pptx,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation" onChange={(event: ChangeEvent<HTMLInputElement>) => setAssetFile(event.target.files?.[0] || null)} />}</Field>
              <Button type="submit" className="gap-1.5" disabled={!assetFile} pending={isBusy("asset:upload")}>{!isBusy("asset:upload") && <FileUp className="h-3.5 w-3.5" aria-hidden="true" />}Upload</Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Senior ministers: badges, seats and arrival</CardTitle>
          <CardDescription className="text-caption">Senior ministers accredited for this programme at this theatre. This is not the door list: people added under Senior Ministers&apos; Access are kept separately and do not appear here, so check both.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {canManage && (
            <form onSubmit={addMinister} className="grid gap-3 rounded-xl border bg-muted/10 p-3 md:grid-cols-2">
              <Field label="Senior minister" error={ministersQuery.isError && !ministersQuery.data ? "The list of known ministers could not be loaded." : undefined}>{(control) => (
                <Select value={ministerForm.existingId} onValueChange={(value) => setMinisterForm({ ...ministerForm, existingId: value })}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new">Someone new</SelectItem>
                    {ministerForm.existingId !== "new" && !chosenMinister && <SelectItem value={ministerForm.existingId}>{ministerForm.fullName || "Senior minister"}</SelectItem>}
                    {ministers.map((minister) => <SelectItem key={minister.id} value={minister.id}>{minister.full_name}{minister.organization ? ` · ${minister.organization}` : ""}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}</Field>
              <Field label="Guest of">{(control) => <Select value={ministerForm.papaId} onValueChange={(value) => setMinisterForm({ ...ministerForm, papaId: value })}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No particular Papa</SelectItem>{papas.map((papa) => <SelectItem key={papa.id} value={papa.id}>{papa.full_name}</SelectItem>)}</SelectContent></Select>}</Field>
              {ministerForm.existingId === "new" && (
                <>
                  <Field label="Full name" required>{(control) => <Input {...control} required value={ministerForm.fullName} onChange={(e) => setMinisterForm({ ...ministerForm, fullName: e.target.value })} />}</Field>
                  <Field label="Title">{(control) => <Input {...control} value={ministerForm.title} onChange={(e) => setMinisterForm({ ...ministerForm, title: e.target.value })} />}</Field>
                  <Field label="Organisation">{(control) => <Input {...control} value={ministerForm.organization} onChange={(e) => setMinisterForm({ ...ministerForm, organization: e.target.value })} />}</Field>
                  <Field label="Phone">{(control) => <Input {...control} type="tel" value={ministerForm.phone} onChange={(e) => setMinisterForm({ ...ministerForm, phone: e.target.value })} />}</Field>
                  <Field label="Email">{(control) => <Input {...control} type="email" value={ministerForm.email} onChange={(e) => setMinisterForm({ ...ministerForm, email: e.target.value })} />}</Field>
                </>
              )}
              <div className="flex items-end"><Button type="submit" className="w-full gap-1.5" pending={isBusy("minister:new")}>{!isBusy("minister:new") && <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />}Add to programme</Button></div>
            </form>
          )}
          <div className="relative"><Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" /><Input aria-label="Search the senior ministers on this list" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search this list" className="pl-9" /></div>
          <ListState query={accreditationsQuery} isEmpty={accreditations.length === 0} errorTitle="The senior ministers could not be loaded" empty={<div className="rounded-xl border border-dashed p-8 text-center text-caption text-muted-foreground">No senior ministers are accredited for this theatre yet.</div>}>
            {shown.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Nobody on this list matches &ldquo;{search.trim()}&rdquo;.</p>}
            <div className="grid gap-2 lg:grid-cols-2">
              {shown.map(({ record, minister }) => {
                const name = named(minister, "Senior minister")
                return (
                  <div key={record.id} role="group" aria-label={name} className="rounded-xl border p-3">
                    <p className="break-words text-sm font-semibold">{name}</p>
                    <p className="text-caption text-muted-foreground">{minister ? minister.organization || "Organisation not supplied" : ministersQuery.isError ? "The name could not be loaded." : "Loading the name…"}</p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Field label="Badge">{(control) => <Select value={record.accreditation_status || "pending"} onValueChange={(value) => void updateAccreditation(record, { accreditation_status: value })} disabled={!canManage || isBusy(`accreditation:${record.id}:accreditation_status`)}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent>{["pending", "approved", "printed", "issued", "revoked"].map((value) => <SelectItem key={value} value={value}>{words(value)}</SelectItem>)}</SelectContent></Select>}</Field>
                      <Field label="Arrival">{(control) => <Select value={record.arrival_status || "expected"} onValueChange={(value) => void updateAccreditation(record, { arrival_status: value })} disabled={!canManage || isBusy(`accreditation:${record.id}:arrival_status`)}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent>{["expected", "arrived", "seated", "departed", "no_show"].map((value) => <SelectItem key={value} value={value}>{words(value)}</SelectItem>)}</SelectContent></Select>}</Field>
                      <SavedOnBlur label="Badge number" value={record.badge_number || ""} disabled={!canManage} onSave={(next) => updateAccreditation(record, { badge_number: next || null })} />
                      <SavedOnBlur label="Seat" value={record.seat_label || ""} disabled={!canManage} onSave={(next) => updateAccreditation(record, { seat_label: next || null })} />
                    </div>
                  </div>
                )
              })}
            </div>
          </ListState>
        </CardContent>
      </Card>
    </>
  )
}
