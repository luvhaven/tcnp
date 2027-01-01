'use client'

import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/error-state'
import { Camera, Lock, Mail, Phone } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { notifyError } from '@/lib/notify'
import { withoutSpeakerDetails } from '@/lib/constants/papaBriefingFields'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { PapaAssistantList, SpeakingSlotList } from '@/components/papas/PapaLists'
import { entourageOf, papaAssistants, speakingSlots } from '@/components/papas/briefing-values'
import { entourageLine, papaInitials, papaLine, papaName, stageNeeds } from '@/components/papas/papa-facts'
import { Fact, Facts } from '@/components/route/PageParts'
import { cn } from '@/lib/utils'
import {
  EMPTY_PAPA_PRIVATE_DETAILS,
  PASSPORT_COUNTRY_MAX,
  PASSPORT_NUMBER_MAX,
  formatPassportExpiry,
  hasPapaPrivateDetails,
  normalisePapaPrivateDetails,
  passportExpiryStatus,
  upsertPapaPrivateDetails,
  type PapaPrivateDetails,
} from '@/lib/papa-privacy'

type PapaDetails = {
  id: string
  full_name: string
  title?: string | null
  is_music_minister?: boolean | null
  profile_photo_url?: string | null
  nationality?: string | null
  phone?: string | null
  email?: string | null
  flight_number?: string | null
  airline?: string | null
  flight_arrival_time?: string | null
  flight_departure_time?: string | null
  arrival_city?: string | null
  arrival_country?: string | null
  short_bio?: string | null
  mic_preference?: string | null
  presentation_style?: string | null
  water_temperature?: string | null
  needs_water_on_stage?: boolean | null
  has_slides?: boolean | null
  needs_clicker?: boolean | null
  needs_face_towels?: boolean | null
  uses_stage_props?: boolean | null
  stage_props_details?: string | null
  special_requirements?: string | null
  food_preferences?: string | null
  dietary_restrictions?: string | null
  accommodation_preferences?: string | null
  additional_notes?: string | null
  speaking_schedule?: any
  entourage_count?: number | null
  personal_assistants?: any
}

/** The private-details read, owned by the caller (fetched only when allowed). */
export type PapaPassportState = {
  details: PapaPrivateDetails | null | undefined
  isLoading: boolean
  isError: boolean
  onRetry?: () => void
  retrying?: boolean
}

type PapaDetailsViewProps = {
  papa: PapaDetails
  programName?: string | null
  canManage?: boolean
  /**
   * can_view_papa_passport: Command / platform admins and Alpha head or
   * sub-leads. Everyone else never sees the passport block, and the caller
   * never fetches it for them.
   */
  canViewPassport?: boolean
  /** Passport read state; required with canViewPassport. */
  passport?: PapaPassportState
  /** Passport edits follow the same rule as reads. */
  canEditPassport?: boolean
  onPassportSaved?: (details: PapaPrivateDetails) => void
  onEdit?: () => void
  onChangePhoto?: () => void
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="text-title-sm font-extrabold">{title}</h4>
      {children}
    </section>
  )
}

/** One fact, left out when there is nothing to say. `prose` is for sentences, which are not set in bold. */
function Known({ name, value, prose = false }: { name: string; value?: ReactNode; prose?: boolean }) {
  if (value === null || value === undefined || value === '') return null
  return <Fact name={name}><span className={cn('whitespace-pre-wrap', prose && 'font-normal')}>{value}</span></Fact>
}

const EXPIRY_NOTE: Record<string, string | undefined> = { expired: 'Expired', expiring: 'Under 6 months left' }

/**
 * Restricted passport block (papa_private_details). Shown only to people
 * can_view_papa_passport admits; saves go straight to that table, never to
 * papas, so the number is never copied into the shared Papa record.
 */
