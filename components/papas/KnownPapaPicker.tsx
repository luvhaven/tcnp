'use client'

import { useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Check, Search, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { FormFooter, NativeSelect } from '@/components/journeys/FormParts'
import { papaInitials, papaName } from '@/components/papas/papa-facts'
import { createClient } from '@/lib/supabase/client'
import { notifyError } from '@/lib/notify'
import { addKnownPapas, isAmong, knownPapas, matchesKnownPapa, type KnownPapa, type PapaRecord } from '@/lib/papa-reuse'
import { thumbImgProps } from '@/lib/photo-thumb'
import { cn } from '@/lib/utils'

/** Rows drawn at once. Typing narrows the list, so a long registry stays quick on a phone. */
const SHOWN = 40

type Programme = { id: string; name: string; status?: string | null }

type KnownPapaPickerProps<T extends PapaRecord> = {
  papas: readonly T[]
  programmes: readonly Programme[]
  /** The programme the page is filtered to, if any. */
  startProgrammeId?: string
  /** The passport is copied too, for people who may edit it. */
  copyPassports: boolean
  onAdded: (created: T[], programmeId: string) => void
  /** He has never been here before: open the empty form, with what was typed so far. */
  onCreateNew: (start: { full_name: string; event_id: string }) => void
}

/**
 * The first step of adding a Papa: choose the programme, then tick anyone who
 * has been here before. Their details come with them. A new form is only for
 * someone who is not on record.
 */
export default function KnownPapaPicker<T extends PapaRecord>({ papas, programmes, startProgrammeId, copyPassports, onAdded, onCreateNew }: KnownPapaPickerProps<T>) {
  const supabase = createClient()
  // A finished programme takes no new Papas.
  const open = useMemo(() => programmes.filter(programme => !['completed', 'archived'].includes(programme.status ?? '')), [programmes])
  const [chosenProgrammeId, setProgrammeId] = useState<string | null>(null)
  // Until one is chosen: the programme being looked at, or the only one there is.
  const suggested = open.some(programme => programme.id === startProgrammeId) ? startProgrammeId! : open.length === 1 ? open[0].id : ''
  const programmeId = chosenProgrammeId ?? suggested
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())

  const programmeNames = useMemo(() => new Map(programmes.map(programme => [programme.id, programme.name])), [programmes])
  const people = useMemo(() => knownPapas(papas), [papas])
  const onProgramme = useMemo(() => papas.filter(papa => papa.program_id === programmeId), [papas, programmeId])
  const alreadyThere = useMemo(
    () => new Set(programmeId ? people.filter(person => isAmong(person, onProgramme)).map(person => person.key) : []),
    [people, onProgramme, programmeId],
  )
  const found = useMemo(() => people.filter(person => matchesKnownPapa(person, search, id => programmeNames.get(id))), [people, search, programmeNames])
  // Counted over everyone, so a person ticked before the search changed still goes.
  const chosen = people.filter(person => picked.has(person.key) && !alreadyThere.has(person.key))

  const add = useMutation({
    mutationFn: () => addKnownPapas<T>(supabase as any, chosen, programmeId, { copyPassports }),
    onSuccess: ({ created, skipped, passportError }) => {
      const programme = programmeNames.get(programmeId) ?? 'the programme'
      if (created.length > 0) {
        toast.success(`${created.length === 1 ? papaName(created[0]) : `${created.length} Papas`} added to ${programme}. Next, add ${created.length === 1 ? 'the' : 'their'} flight and schedule.`)
      }
      if (skipped.length > 0) {
        toast.info(`Already on ${programme}: ${skipped.map(person => papaName(person.latest)).join(', ')}.`)
      }
      if (passportError) {
        notifyError(passportError, 'The Papas were added, but their passport details were not copied. Enter them from each Papa.')
      }
      onAdded(created, programmeId)
    },
    onError: error => notifyError(error, 'The Papas could not be added. Nothing was saved, so you can try again.'),
  })

  const toggle = (key: string) => setPicked(current => {
    const next = new Set(current)
    if (!next.delete(key)) next.add(key)
    return next
  })

  // A phone number or email that was searched for is not a name.
  const createNew = () => onCreateNew({ full_name: /[\d@]/.test(search) ? '' : search.trim(), event_id: programmeId })

  return (
    <form
      className="mt-4 space-y-4"
      onSubmit={event => {
        event.preventDefault()
        if (programmeId && chosen.length > 0 && !add.isPending) add.mutate()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="known-papa-programme" label="Programme" required>
          {control => (
            <NativeSelect {...control} required value={programmeId} onChange={event => setProgrammeId(event.target.value)}>
              <option value="">Choose a programme</option>
              {open.map(programme => <option key={programme.id} value={programme.id}>{programme.name}</option>)}
            </NativeSelect>
          )}
        </Field>
        <Field id="known-papa-search" label="Find a Papa">
          {control => (
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" aria-hidden="true" />
              <Input
                {...control}
                type="search"
                autoComplete="off"
                placeholder="Name, phone or programme"
                value={search}
                onChange={event => setSearch(event.target.value)}
                // Enter while typing a name must not add whoever is already ticked.
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
                className="pl-11"
              />
            </span>
          )}
        </Field>
      </div>

      {found.length === 0 ? (
        <p role="status" className="rounded-lg bg-muted px-4 py-6 text-center text-body text-muted-foreground">
          No Papa on record matches &ldquo;{search.trim()}&rdquo;. Create a new Papa to add one.
        </p>
      ) : (
        <ul aria-label="Papas on record" role="list" className="max-h-[45vh] divide-y divide-border overflow-y-auto overscroll-contain rounded-lg border border-border">
          {found.slice(0, SHOWN).map(person => (
            <KnownPapaRow
              key={person.key}
              person={person}
              programmeNames={programmeNames}
              added={alreadyThere.has(person.key)}
              picked={picked.has(person.key)}
              disabled={add.isPending}
              onToggle={() => toggle(person.key)}
            />
          ))}
        </ul>
      )}
      {found.length > SHOWN && (
        <p className="text-caption text-muted-foreground">Showing {SHOWN} of {found.length}. Type a name to narrow the list.</p>
      )}

      <p className="text-caption text-muted-foreground">
        Profile, photo and preferences come with him. Flight, schedule and notes start empty, and his past programmes stay as they were.
      </p>

      {/* On a phone always two rows: the words on the second button change as names are ticked. */}
      <FormFooter>
        <Button type="button" variant="outline" onClick={createNew} disabled={add.isPending} className="max-sm:min-w-full sm:mr-auto">
          <UserPlus aria-hidden="true" />
          Create new Papa
        </Button>
        <Button type="submit" disabled={!programmeId || chosen.length === 0} pending={add.isPending}>
          {chosen.length === 0 ? 'Add to programme' : !programmeId ? 'Choose a programme' : `Add ${chosen.length} ${chosen.length === 1 ? 'Papa' : 'Papas'}`}
        </Button>
      </FormFooter>
    </form>
  )
}

function KnownPapaRow({ person, programmeNames, added, picked, disabled, onToggle }: {
  person: KnownPapa
  programmeNames: ReadonlyMap<string, string>
  added: boolean
  picked: boolean
  disabled: boolean
  onToggle: () => void
}) {
  const { latest, records } = person
  const photo = records.find(record => record.profile_photo_url)?.profile_photo_url
  const past = [...new Set(records.map(record => record.program_id && programmeNames.get(record.program_id)).filter(Boolean))].join(', ')
  return (
    <li>
      <label className={cn('group flex min-h-[60px] items-center gap-3 px-3 py-2', added ? 'text-muted-foreground' : 'cursor-pointer hover:bg-muted has-[:checked]:bg-muted')}>
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-foreground" checked={picked && !added} disabled={added || disabled} onChange={onToggle} />
        <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-caption font-bold group-hover:bg-card group-has-[:checked]:bg-card" aria-hidden="true">
          {photo
            // eslint-disable-next-line @next/next/no-img-element
            ? <img {...thumbImgProps(photo)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover object-top" />
            : papaInitials(latest)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-body font-bold">{papaName(latest)}</span>
          <span className="block break-words text-caption text-muted-foreground">
            {added
              ? <span className="inline-flex items-center gap-1.5 font-semibold"><Check className="h-4 w-4" aria-hidden="true" />Already added</span>
              : [latest.is_music_minister && 'Music minister', past || 'No programme', latest.phone].filter(Boolean).join(', ')}
          </span>
        </span>
      </label>
    </li>
  )
}
