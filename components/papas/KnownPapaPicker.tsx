'use client'

import { useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Music, Search, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'
import { notifyError } from '@/lib/notify'
import { addKnownPapas, isAmong, knownPapas, matchesKnownPapa, type KnownPapa, type PapaRecord } from '@/lib/papa-reuse'
import { thumbImgProps } from '@/lib/photo-thumb'
import { onlyOrDefault } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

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

const nameOf = (papa: PapaRecord) => [papa.title, papa.full_name].filter(Boolean).join(' ')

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
  const appDefaultProgramme = useDefaultProgrammeId()
  const suggested = open.some(programme => programme.id === startProgrammeId) ? startProgrammeId! : onlyOrDefault(open, appDefaultProgramme)?.id ?? ''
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
        toast.success(`${created.length === 1 ? nameOf(created[0]) : `${created.length} Papas`} added to ${programme}. Next, add ${created.length === 1 ? 'the' : 'their'} flight and schedule.`)
      }
      if (skipped.length > 0) {
        toast.info(`Already on ${programme}: ${skipped.map(person => nameOf(person.latest)).join(', ')}.`)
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
      className="space-y-4"
      onSubmit={event => {
        event.preventDefault()
        if (programmeId && chosen.length > 0 && !add.isPending) add.mutate()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="known-papa-programme">Programme</Label>
          <select
            id="known-papa-programme"
            required
            value={programmeId}
            onChange={event => setProgrammeId(event.target.value)}
            className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:h-10 sm:text-sm"
          >
            <option value="">Select programme</option>
            {open.map(programme => <option key={programme.id} value={programme.id}>{programme.name}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="known-papa-search">Find a Papa</Label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="known-papa-search"
              type="search"
              autoComplete="off"
              placeholder="Name, phone or past programme"
              value={search}
              onChange={event => setSearch(event.target.value)}
              // Enter while typing a name must not add whoever is already ticked.
              onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
              className="h-11 pl-9 text-base sm:h-10 sm:text-sm"
            />
          </div>
        </div>
      </div>

      {found.length === 0 ? (
        <p role="status" className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No Papa on record matches &ldquo;{search.trim()}&rdquo;. Create a new Papa to add one.
        </p>
      ) : (
        <ul aria-label="Papas on record" className="max-h-[45vh] divide-y overflow-y-auto rounded-lg border">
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
        <p className="text-xs text-muted-foreground">Showing {SHOWN} of {found.length}. Type a name to narrow the list.</p>
      )}

      <p className="text-xs text-muted-foreground">
        Profile, photo and preferences come with him. Flight, schedule and notes start empty, and his past programmes stay as they were.
      </p>

      <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-between">
        <Button type="button" variant="outline" onClick={createNew} disabled={add.isPending} className="min-h-11 sm:min-h-10">
          <UserPlus aria-hidden="true" />
          Create new Papa
        </Button>
        <Button type="submit" disabled={!programmeId || chosen.length === 0} pending={add.isPending} className="min-h-11 sm:min-h-10">
          {chosen.length === 0 ? 'Add to programme' : !programmeId ? 'Select a programme first' : `Add ${chosen.length} ${chosen.length === 1 ? 'Papa' : 'Papas'}`}
        </Button>
      </div>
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
      <label className={`flex min-h-14 items-center gap-3 px-3 py-2 ${added ? 'opacity-60' : 'cursor-pointer hover:bg-muted/50 has-[:checked]:bg-primary/5'}`}>
        <input type="checkbox" className="h-5 w-5 shrink-0" checked={picked && !added} disabled={added || disabled} onChange={onToggle} />
        <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-xs font-semibold text-muted-foreground" aria-hidden="true">
          {photo
            // eslint-disable-next-line @next/next/no-img-element
            ? <img {...thumbImgProps(photo)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover object-top" />
            : latest.full_name.split(' ').map(part => part[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium">{nameOf(latest)}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[past || 'No programme', latest.phone].filter(Boolean).join(' · ')}
          </span>
        </span>
        {latest.is_music_minister && <Music className="h-4 w-4 shrink-0 text-muted-foreground" role="img" aria-label="Music minister" />}
        {added && <Badge variant="secondary" className="shrink-0">Already added</Badge>}
      </label>
    </li>
  )
}