export function PapaPassportPanel({
  papaId,
  papaName,
  state,
  canEdit = false,
  onSaved,
  className,
}: {
  papaId: string
  papaName: string
  state: PapaPassportState
  canEdit?: boolean
  onSaved?: (details: PapaPrivateDetails) => void
  className?: string
}) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<PapaPrivateDetails>(EMPTY_PAPA_PRIVATE_DETAILS)
  const details = state.details ?? null
  const expiryNote = EXPIRY_NOTE[passportExpiryStatus(details?.passport_expiry)]
  const fieldId = (name: string) => `papa-${papaId}-${name}`

  const startEdit = () => {
    setDraft({ ...EMPTY_PAPA_PRIVATE_DETAILS, ...(details ?? {}) })
    setEditing(true)
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    try {
      const saved = await upsertPapaPrivateDetails(createClient() as any, papaId, normalisePapaPrivateDetails(draft))
      onSaved?.(saved)
      setEditing(false)
      toast.success('Passport details saved')
    } catch (error) {
      notifyError(error, 'Failed to save passport details')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className={className ?? 'rounded-lg bg-muted px-3.5 py-3 [--sf:var(--muted)]'} aria-label={`Passport details for ${papaName}`}>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-row font-extrabold">
          <Lock className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
          Passport
          <span className="sr-only">(restricted to Command and Alpha leads)</span>
        </h4>
        {canEdit && !editing && !state.isLoading && !state.isError && (
          <Button type="button" variant="outline" onClick={startEdit} aria-label={`Edit passport details for ${papaName}`}>
            {hasPapaPrivateDetails(details) ? 'Edit' : 'Add passport'}
          </Button>
        )}
      </div>

      {state.isLoading ? (
        <div className="space-y-2 pb-1" aria-busy="true" role="status" aria-label="Loading passport details">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-28" />
        </div>
      ) : state.isError ? (
        <ErrorState
          title="Passport details did not load"
          description="They stay hidden until they load."
          onRetry={state.onRetry}
          retrying={state.retrying}
        />
      ) : editing ? (
        <form onSubmit={save} className="mt-2 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id={fieldId('passport-number')} label="Passport number">
              {(control) => (
                <Input
                  {...control}
                  autoComplete="off"
                  maxLength={PASSPORT_NUMBER_MAX}
                  value={draft.passport_number ?? ''}
                  onChange={(e) => setDraft({ ...draft, passport_number: e.target.value })}
                />
              )}
            </Field>
            <Field id={fieldId('passport-country')} label="Issuing country">
              {(control) => (
                <Input
                  {...control}
                  autoComplete="off"
                  maxLength={PASSPORT_COUNTRY_MAX}
                  value={draft.passport_country ?? ''}
                  onChange={(e) => setDraft({ ...draft, passport_country: e.target.value })}
                />
              )}
            </Field>
            <Field id={fieldId('passport-expiry')} label="Expiry date">
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={draft.passport_expiry ?? ''}
                  onChange={(e) => setDraft({ ...draft, passport_expiry: e.target.value })}
                />
              )}
            </Field>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="dark" pending={saving}>
              Save passport
            </Button>
          </div>
        </form>
      ) : hasPapaPrivateDetails(details) ? (
        <Facts>
          <Known name="Number" value={details?.passport_number} />
          <Known name="Issued by" value={details?.passport_country} />
          <Known
            name="Expires"
            value={details?.passport_expiry ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                {formatPassportExpiry(details.passport_expiry)}
                {expiryNote && <Badge variant="warning">{expiryNote}</Badge>}
              </span>
            ) : null}
          />
        </Facts>
      ) : (
        <p className="pb-1 text-body text-muted-foreground">No passport details on file.</p>
      )}
    </section>
  )
}

