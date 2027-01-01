'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { Field } from '@/components/ui/field'
import { Input, type InputProps } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { DialogClose } from '@/components/ui/dialog'
import { Lock } from 'lucide-react'
import { HoodTabs } from '@/components/route/HoodTabs'
import { cn } from '@/lib/utils'
import { FormFooter, NativeSelect } from '@/components/journeys/FormParts'
import { AssistantEditor, SpeakingSlotEditor } from '@/components/papas/PapaLists'
import { filledRows, papaAssistants, speakingSlots } from '@/components/papas/briefing-values'
import { micOptionsFor } from '@/lib/constants/papaBriefingFields'
import { PASSPORT_COUNTRY_MAX, PASSPORT_NUMBER_MAX } from '@/lib/papa-privacy'
import { toLocalInputValue } from '@/lib/den-work'

/** A box to tick, 44 high, with its words beside it. */
function Tick({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label htmlFor={id} className={cn('flex min-h-11 cursor-pointer items-start gap-3 rounded-md border-[1.5px] px-3 py-2.5', checked ? 'border-foreground' : 'border-input')}>
      <input
        type="checkbox"
        id={id}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={hint ? `${id}_hint` : undefined}
        className="h-5 w-5 shrink-0 accent-foreground"
      />
      <span className="min-w-0">
        <span className="block text-body font-semibold">{label}</span>
        {hint && <span id={`${id}_hint`} className="mt-0.5 block text-caption text-muted-foreground">{hint}</span>}
      </span>
    </label>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h3 className="text-title-sm font-extrabold">{title}</h3>
      {children}
    </section>
  )
}

type PapaFormData = {
  // Basic Info
  event_id: string
  title: string
  full_name: string
  is_music_minister: boolean
  // Restricted (papa_private_details). Only shown, and only saved, for
  // people can_view_papa_passport admits; the parent writes them separately.
  passport_number: string
  passport_country: string
  passport_expiry: string
  email: string
  phone: string
  flight_number: string
  airline: string
  flight_departure_time: string
  flight_arrival_time: string
  arrival_city: string
  arrival_country: string
  nationality: string
  short_bio: string

  // Presentation
  uses_stage_props: boolean
  needs_water_on_stage: boolean
  water_temperature: string
  has_slides: boolean
  needs_clicker: boolean
  needs_face_towels: boolean
  mic_preference: string
  stage_props_details: string
  presentation_style: string
  special_requirements: string

  // Preferences
  food_preferences: string
  dietary_restrictions: string
  accommodation_preferences: string
  additional_notes: string

  // Speaking
  speaking_schedule: Array<{
    day: string
    time: string
    topic: string
  }>

  // Entourage
  entourage_count: number
  personal_assistants: Array<{
    name: string
    role: string
    phone: string
  }>
}

type PapaFormTabsProps = {
  initialData?: Partial<PapaFormData>
  events: Array<{ id: string; name: string }>
  onSubmit: (data: PapaFormData) => Promise<void>
  /** Tells the dialog there is something to lose, so closing it asks first. */
  onDirtyChange?: (dirty: boolean) => void
  isEditing?: boolean
  /** The parent's save is in flight (e.g. mutation.isPending). */
  pending?: boolean
  /**
   * Show the passport fields. Only for Command / Alpha leads, and only once
   * the stored passport has loaded (so an unloaded value is never saved).
   */
  showPassport?: boolean
  /** Shown in place of the passport fields (e.g. they could not be loaded). */
  passportNotice?: ReactNode
}

