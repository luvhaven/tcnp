"use client"

import * as React from "react"
import { AlertTriangle } from "lucide-react"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

/** Spread these on the input, SelectTrigger, Textarea or date picker. */
export interface FieldControlProps {
  id: string
  "aria-describedby": string | undefined
  "aria-invalid": true | undefined
}

export interface FieldProps {
  label: React.ReactNode
  /** Shown under the control and read with it. */
  hint?: React.ReactNode
  /** Replaces the hint while there is something to correct. */
  error?: React.ReactNode
  /** Marks the label; still set `required` on the control if the browser should check it. */
  required?: boolean
  /** Only when something else has to point at the control. */
  id?: string
  className?: string
  children: (control: FieldControlProps) => React.ReactNode
}

/**
 * A labelled control: tapping the label focuses it, and a screen reader reads
 * the label, the hint and the error with it.
 *
 *   <Field label="Phone" error={errors.phone}>
 *     {(control) => <Input {...control} value={phone} onChange={…} />}
 *   </Field>
 */
export function Field({ label, hint, error, required = false, id, className, children }: FieldProps) {
  const generated = React.useId()
  const controlId = id ?? generated
  const noteId = `${controlId}-note`
  const note = error || hint

  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={controlId}>
        {label}
        {required && <span className="font-normal text-muted-foreground"> (required)</span>}
      </Label>
      {children({
        id: controlId,
        "aria-describedby": note ? noteId : undefined,
        "aria-invalid": error ? true : undefined,
      })}
      {note && (
        <p id={noteId} role={error ? "alert" : undefined} className={cn("text-caption", error ? "flex items-start gap-1.5 font-semibold text-warning-text" : "text-muted-foreground")}>
          {error && <AlertTriangle className="h-[1.125rem] w-[1.125rem] shrink-0" aria-hidden="true" />}
          {error ? <span className="min-w-0">{note}</span> : note}
        </p>
      )}
    </div>
  )
}
