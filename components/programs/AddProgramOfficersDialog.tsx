"use client"

import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { OfficerPicker, type PickableOfficer } from "@/components/platform/OfficerPicker"
import { bulkAssignToasts } from "@/lib/chat-room-restore"
import { notifyError, UserFacingError } from "@/lib/notify"

type ProgramOfficer = { id: string; full_name: string | null; is_available_only?: boolean }

async function loadProgramOfficers(programId: string): Promise<ProgramOfficer[]> {
  const res = await fetch(`/api/officers/by-program?program_id=${encodeURIComponent(programId)}`)
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(body?.error || "The programme's officers could not be loaded")
  return (body?.officers ?? []) as ProgramOfficer[]
}

/**
 * Put named officers on a programme without sending an availability request.
 *
 * It writes through /api/admin/bulk-assign-program, the same route the
 * availability roster's "assign" uses, so an officer added here is on the
 * programme in exactly the same way: they are in its chat and they are listed
 * by /api/officers/by-program, which is where the journey form gets the
 * officers a Duty Officer can be picked from.
 *
 * Platform administrators, and the programme's own HOP: both that route and
 * the officer list refuse anyone else, so the page offers it to nobody else.
 */
export function AddProgramOfficersDialog({
  program, onClose,
}: {
  /** The programme to add to; null keeps the dialog closed. */
  program: { id: string; name: string } | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [picked, setPicked] = useState<PickableOfficer[]>([])
  const [saving, setSaving] = useState(false)
  const programId = program?.id ?? null

  const { data: onProgramme = [], isLoading: loadingOnProgramme, isError: onProgrammeFailed } = useQuery({
    queryKey: ["program-officers", programId],
    queryFn: () => loadProgramOfficers(programId as string),
    enabled: Boolean(programId),
    staleTime: 0,
    retry: false,
  })
  // Someone who only answered "yes" is not assigned yet, so they stay pickable.
  const assigned = useMemo(() => onProgramme.filter(officer => !officer.is_available_only), [onProgramme])
  // Everyone is listed; officers already on the programme carry an "Added" badge.
  const added = useMemo(() => new Map(assigned.map(officer => [officer.id, "Added"])), [assigned])

  const close = () => {
    if (saving) return
    setPicked([])
    onClose()
  }

  const toggle = (officer: PickableOfficer) => {
    setPicked(current => current.some(entry => entry.id === officer.id)
      ? current.filter(entry => entry.id !== officer.id)
      : [...current, officer])
  }

  const add = async () => {
    if (!program || picked.length === 0 || saving) return
    setSaving(true)
    try {
      const res = await fetch("/api/admin/bulk-assign-program", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ officer_ids: picked.map(officer => officer.id), program_id: program.id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok && res.status !== 207) throw new UserFacingError(data.error || "The officers could not be added")

      for (const notice of bulkAssignToasts(data, program.name)) toast[notice.kind](notice.message)
      if (data.inactive_count > 0) {
        toast.warning(`${data.inactive_count} deactivated officer${data.inactive_count === 1 ? " was" : "s were"} skipped. Reactivate them first.`)
      }
      queryClient.invalidateQueries({ queryKey: ["program-officers", program.id] })
      queryClient.invalidateQueries({ queryKey: ["program-assignments", program.id] })
      queryClient.invalidateQueries({ queryKey: ["officers"] })

      const failed = new Set<string>(Array.isArray(data.failed_ids) ? data.failed_ids : [])
      if (failed.size > 0) {
        // Usually an officer whose role has no programme title yet.
        toast.error(`${failed.size} officer${failed.size === 1 ? " was" : "s were"} not added. Give them a title on the Officers page, then try again.`)
        setPicked(current => current.filter(officer => failed.has(officer.id)))
        return
      }
      setPicked([])
      onClose()
    } catch (err) {
      notifyError(err, "The officers could not be added")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={Boolean(program)} onOpenChange={open => { if (!open) close() }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add officers to {program?.name}</DialogTitle>
          <DialogDescription>
            No availability request is sent. They join the programme chat and can be chosen as duty officer when you plan a journey.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-4">
          <OfficerPicker
            label="Officers to add"
            selected={picked.map(officer => officer.id)}
            onToggle={toggle}
            marked={added}
            disabled={saving}
            showAll
            everyone
          />

          {picked.length > 0 && (
            <div>
              <p className="mb-2 text-body font-semibold">Adding {picked.length}</p>
              <ul className="flex flex-wrap gap-2">
                {picked.map(officer => (
                  <li key={officer.id}>
                    <button
                      type="button"
                      onClick={() => toggle(officer)}
                      disabled={saving}
                      aria-label={`Remove ${officer.full_name || "officer"} from the list`}
                      className="inline-flex min-h-11 max-w-full items-center gap-2 break-words rounded-md border-[1.5px] border-input px-3 py-1 text-left text-body font-semibold hover:bg-muted disabled:opacity-60"
                    >
                      {officer.full_name || "Unnamed officer"}
                      <X className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-caption text-muted-foreground" role="status">
            {loadingOnProgramme
              ? "Checking who is already on this programme…"
              : onProgrammeFailed
                ? "Could not check who is already on this programme. Anyone already on it is left as they are."
                : assigned.length === 0
                  ? "Nobody has been added to this programme yet."
                  : `${assigned.length} officer${assigned.length === 1 ? " is" : "s are"} already on this programme, marked Added in the list.`}
          </p>
        </div>

        <div className="mt-5 flex justify-end gap-2 max-sm:[&>*]:flex-1">
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={add} disabled={picked.length === 0} pending={saving}>
            {picked.length === 0 ? "Add officers" : `Add ${picked.length} officer${picked.length === 1 ? "" : "s"}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