export default function PapaFormTabs({
  initialData,
  events,
  onSubmit,
  onDirtyChange,
  isEditing = false,
  pending = false,
  showPassport = false,
  passportNotice,
}: PapaFormTabsProps) {
  const [activeTab, setActiveTab] = useState('basic')
  const [submitting, setSubmitting] = useState(false)
  const busy = pending || submitting
  const [errors, setErrors] = useState<{ event_id?: string; title?: string; full_name?: string }>({})
  const [saved] = useState<PapaFormData>(() => ({
    event_id: initialData?.event_id || '',
    title: initialData?.title || '',
    full_name: initialData?.full_name || '',
    is_music_minister: initialData?.is_music_minister || false,
    passport_number: initialData?.passport_number || '',
    passport_country: initialData?.passport_country || '',
    passport_expiry: initialData?.passport_expiry || '',
    email: initialData?.email || '',
    phone: initialData?.phone || '',
    flight_number: initialData?.flight_number || '',
    airline: initialData?.airline || '',
    // Stored as timestamps; a datetime-local input only accepts the
    // 'YYYY-MM-DDTHH:mm' wall-clock form, so a stored value is converted (an
    // ISO string with an offset rendered as an empty field).
    flight_departure_time: toLocalInputValue(initialData?.flight_departure_time),
    flight_arrival_time: toLocalInputValue(initialData?.flight_arrival_time),
    arrival_city: initialData?.arrival_city || '',
    arrival_country: initialData?.arrival_country || '',
    nationality: initialData?.nationality || '',
    short_bio: initialData?.short_bio || '',
    uses_stage_props: initialData?.uses_stage_props || false,
    needs_water_on_stage: initialData?.needs_water_on_stage || false,
    water_temperature: initialData?.water_temperature || 'Room Temperature',
    has_slides: initialData?.has_slides || false,
    needs_clicker: initialData?.needs_clicker || false,
    needs_face_towels: initialData?.needs_face_towels || false,
    mic_preference: initialData?.mic_preference || '',
    stage_props_details: initialData?.stage_props_details || '',
    presentation_style: initialData?.presentation_style || '',
    special_requirements: initialData?.special_requirements || '',
    food_preferences: initialData?.food_preferences || '',
    dietary_restrictions: initialData?.dietary_restrictions || '',
    accommodation_preferences: initialData?.accommodation_preferences || '',
    additional_notes: initialData?.additional_notes || '',
    speaking_schedule: speakingSlots(initialData?.speaking_schedule),
    entourage_count: initialData?.entourage_count || 0,
    personal_assistants: papaAssistants(initialData?.personal_assistants),
  }))
  const [formData, setFormData] = useState<PapaFormData>(saved)
  const dirty = JSON.stringify(formData) !== JSON.stringify(saved)
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  // The field to go to once its tab is on the page.
  const goTo = useRef<string | null>(null)
  useEffect(() => {
    if (!goTo.current) return
    const field = document.getElementById(goTo.current)
    if (!field) return
    goTo.current = null
    field.focus()
  }, [errors, activeTab])

  // A music minister does not speak: what only a speaker needs is left out of
  // the form. Anything already filled in stays in formData, so it is saved as
  // it was and comes back if the box is cleared.
  const isMusicMinister = formData.is_music_minister
  const micOptions = micOptionsFor(isMusicMinister, formData.mic_preference)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    // The browser only checks fields that are on the page, and the ones on
    // another tab are not: a Papa could be saved with no name.
    const missing = {
      event_id: formData.event_id ? undefined : 'Choose the programme he is coming for.',
      title: formData.title.trim() || isMusicMinister ? undefined : 'Enter his title, e.g. Pastor.',
      full_name: formData.full_name.trim() ? undefined : 'Enter his full name.',
    }
    setErrors(missing)
    const first = (['event_id', 'title', 'full_name'] as const).find(field => missing[field])
    if (first) {
      goTo.current = first
      setActiveTab('basic')
      return
    }
    setSubmitting(true)
    try {
      await onSubmit({
        ...formData,
        title: formData.title.trim(),
        full_name: formData.full_name.trim(),
        speaking_schedule: filledRows(formData.speaking_schedule),
        personal_assistants: filledRows(formData.personal_assistants),
      })
    } finally {
      setSubmitting(false)
    }
  }

  type TextKey = { [Key in keyof PapaFormData]: PapaFormData[Key] extends string ? Key : never }[keyof PapaFormData]
  const line = (key: TextKey, label: string, props: InputProps = {}, error?: string) => (
    <Field id={key} label={label} error={error} required={props.required}>
      {(control) => (
        <Input
          {...control}
          value={formData[key]}
          onChange={(e) => setFormData({ ...formData, [key]: e.target.value })}
          {...props}
        />
      )}
    </Field>
  )
  const paragraph = (key: TextKey, label: string, placeholder: string, rows = 3) => (
    <Field id={key} label={label}>
      {(control) => (
        <Textarea {...control} placeholder={placeholder} rows={rows} value={formData[key]} onChange={(e) => setFormData({ ...formData, [key]: e.target.value })} />
      )}
    </Field>
  )
  const tick = (key: 'is_music_minister' | 'uses_stage_props' | 'has_slides' | 'needs_clicker' | 'needs_water_on_stage' | 'needs_face_towels', label: string, hint?: string) => (
    <Tick id={key} label={label} hint={hint} checked={formData[key]} onChange={checked => setFormData({ ...formData, [key]: checked })} />
  )

  return (
    <form onSubmit={handleSubmit} className="mt-3">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <HoodTabs
          flush
          label="Parts of the form"
          items={[
            { value: 'basic', label: 'Basic info' },
            { value: 'presentation', label: isMusicMinister ? 'Stage' : 'Presentation' },
            { value: 'preferences', label: 'Preferences' },
            { value: 'speaking', label: isMusicMinister ? 'Ministration' : 'Speaking' },
            { value: 'entourage', label: 'Entourage' },
          ]}
        />

        <TabsContent value="basic" className="space-y-6">
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field id="event_id" label="Programme" required error={errors.event_id}>
                {(control) => (
                  <NativeSelect
                    {...control}
                    required
                    value={formData.event_id}
                    onChange={(e) => setFormData({ ...formData, event_id: e.target.value })}
                  >
                    <option value="">Choose a programme</option>
                    {events.map((event) => (
                      <option key={event.id} value={event.id}>
                        {event.name}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              {line('title', 'Title', { required: !isMusicMinister, placeholder: isMusicMinister ? 'Leave blank if he has none' : 'Bishop, Pastor, Dr.' }, errors.title)}
              {line('full_name', 'Full name', { required: true, placeholder: 'As it should be read out' }, errors.full_name)}
              {line('nationality', 'Nationality', { placeholder: 'Nigerian, American' })}
            </div>
            {tick('is_music_minister', 'Music minister', 'All the music ministers of a programme share one chat, named Music Ministers. He gets no chat of his own, and the options only a speaker needs are left out.')}
          </div>

          <Part title="Flight">
            <div className="grid gap-4 md:grid-cols-2">
              {line('flight_number', 'Flight number', { placeholder: 'BA123', onChange: (e) => setFormData({ ...formData, flight_number: e.target.value.toUpperCase() }) })}
              {line('airline', 'Airline', { placeholder: 'British Airways' })}
              {line('flight_departure_time', 'Departure time (your local time)', {
                type: 'datetime-local',
                onChange: (e) => {
                  const newDeparture = e.target.value
                  setFormData((prev) => {
                    // Auto-clear arrival time if it now falls before the new departure time
                    if (prev.flight_arrival_time && new Date(prev.flight_arrival_time) < new Date(newDeparture)) {
                      return { ...prev, flight_departure_time: newDeparture, flight_arrival_time: '' }
                    }
                    return { ...prev, flight_departure_time: newDeparture }
                  })
                },
              })}
              {line('flight_arrival_time', 'Arrival time (your local time)', { type: 'datetime-local', min: formData.flight_departure_time || undefined })}
              {line('arrival_city', 'Arrival city', { placeholder: 'Abuja' })}
              {line('arrival_country', 'Arrival country', { placeholder: 'Nigeria' })}
            </div>
          </Part>

          <Part title="Contact">
            <div className="grid gap-4 md:grid-cols-2">
              {line('phone', 'Phone', { type: 'tel', placeholder: '+234 800 000 0000' })}
              {line('email', 'Email', { type: 'email', placeholder: 'name@example.com' })}
            </div>
          </Part>

          {showPassport ? (
            <fieldset className="rounded-lg bg-muted px-3.5 pb-4 pt-3">
              {/* A legend cannot sit inside the box on every phone, so it is placed by hand. */}
              <legend className="float-left flex w-full items-center gap-2 text-title-sm font-extrabold">
                <Lock className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
                Passport
              </legend>
              <p className="clear-left pt-0.5 text-caption text-muted-foreground">Only Command and Alpha leads can see or change these.</p>
              <div className="mt-3 grid gap-4 md:grid-cols-3">
                {line('passport_number', 'Passport number', { autoComplete: 'off', maxLength: PASSPORT_NUMBER_MAX })}
                {line('passport_country', 'Issuing country', { autoComplete: 'off', maxLength: PASSPORT_COUNTRY_MAX, placeholder: 'Nigeria' })}
                {line('passport_expiry', 'Passport expiry', { type: 'date' })}
              </div>
            </fieldset>
          ) : passportNotice ? (
            <div className="rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">{passportNotice}</div>
          ) : null}

          {paragraph('short_bio', 'Short bio', 'Who he is, for whoever introduces him', 4)}
        </TabsContent>

        <TabsContent value="presentation" className="space-y-6">
          <div className="grid gap-2.5 md:grid-cols-2">
            {!isMusicMinister && tick('has_slides', 'Has slides')}
            {!isMusicMinister && tick('needs_clicker', 'Needs a clicker')}
            {tick('needs_water_on_stage', 'Needs water on stage')}
            {tick('needs_face_towels', 'Needs face towels')}
            {!isMusicMinister && tick('uses_stage_props', 'Uses stage props')}
          </div>

          {!isMusicMinister && formData.uses_stage_props && paragraph('stage_props_details', 'Stage props', 'Each prop, where it stands, and how to handle it')}

          <Field id="water_temperature" label="Water temperature" className="md:max-w-sm">
            {(control) => (
              <NativeSelect
                {...control}
                value={formData.water_temperature}
                onChange={(e) => setFormData({ ...formData, water_temperature: e.target.value })}
              >
                <option value="Room Temperature">Room temperature</option>
                <option value="Cold">Cold</option>
                <option value="Warm">Warm</option>
              </NativeSelect>
            )}
          </Field>

          <div className="space-y-1.5">
            <Label id="mic_preference_label">Mic preference</Label>
            <div role="radiogroup" aria-labelledby="mic_preference_label" className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 sm:grid-cols-3">
              {micOptions.map((option) => {
                const selected = formData.mic_preference === option
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setFormData({ ...formData, mic_preference: selected ? '' : option })}
                    className={cn('flex min-h-11 min-w-0 items-center gap-2.5 rounded-md border-[1.5px] bg-card px-3 py-2 text-left text-body', selected ? 'border-foreground font-bold' : 'border-input hover:bg-muted')}
                  >
                    <span className={cn('flex h-[1.125rem] w-[1.125rem] shrink-0 items-center justify-center rounded-full border-2', selected ? 'border-foreground' : 'border-input')}>
                      {selected && <span className="h-2 w-2 rounded-full bg-foreground" />}
                    </span>
                    <span className="min-w-0 break-words">{option}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {!isMusicMinister && paragraph('presentation_style', 'Presentation style', 'Seated, walks the stage, uses a lectern')}
          {paragraph('special_requirements', 'Special requirements', isMusicMinister ? 'Instruments, backing tracks, stage monitors, or anything else he needs' : 'Anything else he needs')}
        </TabsContent>

        <TabsContent value="preferences" className="space-y-4">
          {paragraph('food_preferences', 'Food', 'What he likes')}
          {paragraph('dietary_restrictions', 'Dietary restrictions', 'Allergies, and what he must not eat')}
          {paragraph('accommodation_preferences', 'Nest', 'Room, floor, or anything he needs there')}
          {paragraph('additional_notes', 'Notes', 'Anything else officers should know', 4)}
        </TabsContent>

        <TabsContent value="speaking" className="space-y-3">
          <h3 className="text-title-sm font-extrabold">{isMusicMinister ? 'When he ministers' : 'Speaking schedule'}</h3>
          {formData.speaking_schedule.length === 0 && (
            <p className="text-body text-muted-foreground">
              {isMusicMinister ? 'No times added yet.' : 'No speaking times added yet.'}
            </p>
          )}
          <SpeakingSlotEditor
            slots={formData.speaking_schedule}
            isMusicMinister={isMusicMinister}
            onChange={speaking_schedule => setFormData({ ...formData, speaking_schedule })}
          />
        </TabsContent>

        <TabsContent value="entourage" className="space-y-6">
          <Field id="entourage_count" label="People travelling with him" className="md:max-w-sm">
            {(control) => (
              <Input
                {...control}
                type="number"
                inputMode="numeric"
                min="0"
                value={formData.entourage_count}
                onChange={(e) => setFormData({ ...formData, entourage_count: Math.max(0, parseInt(e.target.value) || 0) })}
              />
            )}
          </Field>
          <div className="space-y-3">
            <h3 className="text-title-sm font-extrabold">{isMusicMinister ? 'Personal assistants and band' : 'Personal assistants'}</h3>
            {formData.personal_assistants.length === 0 && (
              <p className="text-body text-muted-foreground">
                {isMusicMinister ? 'Nobody added yet. Add assistants, instrumentalists or backing singers.' : 'No personal assistants added yet.'}
              </p>
            )}
            <AssistantEditor
              assistants={formData.personal_assistants}
              isMusicMinister={isMusicMinister}
              onChange={personal_assistants => setFormData({ ...formData, personal_assistants })}
            />
          </div>
        </TabsContent>
      </Tabs>

      <FormFooter>
        <DialogClose>Cancel</DialogClose>
        <Button type="submit" pending={busy}>
          {isEditing ? 'Update' : 'Create'} Papa
        </Button>
      </FormFooter>
    </form>
  )
}
