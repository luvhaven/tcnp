'use client'

import { useState, type ReactNode } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Lock, Plus, X } from 'lucide-react'
import { micOptionsFor } from '@/lib/constants/papaBriefingFields'
import { PASSPORT_COUNTRY_MAX, PASSPORT_NUMBER_MAX } from '@/lib/papa-privacy'
import { toLocalInputValue } from '@/lib/den-work'

/** Compact tab labels on phones so all five fit in a 3-column grid. */
const PHONE_TAB = 'min-w-0 whitespace-normal px-1.5 text-xs sm:whitespace-nowrap sm:px-3 sm:text-sm'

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
  onCancel: () => void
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
  onCancel,
  isEditing = false,
  pending = false,
  showPassport = false,
  passportNotice,
}: PapaFormTabsProps) {
  const [activeTab, setActiveTab] = useState('basic')
  const [submitting, setSubmitting] = useState(false)
  const busy = pending || submitting
  const [formData, setFormData] = useState<PapaFormData>({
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
    speaking_schedule: initialData?.speaking_schedule || [],
    entourage_count: initialData?.entourage_count || 0,
    personal_assistants: initialData?.personal_assistants || []
  })

  // A music minister does not speak: what only a speaker needs is left out of
  // the form. Anything already filled in stays in formData, so it is saved as
  // it was and comes back if the box is cleared.
  const isMusicMinister = formData.is_music_minister
  const micOptions = micOptionsFor(isMusicMinister, formData.mic_preference)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setSubmitting(true)
    try {
      await onSubmit(formData)
    } finally {
      setSubmitting(false)
    }
  }

  const addSpeakingSchedule = () => {
    setFormData({
      ...formData,
      speaking_schedule: [
        ...formData.speaking_schedule,
        { day: '', time: '', topic: '' }
      ]
    })
  }

  const removeSpeakingSchedule = (index: number) => {
    setFormData({
      ...formData,
      speaking_schedule: formData.speaking_schedule.filter((_, i) => i !== index)
    })
  }

  const updateSpeakingSchedule = (index: number, field: string, value: string) => {
    const updated = [...formData.speaking_schedule]
    updated[index] = { ...updated[index], [field]: value }
    setFormData({ ...formData, speaking_schedule: updated })
  }

  const addPersonalAssistant = () => {
    setFormData({
      ...formData,
      personal_assistants: [
        ...formData.personal_assistants,
        { name: '', role: '', phone: '' }
      ]
    })
  }

  const removePersonalAssistant = (index: number) => {
    setFormData({
      ...formData,
      personal_assistants: formData.personal_assistants.filter((_, i) => i !== index)
    })
  }

  const updatePersonalAssistant = (index: number, field: string, value: string) => {
    const updated = [...formData.personal_assistants]
    updated[index] = { ...updated[index], [field]: value }
    setFormData({ ...formData, personal_assistants: updated })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        {/* Three columns on phones (two rows) so Speaking and Entourage stay visible at 360px. */}
        <TabsList className="grid h-auto w-full grid-cols-3 gap-1 sm:grid-cols-5">
          <TabsTrigger value="basic" className={PHONE_TAB}>Basic Info</TabsTrigger>
          <TabsTrigger value="presentation" className={PHONE_TAB}>{isMusicMinister ? 'Stage' : 'Presentation'}</TabsTrigger>
          <TabsTrigger value="preferences" className={PHONE_TAB}>Preferences</TabsTrigger>
          <TabsTrigger value="speaking" className={PHONE_TAB}>{isMusicMinister ? 'Ministration' : 'Speaking'}</TabsTrigger>
          <TabsTrigger value="entourage" className={PHONE_TAB}>Entourage</TabsTrigger>
        </TabsList>

        {/* Basic Info Tab */}
        <TabsContent value="basic" className="space-y-4">
          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="event_id">Event *</Label>
                  <select
                    id="event_id"
                    required
                    value={formData.event_id}
                    onChange={(e) => setFormData({ ...formData, event_id: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <option value="">Select event</option>
                    {events.map((event) => (
                      <option key={event.id} value={event.id}>
                        {event.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="title">{isMusicMinister ? 'Title' : 'Title *'}</Label>
                  <Input
                    id="title"
                    required={!isMusicMinister}
                    placeholder={isMusicMinister ? 'Leave blank if he has none' : 'e.g., Bishop, Pastor, Dr.'}
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="full_name">Full Name *</Label>
                <Input
                  id="full_name"
                  required
                  placeholder="Full name of the guest"
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                />
              </div>

              <label
                htmlFor="is_music_minister"
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5"
              >
                <input
                  type="checkbox"
                  id="is_music_minister"
                  checked={formData.is_music_minister}
                  onChange={(e) => setFormData({ ...formData, is_music_minister: e.target.checked })}
                  aria-describedby="is_music_minister_hint"
                  className="mt-0.5 h-5 w-5 shrink-0"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">Music minister</span>
                  <span id="is_music_minister_hint" className="block text-sm text-muted-foreground">
                    All the music ministers of a program share one chat, named Music Ministers. He gets no chat of his own, and the options only a speaker needs are left out.
                  </span>
                </span>
              </label>

              <div className="space-y-2">
                <Label htmlFor="nationality">Nationality</Label>
                <Input
                  id="nationality"
                  placeholder="e.g., Nigerian, American"
                  value={formData.nationality}
                  onChange={(e) => setFormData({ ...formData, nationality: e.target.value })}
                />
              </div>

              {showPassport ? (
                <fieldset className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.03] p-3">
                  <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Passport (restricted)
                  </legend>
                  <p className="text-xs text-muted-foreground">Only Command and Alpha leads can see or change these.</p>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor="passport_number">Passport Number</Label>
                      <Input
                        id="passport_number"
                        placeholder="Passport number"
                        autoComplete="off"
                        maxLength={PASSPORT_NUMBER_MAX}
                        value={formData.passport_number}
                        onChange={(e) => setFormData({ ...formData, passport_number: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="passport_country">Issuing Country</Label>
                      <Input
                        id="passport_country"
                        placeholder="e.g., Nigeria"
                        autoComplete="off"
                        maxLength={PASSPORT_COUNTRY_MAX}
                        value={formData.passport_country}
                        onChange={(e) => setFormData({ ...formData, passport_country: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="passport_expiry">Passport Expiry</Label>
                      <Input
                        id="passport_expiry"
                        type="date"
                        value={formData.passport_expiry}
                        onChange={(e) => setFormData({ ...formData, passport_expiry: e.target.value })}
                      />
                    </div>
                  </div>
                </fieldset>
              ) : passportNotice ? (
                <div className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">{passportNotice}</div>
              ) : null}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="email@example.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="phone">Phone</Label>
                  <Input
                    id="phone"
                    type="tel"
                    placeholder="+234 xxx xxx xxxx"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="flight_number">Flight Number</Label>
                  <Input
                    id="flight_number"
                    placeholder="e.g., BA123"
                    value={formData.flight_number}
                    onChange={(e) => setFormData({ ...formData, flight_number: e.target.value.toUpperCase() })}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="airline">Airline</Label>
                  <Input
                    id="airline"
                    placeholder="e.g., British Airways"
                    value={formData.airline}
                    onChange={(e) => setFormData({ ...formData, airline: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="flight_departure_time">Departure Time (your local time)</Label>
                  <Input
                    id="flight_departure_time"
                    type="datetime-local"
                    value={formData.flight_departure_time}
                    onChange={(e) => {
                      const newDeparture = e.target.value
                      setFormData((prev) => {
                        // Auto-clear arrival time if it now falls before the new departure time
                        if (prev.flight_arrival_time && new Date(prev.flight_arrival_time) < new Date(newDeparture)) {
                          return { ...prev, flight_departure_time: newDeparture, flight_arrival_time: '' }
                        }
                        return { ...prev, flight_departure_time: newDeparture }
                      })
                    }}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="flight_arrival_time">Arrival Time (your local time)</Label>
                  <Input
                    id="flight_arrival_time"
                    type="datetime-local"
                    min={formData.flight_departure_time || undefined}
                    value={formData.flight_arrival_time}
                    onChange={(e) => setFormData({ ...formData, flight_arrival_time: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="arrival_city">Arrival City</Label>
                  <Input
                    id="arrival_city"
                    placeholder="e.g., Abuja"
                    value={formData.arrival_city}
                    onChange={(e) => setFormData({ ...formData, arrival_city: e.target.value })}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="arrival_country">Arrival Country</Label>
                  <Input
                    id="arrival_country"
                    placeholder="e.g., Nigeria"
                    value={formData.arrival_country}
                    onChange={(e) => setFormData({ ...formData, arrival_country: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="short_bio">Short Bio</Label>
                <Textarea
                  id="short_bio"
                  placeholder="Brief biography of the guest..."
                  rows={4}
                  value={formData.short_bio}
                  onChange={(e) => setFormData({ ...formData, short_bio: e.target.value })}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Presentation Tab */}
        <TabsContent value="presentation" className="space-y-4">
          <Card>
            <CardContent className="pt-6 space-y-4">
              {!isMusicMinister && <>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="uses_stage_props"
                    checked={formData.uses_stage_props}
                    onChange={(e) => setFormData({ ...formData, uses_stage_props: e.target.checked })}
                    className="h-4 w-4"
                  />
                  <Label htmlFor="uses_stage_props">Uses Stage Props</Label>
                </div>

                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="has_slides"
                    checked={formData.has_slides}
                    onChange={(e) => setFormData({ ...formData, has_slides: e.target.checked })}
                    className="h-4 w-4"
                  />
                  <Label htmlFor="has_slides">Has Slides</Label>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="needs_clicker"
                    checked={formData.needs_clicker}
                    onChange={(e) => setFormData({ ...formData, needs_clicker: e.target.checked })}
                    className="h-4 w-4"
                  />
                  <Label htmlFor="needs_clicker">Needs a Presentation Clicker</Label>
                </div>
              </div>

              {formData.uses_stage_props && (
                <div className="space-y-2">
                  <Label htmlFor="stage_props_details">Stage Props Details</Label>
                  <Textarea
                    id="stage_props_details"
                    placeholder="List every prop, placement, handling, or setup requirement..."
                    rows={3}
                    value={formData.stage_props_details}
                    onChange={(e) => setFormData({ ...formData, stage_props_details: e.target.value })}
                  />
                </div>
              )}
              </>}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="needs_water_on_stage"
                    checked={formData.needs_water_on_stage}
                    onChange={(e) => setFormData({ ...formData, needs_water_on_stage: e.target.checked })}
                    className="h-4 w-4"
                  />
                  <Label htmlFor="needs_water_on_stage">Needs Water On Stage</Label>
                </div>

                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="needs_face_towels"
                    checked={formData.needs_face_towels}
                    onChange={(e) => setFormData({ ...formData, needs_face_towels: e.target.checked })}
                    className="h-4 w-4"
                  />
                  <Label htmlFor="needs_face_towels">Needs Face Towels</Label>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="water_temperature">Water Temperature</Label>
                <select
                  id="water_temperature"
                  value={formData.water_temperature}
                  onChange={(e) => setFormData({ ...formData, water_temperature: e.target.value })}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <option value="Room Temperature">Room Temperature</option>
                  <option value="Cold">Cold</option>
                  <option value="Warm">Warm</option>
                </select>
              </div>

              <div className="space-y-2">
                <Label id="mic_preference_label">Mic Preference</Label>
                <div role="radiogroup" aria-labelledby="mic_preference_label" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {micOptions.map((option) => {
                    const selected = formData.mic_preference === option
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setFormData({ ...formData, mic_preference: selected ? '' : option })}
                        className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors ${selected ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-input bg-background hover:bg-muted'}`}
                      >
                        <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? 'border-primary' : 'border-muted-foreground/50'}`}>
                          {selected && <span className="h-2 w-2 rounded-full bg-primary" />}
                        </span>
                        {option}
                      </button>
                    )
                  })}
                </div>
              </div>

              {!isMusicMinister && (
                <div className="space-y-2">
                  <Label htmlFor="presentation_style">Presentation Style</Label>
                  <Textarea
                    id="presentation_style"
                    placeholder="Describe presentation style..."
                    rows={3}
                    value={formData.presentation_style}
                    onChange={(e) => setFormData({ ...formData, presentation_style: e.target.value })}
                  />
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="special_requirements">Special Requirements</Label>
                <Textarea
                  id="special_requirements"
                  placeholder={isMusicMinister ? 'Instruments, backing tracks, stage monitors, or anything else he needs...' : 'Any special requirements...'}
                  rows={3}
                  value={formData.special_requirements}
                  onChange={(e) => setFormData({ ...formData, special_requirements: e.target.value })}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Preferences Tab */}
        <TabsContent value="preferences" className="space-y-4">
          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="food_preferences">Food Preferences</Label>
                <Textarea
                  id="food_preferences"
                  placeholder="Preferred foods..."
                  rows={3}
                  value={formData.food_preferences}
                  onChange={(e) => setFormData({ ...formData, food_preferences: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="dietary_restrictions">Dietary Restrictions</Label>
                <Textarea
                  id="dietary_restrictions"
                  placeholder="Allergies, restrictions..."
                  rows={3}
                  value={formData.dietary_restrictions}
                  onChange={(e) => setFormData({ ...formData, dietary_restrictions: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="accommodation_preferences">Accommodation Preferences</Label>
                <Textarea
                  id="accommodation_preferences"
                  placeholder="Room preferences, special needs..."
                  rows={3}
                  value={formData.accommodation_preferences}
                  onChange={(e) => setFormData({ ...formData, accommodation_preferences: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="additional_notes">Additional Notes</Label>
                <Textarea
                  id="additional_notes"
                  placeholder="Any other notes..."
                  rows={4}
                  value={formData.additional_notes}
                  onChange={(e) => setFormData({ ...formData, additional_notes: e.target.value })}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Speaking Tab */}
        <TabsContent value="speaking" className="space-y-4">
          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="flex items-center justify-between">
                <Label>{isMusicMinister ? 'When He Ministers (Day & Time)' : 'Speaking Schedule (Day & Time)'}</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addSpeakingSchedule}
                >
                  <Plus className="mr-2 h-4 w-4" />
                  {isMusicMinister ? 'Add Time' : 'Add Schedule'}
                </Button>
              </div>

              {formData.speaking_schedule.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">
                  {isMusicMinister
                    ? 'No times added yet. Click "Add Time" to add the days and times he ministers.'
                    : 'No speaking schedule added yet. Click "Add Schedule" to add speaking days and times.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {formData.speaking_schedule.map((schedule, index) => (
                    <div key={index} className="flex items-start space-x-2 p-3 border rounded-lg">
                      <div className={`flex-1 grid gap-3 ${isMusicMinister ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
                        <Input
                          placeholder="Day (e.g., Monday)"
                          value={schedule.day}
                          onChange={(e) => updateSpeakingSchedule(index, 'day', e.target.value)}
                        />
                        <Input
                          placeholder="Time (e.g., 10:00 AM)"
                          value={schedule.time}
                          onChange={(e) => updateSpeakingSchedule(index, 'time', e.target.value)}
                        />
                        {!isMusicMinister && (
                          <Input
                            placeholder="Topic"
                            value={schedule.topic}
                            onChange={(e) => updateSpeakingSchedule(index, 'topic', e.target.value)}
                          />
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeSpeakingSchedule(index)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Entourage Tab */}
        <TabsContent value="entourage" className="space-y-4">
          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="entourage_count">Entourage Count</Label>
                <Input
                  id="entourage_count"
                  type="number"
                  min="0"
                  value={formData.entourage_count}
                  onChange={(e) => setFormData({ ...formData, entourage_count: parseInt(e.target.value) || 0 })}
                />
              </div>

              <div className="flex items-center justify-between">
                <Label>{isMusicMinister ? 'Personal Assistants and Band' : 'Personal Assistants'}</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addPersonalAssistant}
                >
                  <Plus className="mr-2 h-4 w-4" />
                  {isMusicMinister ? 'Add Person' : 'Add PA'}
                </Button>
              </div>

              {formData.personal_assistants.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">
                  {isMusicMinister
                    ? 'Nobody added yet. Click "Add Person" to add assistants, instrumentalists or backing singers.'
                    : 'No personal assistants added yet. Click "Add PA" to add personal assistants.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {formData.personal_assistants.map((pa, index) => (
                    <div key={index} className="flex items-start space-x-2 p-3 border rounded-lg">
                      <div className="flex-1 grid gap-3 md:grid-cols-3">
                        <Input
                          placeholder="Name"
                          value={pa.name}
                          onChange={(e) => updatePersonalAssistant(index, 'name', e.target.value)}
                        />
                        <Input
                          placeholder={isMusicMinister ? 'Role (e.g., PA, Keyboardist)' : 'Role'}
                          value={pa.role}
                          onChange={(e) => updatePersonalAssistant(index, 'role', e.target.value)}
                        />
                        <Input
                          placeholder="Phone"
                          value={pa.phone}
                          onChange={(e) => updatePersonalAssistant(index, 'phone', e.target.value)}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removePersonalAssistant(index)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Form Actions */}
      <div className="flex justify-end space-x-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" pending={busy}>
          {isEditing ? 'Update' : 'Create'} Papa
        </Button>
      </div>
    </form>
  )
}
