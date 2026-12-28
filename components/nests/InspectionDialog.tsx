"use client"

import { useState } from "react"
import { AlertTriangle, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { INSPECTION_CHECKS, inspectionResult, type InspectionAnswers, type InspectionKey } from "@/components/nests/room-state"
import { cn } from "@/lib/utils"

export type InspectionOutcome = {
  status: "passed" | "attention"
  checklist: Record<InspectionKey, boolean>
  note: string
  failed: string[]
  reportIssue: boolean
}

type Props = {
  /** The inspection being done; null keeps the window closed. */
  inspectionId: string | null
  roomName: string
  canReportIssue: boolean
  saving: boolean
  onClose: () => void
  onSave: (outcome: InspectionOutcome) => void
}

/** The six room checks, each answered by the person standing in the room. */
export default function InspectionDialog({ inspectionId, ...props }: Props) {
  // Which inspection has answers in it, so a finished one does not mark the next as unsaved.
  const [touched, setTouched] = useState<string | null>(null)
  return (
    <Dialog open={Boolean(inspectionId)} dirty={inspectionId !== null && touched === inspectionId} onOpenChange={(open) => { if (!open) { setTouched(null); props.onClose() } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Inspect {props.roomName}</DialogTitle>
          <DialogDescription>Answer each check in the room. A problem takes an empty room out of service until a later inspection passes.</DialogDescription>
        </DialogHeader>
        {inspectionId && <InspectionForm key={inspectionId} {...props} onTouched={() => setTouched(inspectionId)} />}
      </DialogContent>
    </Dialog>
  )
}

function InspectionForm({ canReportIssue, saving, onSave, onTouched }: Omit<Props, "inspectionId"> & { onTouched: () => void }) {
  const [answers, setAnswers] = useState<InspectionAnswers>({})
  const [note, setNote] = useState("")
  const [reportIssue, setReportIssue] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const anyFailed = INSPECTION_CHECKS.some((check) => answers[check.key] === false)

  const allPassed = INSPECTION_CHECKS.every((check) => answers[check.key] === true)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const result = inspectionResult(answers, note)
    if (!result.ok) { setProblem(result.reason); return }
    setProblem(null)
    onSave({ status: result.status, checklist: result.checklist, failed: result.failed, note: note.trim(), reportIssue: canReportIssue && result.failed.length > 0 && reportIssue })
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-4">
      <ul className="divide-y divide-border">
        {INSPECTION_CHECKS.map((check) => (
          <li key={check.key} role="group" aria-label={check.label} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
            <span className="min-w-0 flex-[1_1_11rem] break-words text-body">{check.label}</span>
            <span className="flex shrink-0 gap-2">
              {([[true, "Passed"], [false, "Problem"]] as const).map(([value, label]) => {
                const chosen = answers[check.key] === value
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => { setAnswers((current) => ({ ...current, [check.key]: value })); setProblem(null); onTouched() }}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-1.5 rounded-md border-[1.5px] px-3 text-row",
                      !chosen && "border-input hover:bg-muted",
                      chosen && (value ? "border-foreground bg-foreground text-card" : "border-warning-edge bg-warning-wash text-warning-text"),
                    )}
                  >
                    {chosen && value && <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />}
                    {label}
                  </button>
                )
              })}
            </span>
          </li>
        ))}
      </ul>
      <Field label={anyFailed ? "What is wrong" : "Note"} required={anyFailed}>
        {(control) => <Textarea {...control} rows={3} value={note} onChange={(event) => { setNote(event.target.value); setProblem(null); onTouched() }} />}
      </Field>
      {anyFailed && canReportIssue && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body">
          <input type="checkbox" className="h-6 w-6 shrink-0 accent-[hsl(var(--foreground))]" checked={reportIssue} onChange={(event) => setReportIssue(event.target.checked)} />
          Report this as a room issue next
        </label>
      )}
      {problem && <p role="alert" className="flex items-start gap-1.5 text-body font-semibold text-warning-text"><AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />{problem}</p>}
      <DialogFooter>
        <DialogClose size="lg">Cancel</DialogClose>
        <Button type="submit" size="lg" pending={saving}>{anyFailed ? "Save, needs attention" : allPassed ? "Save, room passed" : "Save inspection"}</Button>
      </DialogFooter>
    </form>
  )
}
