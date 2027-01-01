"use client"

import * as React from "react"
import { AlertTriangle, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"

/* What the Nest and the Den build their lists and windows from. No data, no state. */

/** One line of a `Rows` panel that holds more than `Row` can: buttons, notes, several facts. */
export function PanelRow({ className, ...props }: React.LiHTMLAttributes<HTMLLIElement>) {
  return (
    <li
      className={cn(
        "relative min-w-0 px-3.5 py-3 before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden",
        className,
      )}
      {...props}
    />
  )
}

export interface RecordRowProps {
  title: React.ReactNode
  /** A picture of the person, 40 px. */
  leading?: React.ReactNode
  /** Beside the title on a wide screen, above the buttons on a phone: a state or a time. */
  state?: React.ReactNode
  /** Its own buttons. The one to press next comes first. */
  actions?: React.ReactNode
  /** Muted lines under the title. */
  children?: React.ReactNode
  className?: string
}

/** A thing with its facts, its state and its buttons. Names wrap; nothing is cut. */
export function RecordRow({ title, leading, state, actions, children, className }: RecordRowProps) {
  return (
    <PanelRow className={cn("flex items-start gap-3", className)}>
      {leading}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:flex-row sm:items-start sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="min-w-0 break-words text-row">{title}</h3>
            {state}
          </div>
          {children && <div className="mt-0.5 space-y-1 break-words text-caption text-muted-foreground">{children}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </PanelRow>
  )
}

/** Something that is blocked or could not be checked. */
export function Notice({ children, onRetry, retrying = false, className }: { children: React.ReactNode; onRetry?: () => void; retrying?: boolean; className?: string }) {
  return (
    <div role={onRetry ? "alert" : "status"} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground", className)}>
      <AlertTriangle className="h-5 w-5 shrink-0 text-warning-text" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-48 break-words">{children}</p>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} pending={retrying}>
          {!retrying && <RefreshCw aria-hidden="true" />}Retry
        </Button>
      )}
    </div>
  )
}

const GOOD = ["ready", "passed", "resolved", "verified", "closed", "checked_in", "delivered"]
const BLOCKED = ["out_of_service", "failed", "attention", "critical", "reinspection_required"]

/** A state in words. Green is a tick, amber is something in the way, the rest is grey. */
export function StateBadge({ status, children }: { status: string | null | undefined; children: string }) {
  const variant = GOOD.includes(status ?? "") ? "success" : BLOCKED.includes(status ?? "") ? "warning" : "secondary"
  return <Badge variant={variant}>{children}</Badge>
}

export interface ChoiceProps {
  label: React.ReactNode
  value: string
  onChange: (value: string) => void
  options: { value: string; label: React.ReactNode }[]
  placeholder?: string
  /** Offers "no choice" as an entry of its own, for a field that may stay empty. */
  none?: string
  hint?: React.ReactNode
  required?: boolean
  disabled?: boolean
  id?: string
  className?: string
}

/** A labelled list to pick from. An empty string is "nothing chosen". */
export function Choice({ label, value, onChange, options, placeholder = "Choose", none, hint, required, disabled, id, className }: ChoiceProps) {
  return (
    <Field label={label} hint={hint} required={required} id={id} className={className}>
      {control => (
        <Select value={value || (none ? "none" : "")} onValueChange={next => onChange(next === "none" ? "" : next)} disabled={disabled}>
          <SelectTrigger {...control}><SelectValue placeholder={placeholder} /></SelectTrigger>
          <SelectContent>
            {none && <SelectItem value="none">{none}</SelectItem>}
            {options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
            {options.length === 0 && !none && <SelectItem value="empty" disabled>Nothing to choose from</SelectItem>}
          </SelectContent>
        </Select>
      )}
    </Field>
  )
}

export interface FormWindowProps {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  description?: React.ReactNode
  /** Something was typed, so closing asks first. */
  dirty?: boolean
  onSubmit: () => void
  submitLabel: string
  pending?: boolean
  disabled?: boolean
  className?: string
  children: React.ReactNode
}

/** A form in a window of its own: a sheet on a phone, with Cancel and one button at its end. */
export function FormWindow({ open, onClose, title, description, dirty, onSubmit, submitLabel, pending = false, disabled, className, children }: FormWindowProps) {
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose() }} dirty={dirty}>
      <DialogContent className={className}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={event => { event.preventDefault(); if (!pending) onSubmit() }} className="mt-4 space-y-4">
          {children}
          <DialogFooter className="pt-1">
            <DialogClose size="lg">Cancel</DialogClose>
            <Button type="submit" size="lg" pending={pending} disabled={disabled}>{submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Two fields beside each other from a tablet up. */
export function Pair({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("grid min-w-0 gap-4 sm:grid-cols-2", className)} {...props} />
}