/** Read-only dossier for a single Papa: photo, contact, flight, stage and entourage details. */
export default function PapaDetailsView({
  papa: storedPapa,
  programName,
  canManage,
  canViewPassport = false,
  passport,
  canEditPassport = false,
  onPassportSaved,
  onEdit,
  onChangePhoto,
}: PapaDetailsViewProps) {
  // A music minister's dossier leaves out what only a speaker needs.
  const papa = withoutSpeakerDetails(storedPapa)
  const isMusicMinister = Boolean(papa.is_music_minister)
  const schedule = speakingSlots(papa.speaking_schedule)
  const assistants = papaAssistants(papa.personal_assistants)
  const needs = stageNeeds(papa)
  const people = entourageLine(papa, entourageOf(papa))

  return (
    <div className="mt-4 space-y-6">
      <div className="flex items-center gap-4">
        <span className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted sm:h-28 sm:w-28">
          {papa.profile_photo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={papa.profile_photo_url} alt={papa.full_name} className="h-full w-full object-cover object-top" />
          ) : (
            <span className="text-title-lg">{papaInitials(papa)}</span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-title font-extrabold">{papaName(papa)}</h3>
          <p className="mt-1 text-caption text-muted-foreground">{papaLine(papa, programName)}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 [&>*]:flex-[1_1_9rem] sm:[&>*]:flex-none">
        {canManage && onEdit && <Button variant="dark" onClick={onEdit}>Edit details</Button>}
        {papa.phone && (
          <Button asChild variant="outline">
            <a href={`tel:${papa.phone}`} aria-label={`Call ${papa.full_name} on ${papa.phone}`}><Phone aria-hidden="true" />{papa.phone}</a>
          </Button>
        )}
        {papa.email && (
          <Button asChild variant="outline">
            <a href={`mailto:${papa.email}`} aria-label={`Email ${papa.full_name}`}><Mail aria-hidden="true" />Email</a>
          </Button>
        )}
        {canManage && onChangePhoto && (
          <Button variant="outline" onClick={onChangePhoto}>
            <Camera aria-hidden="true" />{papa.profile_photo_url ? 'Change photo' : 'Add photo'}
          </Button>
        )}
      </div>

      {(papa.flight_number || papa.airline || papa.flight_arrival_time || papa.arrival_city) && (
        <Section title="Travel">
          <Facts>
            <Known name="Flight" value={[papa.airline, papa.flight_number].filter(Boolean).join(' ')} />
            <Known name="Arrives" value={formatLagosDateTime(papa.flight_arrival_time)} />
            <Known name="Departs" value={formatLagosDateTime(papa.flight_departure_time)} />
            <Known name="Arrival city" value={[papa.arrival_city, papa.arrival_country].filter(Boolean).join(', ')} />
          </Facts>
        </Section>
      )}

      {/* Passport sits outside Travel: a Papa without a flight still has one. */}
      {canViewPassport && passport && (
        <PapaPassportPanel
          papaId={papa.id}
          papaName={papa.full_name}
          state={passport}
          canEdit={canEditPassport}
          onSaved={onPassportSaved}
        />
      )}

      {schedule.length > 0 && (
        <Section title={isMusicMinister ? 'Ministration schedule' : 'Speaking schedule'}>
          <SpeakingSlotList value={schedule} />
        </Section>
      )}

      <Section title={isMusicMinister ? 'Stage' : 'Presentation'}>
        <Facts>
          <Known name="Mic preference" value={papa.mic_preference || <span className="font-normal text-muted-foreground">Not set</span>} />
          <Known name="Stage needs" value={needs.length ? needs.join(', ') : <span className="font-normal text-muted-foreground">None recorded</span>} />
          <Known name="Stage props" value={papa.uses_stage_props ? papa.stage_props_details : null} prose />
          <Known name="Presentation style" value={papa.presentation_style} prose />
          <Known name="Special requirements" value={papa.special_requirements} prose />
        </Facts>
      </Section>

      {(papa.food_preferences || papa.dietary_restrictions || papa.accommodation_preferences || papa.additional_notes) && (
        <Section title="Preferences">
          <Facts>
            <Known name="Food" value={papa.food_preferences} prose />
            <Known name="Must not eat" value={papa.dietary_restrictions} prose />
            <Known name="Nest" value={papa.accommodation_preferences} prose />
            <Known name="Notes" value={papa.additional_notes} prose />
          </Facts>
        </Section>
      )}

      {(assistants.length > 0 || people) && (
        <Section title={isMusicMinister ? 'Personal assistants and band' : 'Personal assistants'}>
          {people && <p className="mt-0.5 text-caption text-muted-foreground">Entourage of {people}</p>}
          <PapaAssistantList value={assistants} />
        </Section>
      )}

      {papa.short_bio && (
        <Section title="Bio">
          <p className="mt-1 max-w-prose whitespace-pre-wrap text-body">{papa.short_bio}</p>
        </Section>
      )}
    </div>
  )
}
