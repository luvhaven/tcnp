'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { notifyError, UserFacingError } from '@/lib/notify'
import { Edit2, Save, X, CheckCircle, User, Music } from 'lucide-react'
import { cn } from '@/lib/utils'
import { briefingConfigFor, withoutSpeakerDetails, type RoleBriefingConfig, type PapaField } from '@/lib/constants/papaBriefingFields'
import { AssistantEditor, PapaAssistantList, SpeakingSlotEditor, SpeakingSlotList } from '@/components/papas/PapaLists'
import { entourageOf, filledRows, isBlank, papaAssistants, speakingSlots, withOneEntourage } from '@/components/papas/briefing-values'
import { fromLocalInputValue, toLocalInputValue } from '@/lib/den-work'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { PapaPassportPanel, type PapaPassportState } from '@/components/papas/PapaDetailsView'
import type { PapaPrivateDetails } from '@/lib/papa-privacy'

// ── Types ────────────────────────────────────────────────────────────────────

export type PapaBriefingPapa = {
  id: string
  full_name: string
  title?: string | null
  profile_photo_url?: string | null
  organization?: string | null
  position?: string | null
  is_music_minister?: boolean | null
  [key: string]: any // all the flexible Papa columns
}

interface PapaBriefingCardProps {
  papa: PapaBriefingPapa
  config: RoleBriefingConfig
  canEdit: boolean // true if the viewing user is a team lead
  /**
   * Restricted passport details (papa_private_details). Passed only when the
   * viewer may see them (can_view_papa_passport) and the config shows them.
   */
  passport?: PapaPassportState
  canEditPassport?: boolean
  onPassportSaved?: (details: PapaPrivateDetails) => void
  /** A briefing was saved, so the list it came from is out of date. */
  onSaved?: () => void
  /** Shown instead of the Papa's photo and name, where the page already shows them. */
  heading?: string
  /** An edit was opened or closed, so a window can ask before it throws one away. */
  onEditingChange?: (editing: boolean) => void
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function renderValue(field: PapaField, value: any): React.ReactNode {
  switch (field.type) {
    case 'boolean':
      return value ? (
        <span className="inline-flex items-center gap-1 text-sm font-medium text-success">
          <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Yes
        </span>
      ) : (
        <span className="text-sm text-muted-foreground">No</span>
      )
    case 'datetime':
      return <span className="text-sm font-medium">{formatLagosDateTime(value, String(value))}</span>
    case 'jsonb':
      return field.key === 'personal_assistants' ? <PapaAssistantList value={value} /> : <SpeakingSlotList value={value} />
    default:
      return <span className="whitespace-pre-wrap break-words text-sm font-medium">{String(value)}</span>
  }
}

/** What an edit starts from, in the form its field works with. */
function draftValue(field: PapaField, papa: PapaBriefingPapa): any {
  const value = field.key === 'entourage_count' ? entourageOf(papa) : papa[field.key]
  if (field.type === 'datetime') return toLocalInputValue(value)
  if (field.type === 'jsonb') return field.key === 'personal_assistants' ? papaAssistants(value) : speakingSlots(value)
  return value ?? null
}

/** The same value as the database holds it. */
function savedValue(field: PapaField, value: any): any {
  if (field.type === 'datetime') return fromLocalInputValue(value || '')
  if (field.type === 'jsonb') return filledRows(value)
  return value === '' ? null : value
}

/** The Papa form does not ask for these, so they are shown when known and never called missing. */
const NEVER_ASKED = ['arrival_date', 'departure_date']

// ── Editable field renderer ───────────────────────────────────────────────────

function EditableField({
  id,
  isMusicMinister,
  field,
  value,
  onChange,
}: {
  id: string
  isMusicMinister: boolean
  field: PapaField
  value: any
  onChange: (key: string, val: any) => void
}) {
  if (field.type === 'boolean') {
    return (
      <Select
        value={value === true ? 'yes' : value === false ? 'no' : ''}
        onValueChange={(v) => onChange(field.key, v === 'yes')}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder="Select..." />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="yes">Yes</SelectItem>
          <SelectItem value="no">No</SelectItem>
        </SelectContent>
      </Select>
    )
  }

  if (field.type === 'select' && field.options) {
    // The Papa form and the units wrote some choices differently ("Room Temperature"),
    // and a saved value that is not in the list left the box empty.
    const current = value ? field.options.find((opt) => opt.toLowerCase() === String(value).toLowerCase()) ?? value : ''
    const options = !current || field.options.includes(current) ? field.options : [...field.options, current]
    return (
      <Select value={current} onValueChange={(v) => onChange(field.key, v)}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Select..." />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt} value={opt}>{opt}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  if (field.type === 'textarea') {
    return (
      <Textarea
        id={id}
        value={value ?? ''}
        onChange={(e) => onChange(field.key, e.target.value)}
        rows={2}
        className="text-base sm:text-sm resize-none"
      />
    )
  }

  if (field.type === 'number') {
    return (
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        value={value ?? ''}
        onChange={(e) => onChange(field.key, e.target.value ? Math.max(0, Math.trunc(Number(e.target.value))) : null)}
      />
    )
  }

  if (field.type === 'datetime') {
    return <Input id={id} type="datetime-local" value={value ?? ''} onChange={(e) => onChange(field.key, e.target.value)} />
  }

  if (field.type === 'jsonb') {
    return field.key === 'personal_assistants'
      ? <AssistantEditor assistants={value} isMusicMinister={isMusicMinister} onChange={(rows) => onChange(field.key, rows)} />
      : <SpeakingSlotEditor slots={value} isMusicMinister={isMusicMinister} onChange={(rows) => onChange(field.key, rows)} />
  }

  return (
    <Input
      id={id}
      value={value ?? ''}
      onChange={(e) => onChange(field.key, e.target.value)}
      placeholder={field.hint}
    />
  )
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function PapaBriefingCard({ papa: papaProp, config: unitConfig, canEdit, passport, canEditPassport = false, onPassportSaved, onSaved, heading, onEditingChange }: PapaBriefingCardProps) {
  // Saved edits overlay the row they were made on (props are never mutated).
  // A newer row from the server replaces them: it may hold somebody else's change.
  const [saved, setSaved] = useState<{ row: PapaBriefingPapa; values: Record<string, any> } | null>(null)
  const papa: PapaBriefingPapa = saved?.row === papaProp ? { ...papaProp, ...saved.values } : papaProp
  const config = withOneEntourage(briefingConfigFor(unitConfig, papa))
  const shown = withoutSpeakerDetails(papa) // for reading; edits start from papa itself
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<Record<string, any>>({})
  // What the edit started from, so only what the officer changed is sent.
  const [started, setStarted] = useState<Record<string, any>>({})

  useEffect(() => {
    onEditingChange?.(editing)
    return () => onEditingChange?.(false)
  }, [editing, onEditingChange])

  const editableSet = new Set(config.editableFields)

  const startEdit = () => {
    const initial = Object.fromEntries(config.viewFields
      .filter((field) => editableSet.has(field.key))
      .map((field) => [field.key, draftValue(field, papa)]))
    setStarted(initial)
    setDraft(initial)
    setEditing(true)
  }

  const cancelEdit = () => {
    setDraft({})
    setEditing(false)
  }

  const handleChange = (key: string, value: any) => {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    // Sending every field put back an old flight time that Command had corrected
    // while this card was open.
    const changes = Object.fromEntries(config.viewFields
      .filter((field) => field.key in draft && JSON.stringify(draft[field.key]) !== JSON.stringify(started[field.key]))
      .map((field) => [field.key, savedValue(field, draft[field.key])]))
    if (Object.keys(changes).length === 0) {
      cancelEdit()
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/papas/${papa.id}/role-update`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new UserFacingError(json.error || 'We could not save this briefing. Try again.')

      toast.success(`Briefing for ${papa.full_name} saved`)
      // Shown at once; the list is read again behind it.
      // The route writes the entourage figure to both columns, so this does too.
      const both = 'entourage_count' in changes ? { entourage_size: changes.entourage_count } : {}
      setSaved({ row: papaProp, values: { ...(saved?.row === papaProp ? saved.values : {}), ...changes, ...both } })
      onSaved?.()
      setEditing(false)
      setDraft({})
    } catch (err) {
      notifyError(err, 'We could not save this briefing')
    } finally {
      setSaving(false)
    }
  }

  const valueOf = (field: PapaField) => field.key === 'entourage_count' ? entourageOf(shown) : shown[field.key]
  const isEditable = (field: PapaField) => editing && editableSet.has(field.key)
  // One line for everything still missing, so the facts are not lost between
  // rows of "Not specified".
  const missing = config.viewFields.filter((field) => isBlank(valueOf(field)))
  const fieldsShown = config.viewFields.filter((field) => isEditable(field) || !missing.includes(field))
  const notYetGiven = missing.filter((field) => !isEditable(field) && !NEVER_ASKED.includes(field.key))
  const hasData = missing.length < config.viewFields.length
  const formId = `briefing-${papa.id}`

  return (
    <Card className={cn(
      'transition-all duration-200 hover:shadow-md',
      editing && 'ring-2 ring-primary/30 shadow-md'
    )}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3 large-text:flex-wrap">
          {heading ? <CardTitle className="min-w-0 text-base">{heading}</CardTitle> : (
          <div className="flex min-w-0 items-center gap-3 large-text:flex-1 large-text:basis-32">
            {papa.profile_photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={papa.profile_photo_url}
                alt=""
                className="h-10 w-10 shrink-0 rounded-full object-cover object-top border"
              />
            ) : (
              <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <User className="h-5 w-5 text-primary" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0 break-words">
              <CardTitle className="text-base">
                {papa.title ? `${papa.title} ` : ''}{papa.full_name}
              </CardTitle>
              {papa.is_music_minister && (
                <Badge variant="secondary" className="mt-1 gap-1 text-xs font-medium"><Music className="h-3 w-3" aria-hidden="true" />Music minister</Badge>
              )}
              {(papa.organization || papa.position) && (
                <CardDescription className="text-xs">
                  {[papa.position, papa.organization].filter(Boolean).join(' · ')}
                </CardDescription>
              )}
            </div>
          </div>
          )}

          <div className="flex items-center gap-2 flex-shrink-0">
            {!hasData && !editing && (
              <Badge variant="outline" className="text-xs text-muted-foreground">
                No data yet
              </Badge>
            )}
            {canEdit && !editing && (
              <Button type="button" size="sm" variant="outline" onClick={startEdit} className="min-h-11 gap-1 text-xs sm:min-h-8" aria-label={`Edit briefing for ${papa.full_name}`}>
                <Edit2 className="h-3 w-3" aria-hidden="true" /> Edit
              </Button>
            )}
            {editing && (
              <>
                <Button type="button" size="sm" variant="outline" onClick={cancelEdit} className="min-h-11 gap-1 text-xs sm:min-h-8" disabled={saving}>
                  <X className="h-3 w-3" aria-hidden="true" /> Cancel
                </Button>
                <Button type="submit" form={formId} size="sm" className="min-h-11 gap-1 text-xs sm:min-h-8" pending={saving}>
                  <Save className="h-3 w-3" aria-hidden="true" />
                  Save
                </Button>
              </>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <form id={formId} onSubmit={handleSave} className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          {fieldsShown.map((field) => {
            const fieldId = `${formId}-${field.key}`
            const wide = field.type === 'textarea' || field.type === 'jsonb'
            return (
              <div key={field.key} className={cn('min-w-0 space-y-1', wide && 'sm:col-span-2')}>
                {isEditable(field) && field.type !== 'jsonb' ? (
                  <Label htmlFor={fieldId} className="text-xs font-medium text-primary">{field.label}</Label>
                ) : (
                  <p className={cn('text-xs font-medium', isEditable(field) ? 'text-primary' : 'text-muted-foreground')}>{field.label}</p>
                )}
                {isEditable(field) ? (
                  <EditableField id={fieldId} isMusicMinister={Boolean(papa.is_music_minister)} field={field} value={draft[field.key]} onChange={handleChange} />
                ) : (
                  <div className="min-h-[1.5rem]">{renderValue(field, valueOf(field))}</div>
                )}
              </div>
            )
          })}
        </form>
        {notYetGiven.length > 0 && (
          <p className="text-xs text-muted-foreground">Not yet given: {notYetGiven.map((field) => field.label).join(', ')}.</p>
        )}
        {passport && (
          <PapaPassportPanel
            papaId={papa.id}
            papaName={papa.full_name}
            state={passport}
            canEdit={canEditPassport}
            onSaved={onPassportSaved}
            className="rounded-lg border border-warning/30 bg-warning/5 p-3"
          />
        )}
      </CardContent>
    </Card>
  )
}
