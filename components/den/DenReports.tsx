"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { Download, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { readReportDraft, reportDraftKey, sameDraft, writeReportDraft } from "@/lib/den-report-draft"
import { downloadReportPdf, loadPdfImage, type ReportPdfImage } from "@/lib/den-report-pdf"
import { DEN_BUCKET, DEN_REPORTS_KEY, DEN_REPORT_SECTIONS, DEN_REPORT_TYPE_LABEL, DEN_REPOSITORY_KEY, fileRejection, formatBytes, kindForMime, reportGaps, storagePathFor, type DenReport, type DenReportSectionKey, type DenReportType } from "@/lib/den-repository"
import { notifyError, UserFacingError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"
import { createClient } from "@/lib/supabase/client"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { useHoodAction } from "@/components/den/hood-action"
import { Field } from "@/components/ui/field"

type Props = {
  selectedProgram: string // 'all' or a program id
  programName: string | null
  programs: { id: string; name: string }[]
  /** Head, sub-lead or platform admin: opens the official report, edits any. */
  canCoordinate: boolean
  /** Head or platform admin: deletes reports and media. */
  canManage: boolean
  /** A Den member (may write a field report for a Programme they are on). */
  isMember: boolean
  currentUserId: string | null
}

type ReportRow = DenReport & { author: { full_name: string | null } | null }
type Media = { id: string; report_id: string; storage_path: string; file_name: string; mime_type: string | null; size_bytes: number | null; caption: string | null; uploaded_by: string | null; url?: string | null }
type Outstanding = { program_id: string; program_name: string; end_date: string | null; has_draft: boolean }
type Draft = { title: string } & Record<DenReportSectionKey, string>

const COLUMNS = "id, program_id, report_type, title, status, summary, what_went_well, what_did_not_go_well, guest_feedback, recommendations, lessons_learned, created_by, submitted_at, created_at, updated_at, author:users!den_reports_created_by_fkey(full_name)"
const blankDraft = (title = ""): Draft => ({ title, summary: "", what_went_well: "", what_did_not_go_well: "", guest_feedback: "", recommendations: "", lessons_learned: "" })
const toDraft = (report: DenReport): Draft => ({
  title: report.title,
  ...Object.fromEntries(DEN_REPORT_SECTIONS.map(section => [section.key, report[section.key] ?? ""])) as Record<DenReportSectionKey, string>,
})

/** This device's store; private browsing can refuse even to hand it over. */
const deviceStore = () => {
  try { return window.localStorage } catch { return null }
}

/**
 * Post-operation reporting. A report is written in sections, carries photos
 * and videos, and on submission is published to the Den and filed in the
 * repository by the database — there is no approval step and nothing to
 * remember to do afterwards.
 */
export default function DenReports({ selectedProgram, programName, programs, canCoordinate, canManage, isMember, currentUserId }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const scoped = selectedProgram !== "all"

  const [editor, setEditor] = useState<{ report: ReportRow | null; type: DenReportType; programId: string } | null>(null)
  const [draft, setDraft] = useState<Draft>(blankDraft())
  // The text as last saved (or as a new report opened), to tell whether closing would lose anything.
  const [savedDraft, setSavedDraft] = useState<Draft>(blankDraft())
  // Unsaved writing found on this device when the report was opened.
  const [restored, setRestored] = useState<"same" | "changed" | null>(null)
  const [exporting, setExporting] = useState(false)

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: DEN_REPORTS_KEY })
    queryClient.invalidateQueries({ queryKey: DEN_REPOSITORY_KEY })
  }
  const nameOfProgram = (id: string) => programs.find(program => program.id === id)?.name ?? null

  const reports = useQuery({
    queryKey: [...DEN_REPORTS_KEY, "list", selectedProgram],
    queryFn: async () => {
      let query = db.from("den_reports").select(COLUMNS).order("created_at", { ascending: false }).limit(100)
      if (scoped) query = query.eq("program_id", selectedProgram)
      const { data, error } = await query
      if (error) throw error
      return (data ?? []) as ReportRow[]
    },
  })

  const outstanding = useQuery({
    queryKey: [...DEN_REPORTS_KEY, "outstanding"],
    queryFn: async () => {
      const { data, error } = await db.rpc("den_outstanding_reports")
      if (error) throw error
      return (data ?? []) as Outstanding[]
    },
  })

  const reportId = editor?.report?.id ?? null
  const media = useQuery({
    queryKey: [...DEN_REPORTS_KEY, "media", reportId],
    enabled: Boolean(reportId),
    queryFn: async () => {
      const { data, error } = await db.from("den_report_media")
        .select("id, report_id, storage_path, file_name, mime_type, size_bytes, caption, uploaded_by")
        .eq("report_id", reportId).order("created_at")
      if (error) throw error
      const rows = (data ?? []) as Media[]
      if (rows.length === 0) return rows
      const { data: signed } = await supabase.storage.from(DEN_BUCKET).createSignedUrls(rows.map(row => row.storage_path), 3600)
      const urlByPath = new Map((signed ?? []).map(entry => [entry.path, entry.signedUrl]))
      return rows.map(row => ({ ...row, url: urlByPath.get(row.storage_path) ?? null }))
    },
  })

  const report = editor?.report ?? null
  const readOnly = Boolean(report) && !(canCoordinate || report?.created_by === currentUserId)
  const submitted = report?.status === "submitted"
  const gaps = editor ? reportGaps(draft, editor.type) : []

  const draftKey = editor
    ? reportDraftKey(currentUserId ?? "unknown", { id: editor.report?.id, type: editor.type, programId: editor.programId })
    : null
  const dirty = Boolean(editor) && !readOnly && !sameDraft(draft, savedDraft)

  const write = (next: Draft) => {
    setDraft(next)
    if (draftKey) writeReportDraft(deviceStore(), draftKey, sameDraft(next, savedDraft) ? null : { draft: next, basedOn: report?.updated_at ?? null })
  }
  const forgetWriting = () => { if (draftKey) writeReportDraft(deviceStore(), draftKey, null) }
  // Reached only after "Leave without saving?" when there is unsaved text.
  const closeEditor = () => {
    if (!readOnly) forgetWriting()
    setEditor(null)
  }

  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      if (!editor) throw new UserFacingError("No report is open.")
      const written = draft
      const values = {
        title: draft.title.trim(),
        ...Object.fromEntries(DEN_REPORT_SECTIONS.map(section => [section.key, draft[section.key].trim() || null])),
        ...(submit ? { status: "submitted" } : {}),
      }
      if (editor.report) {
        const { data, error } = await db.from("den_reports").update(values).eq("id", editor.report.id).select(COLUMNS)
        if (error) throw error
        if (!data?.length) throw new UserFacingError("You are not allowed to change this report.")
        return { saved: data[0] as ReportRow, submit, written }
      }
      const { data, error } = await db.from("den_reports")
        .insert([{ ...values, program_id: editor.programId, report_type: editor.type, created_by: currentUserId }])
        .select(COLUMNS).single()
      if (error) {
        if (error.code === "23505") throw new UserFacingError("This programme already has a post-operation report. Open it from the list.")
        throw error
      }
      return { saved: data as ReportRow, submit, written }
    },
    onSuccess: ({ saved, submit, written }) => {
      refresh()
      forgetWriting()
      setSavedDraft(written)
      setRestored(null)
      if (submit) {
        setEditor(null)
        toast.success("Report submitted and filed in the repository")
      } else {
        // Stay in the editor: a saved draft is what unlocks adding photos and videos.
        setEditor(current => current ? { ...current, report: saved } : current)
        toast.success(submitted ? "Report updated" : "Draft saved")
      }
    },
    onError: (error) => notifyError(error, "Could not save this report"),
  })

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      if (!reportId) throw new UserFacingError("Save the draft first.")
      for (const file of files) {
        const rejection = fileRejection(file, { mediaOnly: true })
        if (rejection) throw new UserFacingError(rejection)
      }
      for (const file of files) {
        const path = storagePathFor({ reportId }, file.name, crypto.randomUUID())
        const { error: uploadError } = await supabase.storage.from(DEN_BUCKET).upload(path, file, { contentType: file.type })
        if (uploadError) throw uploadError
        const { error } = await db.from("den_report_media").insert([{
          report_id: reportId, storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size, uploaded_by: currentUserId,
        }])
        if (error) {
          await supabase.storage.from(DEN_BUCKET).remove([path])
          throw error
        }
      }
      return files.length
    },
    onSuccess: (count) => { queryClient.invalidateQueries({ queryKey: [...DEN_REPORTS_KEY, "media"] }); toast.success(count === 1 ? "File added" : `${count} files added`) },
    onError: (error) => { queryClient.invalidateQueries({ queryKey: [...DEN_REPORTS_KEY, "media"] }); notifyError(error, "Could not add this file") },
  })

  const setCaption = useMutation({
    mutationFn: async ({ id, caption }: { id: string; caption: string }) => {
      await mustSave(db.from("den_report_media").update({ caption: caption.trim() || null }).eq("id", id).select("id"))
    },
    onError: (error) => notifyError(error, "Could not save this caption"),
  })

  const removeMedia = useMutation({
    mutationFn: async (item: Media) => {
      const { data, error } = await db.from("den_report_media").delete().eq("id", item.id).select("id")
      if (error) throw error
      if (!data?.length) throw new UserFacingError("Only the Team Lead or the person who added this can remove it.")
      await supabase.storage.from(DEN_BUCKET).remove([item.storage_path])
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [...DEN_REPORTS_KEY, "media"] }); toast.success("Removed") },
    onError: (error) => notifyError(error, "Could not remove this"),
  })

  const removeReport = useMutation({
    mutationFn: async (target: ReportRow) => {
      const { data: files } = await db.from("den_report_media").select("storage_path").eq("report_id", target.id)
      const { data, error } = await db.from("den_reports").delete().eq("id", target.id).select("id")
      if (error) throw error
      if (!data?.length) throw new UserFacingError("You are not allowed to delete this report.")
      const paths = (files ?? []).map((row: { storage_path: string }) => row.storage_path)
      if (paths.length) await supabase.storage.from(DEN_BUCKET).remove(paths)
    },
    onSuccess: () => { refresh(); closeEditor(); toast.success("Report deleted") },
    onError: (error) => notifyError(error, "Could not delete this report"),
  })

  const openEditor = (next: NonNullable<typeof editor>, saved: Draft) => {
    const mayWrite = !next.report || canCoordinate || next.report.created_by === currentUserId
    const kept = mayWrite
      ? readReportDraft(deviceStore(), reportDraftKey(currentUserId ?? "unknown", { id: next.report?.id, type: next.type, programId: next.programId }), saved)
      : null
    setSavedDraft(saved)
    setDraft(kept?.draft ?? saved)
    setRestored(kept ? (kept.basedOn === (next.report?.updated_at ?? null) ? "same" : "changed") : null)
    setEditor(next)
  }
  const openNew = (type: DenReportType, programId: string) => {
    const label = nameOfProgram(programId)
    openEditor({ report: null, type, programId }, blankDraft(type === "post_operation" ? `Post-operation report${label ? ` — ${label}` : ""}` : ""))
  }
  const openExisting = (target: ReportRow) => {
    openEditor({ report: target, type: target.report_type, programId: target.program_id }, toDraft(target))
  }

  const exportPdf = async () => {
    if (!report) return
    setExporting(true)
    try {
      const files = media.data ?? []
      const images = (await Promise.all(
        files.filter(file => file.url && kindForMime(file.mime_type) === "image").slice(0, 8)
          .map(file => loadPdfImage(file.url as string, file.mime_type, file.caption)),
      )).filter((image): image is ReportPdfImage => Boolean(image))
      await downloadReportPdf({
        report: { ...report, ...draft, title: draft.title },
        programName: nameOfProgram(report.program_id),
        authorName: report.author?.full_name ?? null,
        images,
        // Videos cannot go in a PDF, so they are listed by name instead.
        otherMedia: files.filter(file => kindForMime(file.mime_type) === "video").map(file => file.file_name),
      })
    } catch (error) {
      notifyError(error, "Could not create the PDF")
    } finally {
      setExporting(false)
    }
  }

  const list = reports.data ?? []
  const owed = (outstanding.data ?? []).filter(row => !scoped || row.program_id === selectedProgram)
  const officialExists = scoped && list.some(row => row.report_type === "post_operation")

  const mayOpenOfficial = scoped && canCoordinate && reports.data !== undefined && !officialExists
  useHoodAction(
    mayOpenOfficial ? "Post-operation report" : scoped && isMember ? "Field report" : null,
    () => openNew(mayOpenOfficial ? "post_operation" : "field", selectedProgram),
  )

  return (
    <div className="space-y-5">
      {owed.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-lg bg-warning-wash px-3.5 py-3">
          <div className="min-w-0 flex-1 basis-56 break-words">
            <p className="text-row">{owed.length === 1 ? "A post-operation report is outstanding" : `${owed.length} post-operation reports are outstanding`}</p>
            <p className="text-body">{owed.map(row => row.program_name).join(", ")}</p>
          </div>
          {canCoordinate && owed.length === 1 && !owed[0].has_draft && (
            <Button type="button" variant="dark" onClick={() => openNew("post_operation", owed[0].program_id)}>Write it now</Button>
          )}
        </div>
      )}

      <Section
        title="Reports"
        count={reports.data ? list.length : undefined}
        actions={mayOpenOfficial && isMember && <Button type="button" variant="outline" onClick={() => openNew("field", selectedProgram)}><Plus aria-hidden="true" />Field report</Button>}
      >
        <ListState
          query={reports}
          isEmpty={list.length === 0}
          errorTitle="The reports did not load"
          empty={(
            <EmptyState
              title={scoped ? "No reports for this programme yet" : "No reports yet"}
              description={scoped ? "The post-operation report is written once the programme ends. Officers can add field reports at any time." : "Choose a programme above to write one."}
            />
          )}
        >
          <Rows>
            {list.map(row => (
              <Row
                key={row.id}
                onOpen={() => openExisting(row)}
                title={row.title}
                detail={[
                  DEN_REPORT_TYPE_LABEL[row.report_type],
                  !scoped && nameOfProgram(row.program_id),
                  row.author?.full_name,
                  format(new Date(row.submitted_at ?? row.created_at), "d MMM yyyy"),
                ].filter(Boolean).join(", ")}
                trailing={<Badge variant={row.status === "submitted" ? "success" : "secondary"}>{row.status === "submitted" ? "Submitted" : "Draft"}</Badge>}
              />
            ))}
          </Rows>
        </ListState>
      </Section>

      <Dialog open={Boolean(editor)} dirty={dirty} onOpenChange={(open) => { if (!open) closeEditor() }}>
        <DialogContent className="max-w-3xl">
          {editor && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {DEN_REPORT_TYPE_LABEL[editor.type]}
                  {report && <Badge variant={submitted ? "success" : "secondary"}>{submitted ? "Submitted" : "Draft"}</Badge>}
                </DialogTitle>
                <DialogDescription>
                  {[
                    nameOfProgram(editor.programId) ?? "Programme",
                    report?.author?.full_name && `written by ${report.author.full_name}`,
                    report?.submitted_at && `submitted ${format(new Date(report.submitted_at), "d MMM yyyy")}`,
                  ].filter(Boolean).join(", ")}
                </DialogDescription>
              </DialogHeader>

              <form className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); if (!readOnly && draft.title.trim() && !save.isPending) save.mutate(false) }}>
                {restored && (
                  <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-info-wash px-3.5 py-2.5 text-body">
                    <p className="min-w-0 flex-1 basis-56">
                      Your unsaved writing on this device has been put back.
                      {restored === "changed" && " The saved report has changed since then: saving yours will replace it."}
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={() => { write(savedDraft); setRestored(null) }}>Use the saved version</Button>
                  </div>
                )}
                {!readOnly && (
                  <Field id="den-report-title" label="Title" required>
                    {control => <Input {...control} required maxLength={200} value={draft.title} onChange={(event) => write({ ...draft, title: event.target.value })} />}
                  </Field>
                )}
                {readOnly && <h3 className="break-words text-title">{draft.title}</h3>}
                {DEN_REPORT_SECTIONS.map(section => readOnly ? (
                  <section key={section.key} className="border-t border-border pt-3">
                    <h4 className="text-title-sm">{section.label}</h4>
                    <p className="mt-1 whitespace-pre-line break-words text-body-lg">{draft[section.key] || <span className="text-muted-foreground">Nothing recorded.</span>}</p>
                  </section>
                ) : (
                  <Field key={section.key} id={`den-report-${section.key}`} label={section.label}>
                    {control => (
                      <Textarea
                        {...control}
                        rows={section.key === "summary" ? 3 : 4}
                        maxLength={6000}
                        placeholder={section.hint}
                        value={draft[section.key]}
                        onChange={(event) => write({ ...draft, [section.key]: event.target.value })}
                      />
                    )}
                  </Field>
                ))}

                <section className="border-t border-border pt-4">
                  <div className="flex min-h-11 items-center justify-between gap-2">
                    <h3 className="text-title-sm">Photos and videos</h3>
                    {report && !readOnly && (
                      <label className="relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border-[1.5px] border-input px-4 text-row hover:bg-muted focus-within:outline focus-within:outline-2 focus-within:outline-offset-2">
                        {upload.isPending ? "Uploading" : <><Plus className="h-5 w-5" aria-hidden="true" />Add files</>}
                        <input
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,video/webm"
                          className="sr-only"
                          disabled={upload.isPending}
                          onChange={(event) => {
                            const files = Array.from(event.target.files ?? [])
                            event.target.value = ""
                            if (files.length) upload.mutate(files)
                          }}
                        />
                      </label>
                    )}
                  </div>
                  {!report ? (
                    <p className="text-body text-muted-foreground">Save the draft first, then add photos and videos (up to 50 MB each).</p>
                  ) : (
                    <ListState
                      query={media}
                      isEmpty={(media.data ?? []).length === 0}
                      errorTitle="The photos and videos did not load"
                      skeleton={<Skeleton className="h-24 rounded-lg" />}
                      empty={<p className="text-body text-muted-foreground">No photos or videos yet.</p>}
                    >
                      <ul className="mt-2 grid gap-x-3 gap-y-5 sm:grid-cols-2">
                        {(media.data ?? []).map(item => {
                          const kind = kindForMime(item.mime_type)
                          return (
                            <li key={item.id} className="min-w-0">
                              {item.url && kind === "image" ? (
                                // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from a private bucket; the image optimiser cannot fetch it
                                <img src={item.url} alt={item.caption ?? item.file_name} className="h-44 w-full rounded-lg object-cover" />
                              ) : item.url && kind === "video" ? (
                                <video src={item.url} controls preload="metadata" className="h-44 w-full rounded-lg bg-black object-contain" />
                              ) : (
                                <div className="flex h-44 items-center justify-center rounded-lg bg-muted px-3 text-center text-caption text-muted-foreground">This file did not load</div>
                              )}
                              <div className="mt-2 flex items-center gap-1">
                                {readOnly ? (
                                  <p className="min-w-0 flex-1 break-words text-caption">{item.caption ?? item.file_name}</p>
                                ) : (
                                  <Input
                                    aria-label={`Caption for ${item.file_name}`}
                                    placeholder="Caption"
                                    className="h-11"
                                    maxLength={200}
                                    defaultValue={item.caption ?? ""}
                                    onBlur={(event) => { if (event.target.value.trim() !== (item.caption ?? "")) setCaption.mutate({ id: item.id, caption: event.target.value }) }}
                                  />
                                )}
                                {(canManage || item.uploaded_by === currentUserId) && (
                                  <Button
                                    type="button"
                                    aria-label={`Remove ${item.file_name}`}
                                    variant="ghost" size="icon" className="shrink-0 text-destructive-text"
                                    onClick={async () => { if (await confirm({ message: `Remove ${item.file_name}? This cannot be undone.`, variant: "destructive" })) removeMedia.mutate(item) }}
                                  >
                                    <Trash2 aria-hidden="true" />
                                  </Button>
                                )}
                              </div>
                              <p className="text-caption text-muted-foreground">{formatBytes(item.size_bytes)}</p>
                            </li>
                          )
                        })}
                      </ul>
                    </ListState>
                  )}
                </section>

                {!readOnly && !submitted && gaps.length > 0 && (
                  <p className="text-caption text-muted-foreground">Still needed before submitting: {gaps.join(", ")}.</p>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                  {readOnly ? (
                    <Button type="button" variant="outline" onClick={() => setEditor(null)}>Close</Button>
                  ) : (
                    <>
                      {!submitted && (
                        <Button
                          type="button"
                          pending={save.isPending && save.variables === true}
                          disabled={gaps.length > 0 || save.isPending}
                          onClick={async () => {
                            if (await confirm({ title: "Submit this report?", message: "It will be visible to the whole Den and leadership, and filed in the repository.", confirmText: "Submit report" })) save.mutate(true)
                          }}
                        >
                          Submit report
                        </Button>
                      )}
                      <Button type="submit" variant={submitted ? "default" : "outline"} pending={save.isPending && save.variables === false} disabled={!draft.title.trim() || save.isPending}>
                        {submitted ? "Save changes" : "Save draft"}
                      </Button>
                    </>
                  )}
                  {report && (
                    <Button type="button" variant="outline" pending={exporting} onClick={exportPdf}>
                      {!exporting && <Download aria-hidden="true" />}PDF
                    </Button>
                  )}
                  {report && (canManage || (report.created_by === currentUserId && !submitted)) && (
                    <Button
                      type="button" variant="destructive" className="ml-auto"
                      onClick={async () => { if (await confirm({ message: `Delete "${report.title}" and its media? This cannot be undone.`, variant: "destructive" })) removeReport.mutate(report) }}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
