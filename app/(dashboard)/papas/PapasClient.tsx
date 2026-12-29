"use client"

import { useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs } from "@/components/ui/tabs"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { RoadMessage } from "@/components/route/EmptyRoad"
import { HoodTabs } from "@/components/route/HoodTabs"
import { PageHood } from "@/components/route/PageHood"
import { SearchField, Toolbar, WithSidePanel } from "@/components/route/PageParts"
import { Cell, GroupedList, ListGroup, ListRow } from "@/components/journeys/GroupedList"
import { Plus, SlidersHorizontal } from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import PapaFormTabs from "@/components/papas/PapaFormTabs"
import { arrivalParts, groupByArrival, isArrivalFilter, matchesArrival, type ArrivalFilter } from "@/components/papas/papa-arrivals"
import { assistantNames, entourageLine, papaInitials, papaLine, papaName, stageNeeds } from "@/components/papas/papa-facts"
import { entourageOf } from "@/components/papas/briefing-values"
import { PapaPanel } from "@/components/papas/PapaPanel"
import { mustSave } from "@/lib/save-check"
import { PROGRAMMES_KEY, useProgrammes } from "@/lib/use-programmes"
import KnownPapaPicker from "@/components/papas/KnownPapaPicker"
import { papaColumns, withMusicMinisterMark } from "@/lib/music-ministers"
import { withoutSpeakerDetails } from "@/lib/constants/papaBriefingFields"
import { fromLocalInputValue } from "@/lib/den-work"
import PapaPhotoStep from "@/components/papas/PapaPhotoStep"
import PapaDetailsView from "@/components/papas/PapaDetailsView"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { thumbImgProps } from "@/lib/photo-thumb"
import { cn } from "@/lib/utils"
import {
  canEditPapaPassport,
  canViewPapaPassport,
  fetchPapaPrivateDetails,
  papaPrivateKey,
  papaPrivateSiblingFilter,
  shouldWritePapaPrivate,
  splitPapaPrivate,
  upsertPapaPrivateDetails,
  type PapaPrivateDetails,
} from "@/lib/papa-privacy"

/** Papa, arrival, stage, and on a wide screen his entourage. */
const COLUMNS = "nav:grid-cols-[minmax(0,1.7fr)_minmax(0,1.1fr)_minmax(0,1fr)] min-[1320px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.8fr)]"
const WIDE_ONLY = "hidden min-[1320px]:block"

type Papa = {
  id: string
  event_id?: string
  program_id?: string
  full_name: string
  title: string
  email?: string
  phone: string
  flight_number?: string
  airline?: string
  flight_arrival_time?: string | null
  arrival_city?: string
  arrival_country?: string
  nationality?: string
  short_bio?: string
  uses_stage_props?: boolean
  needs_water_on_stage?: boolean
  water_temperature?: string
  has_slides?: boolean
  needs_face_towels?: boolean
  mic_preference?: string
  presentation_style?: string
  special_requirements?: string
  food_preferences?: string
  dietary_restrictions?: string
  accommodation_preferences?: string
  additional_notes?: string
  speaking_schedule?: any
  entourage_count?: number
  personal_assistants?: any
  profile_photo_url?: string | null
  is_music_minister?: boolean
  created_at: string
}

export default function PapasClient({ initialPapas, initialPapasError = false }: { initialPapas: Papa[]; initialPapasError?: boolean }) {
  const supabase = createClient()
  const confirm = useConfirm()
  const queryClient = useQueryClient()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingPapa, setEditingPapa] = useState<Papa | null>(null)
  // The form holds something the officer would lose by closing it.
  const [formDirty, setFormDirty] = useState(false)
  const closeForm = () => {
    setDialogOpen(false)
    setEditingPapa(null)
    setFormDirty(false)
  }
  // Adding starts from the Papas already on record; the empty form is for someone new.
  const [pickerOpen, setPickerOpen] = useState(false)
  const [newPapaStart, setNewPapaStart] = useState<{ full_name: string; event_id: string } | undefined>()
  const [search, setSearch] = useState('')
  // The programme and the arrivals quick filter live in the address bar so a
  // shared link or a refresh lands on the same view.
  const searchParams = useSearchParams()
  const [chosenProgramme, setChosenProgramme] = useState<string | null>(() => searchParams.get('programme'))
  const [arrival, setArrival] = useState<ArrivalFilter | null>(() => {
    const asked = searchParams.get('arriving')
    return isArrivalFilter(asked) ? asked : null
  })
  const writeAddress = (name: 'programme' | 'arriving', value: string | null) => {
    const url = new URL(window.location.href)
    if (value) url.searchParams.set(name, value)
    else url.searchParams.delete(name)
    window.history.replaceState(null, '', url)
  }
  const selectProgramme = (next: string) => {
    setChosenProgramme(next)
    // 'all' is written too: with nothing in the address the active Programme is shown.
    writeAddress('programme', next)
  }
  const selectArrival = (next: string) => {
    const value = isArrivalFilter(next) ? next : null
    setArrival(value)
    writeAddress('arriving', value)
  }
  // On a phone the filters stand behind a button, so the first arrival is near the top.
  const [filtersOpen, setFiltersOpen] = useState(false)
  // The Papa in the side panel (a sheet on a phone).
  const [chosenId, setChosenId] = useState<string | null>(null)
  // After a Papa is created (or from the details view) we walk through photo → details.
  const [viewer, setViewer] = useState<{ papaId: string; step: 'photo' | 'details'; fromCreate?: boolean } | null>(null)

  // The one rule: Command authority comes from the role / has_admin_access
  // (SQL is_admin()), unit power from membership rows. The Oscar label grants
  // nothing. Alpha's level only matters for passports.
  const alpha = useUnitAccess('alpha')
  // Creating, editing and deleting Papas: SQL is_admin() ("Admins have full
  // access to papas"), i.e. platform admins and Command.
  const canManage = alpha.isCommand
  // Passports: is_admin() OR an Alpha head / sub-lead (can_view_papa_passport).
  const canViewPassport = canViewPapaPassport(alpha)
  const canEditPassport = canEditPapaPassport(alpha)

  const {
    data: papas = [],
    isError: papasFailed,
    isPending: papasPending,
    isFetching: papasFetching,
    refetch: refetchPapas,
  } = useQuery({
    queryKey: ['papas'],
    queryFn: async () => {
      // Read every Papa (PostgREST caps a single response), never a silent first page.
      const rows: Papa[] = []
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await withMusicMinisterMark(hasMark => supabase.from('papas').select(papaColumns(hasMark)).order('full_name').order('id').range(offset, offset + 999))
        if (error) throw error
        rows.push(...((data || []) as unknown as Papa[]))
        if (!data || data.length < 1000) return rows
      }
    },
    // A failed server read seeds nothing, so the client fetches instead of
    // showing a fresh-looking empty list for a minute.
    initialData: initialPapasError ? undefined : initialPapas,
  })

  const { programmes: programs } = useProgrammes()

  const programMap = useMemo(() => {
    const map = new Map<string, string>()
    programs.forEach(p => map.set(p.id, p.name))
    return map
  }, [programs])

  // Everyone from past Programmes was mixed in. The one active Programme is
  // shown first, unless the officer or a link chose otherwise.
  const activeProgrammes = programs.filter(p => p.status === 'active')
  const currentProgramme = activeProgrammes.length === 1 && papas.some(p => p.program_id === activeProgrammes[0].id) ? activeProgrammes[0].id : 'all'
  const programmeFilter = chosenProgramme ?? currentProgramme

  const programmePapas = useMemo(
    () => programmeFilter === 'all' ? papas : papas.filter(p => p.program_id === programmeFilter),
    [papas, programmeFilter],
  )
  const filteredPapas = useMemo(() => {
    const q = search.trim().toLowerCase()
    return programmePapas.filter((p) => {
      if (arrival && !matchesArrival(p, arrival)) return false
      if (!q) return true
      return [p.full_name, p.title, p.nationality, p.phone, p.email, p.flight_number, p.airline, p.is_music_minister && 'music minister']
        .filter(Boolean).join(' ').toLowerCase().includes(q)
    })
  }, [programmePapas, search, arrival])
  const hasFilters = !!search || programmeFilter !== 'all' || arrival !== null
  const clearFilters = () => {
    setSearch('')
    selectProgramme('all')
    setArrival(null)
    writeAddress('arriving', null)
  }

  // Passport details are read on demand, one Papa at a time, and only for
  // people can_view_papa_passport admits. The viewer and the edit dialog
  // share this cache entry.
  const privatePapaId = dialogOpen && editingPapa
    ? editingPapa.id
    : viewer?.step === 'details' ? viewer.papaId : null
  const privateDetails = useQuery({
    queryKey: papaPrivateKey(privatePapaId),
    queryFn: () => fetchPapaPrivateDetails(supabase as any, privatePapaId!),
    enabled: canViewPassport && Boolean(privatePapaId),
    staleTime: 60_000,
    // A background refetch must not move the open edit form.
    refetchOnWindowFocus: !dialogOpen,
  })
  // The edit form starts from the first passport that loads for this
  // dialog, and keeps that as its baseline. A later refetch (or a failed
  // one, which in React Query v5 flips status to 'error' but keeps data)
  // never remounts the form or changes what "unchanged" means on save.
  const [editPrivateBaseline, setEditPrivateBaseline] = useState<{ id: string; data: PapaPrivateDetails | null } | null>(null)
  if (dialogOpen && editingPapa && privatePapaId === editingPapa.id && privateDetails.data !== undefined
    && editPrivateBaseline?.id !== editingPapa.id) {
    setEditPrivateBaseline({ id: editingPapa.id, data: privateDetails.data })
  } else if (!dialogOpen && editPrivateBaseline) {
    setEditPrivateBaseline(null)
  }
  const editPrivateLoaded = !editingPapa || editPrivateBaseline?.id === editingPapa.id
  const editPrivateData = editingPapa && editPrivateBaseline?.id === editingPapa.id ? editPrivateBaseline.data : null
  const setPrivateCache = (papaId: string, details: PapaPrivateDetails | null) => {
    const key = papaPrivateKey(papaId)
    queryClient.setQueryData(key, details)
    // The Alpha briefing batch holds its own copy of this row.
    void queryClient.invalidateQueries(papaPrivateSiblingFilter(key))
  }

  const saveMutation = useMutation({
    mutationFn: async (data: any) => {
      // Passport fields never go into papas; they are written separately
      // below, and only when allowed and actually changed.
      const { papa: formPapa, privateDetails: nextPrivate } = splitPapaPrivate(data)
      const { event_id, speaking_schedule, personal_assistants, is_music_minister, ...rest } = formPapa as any
      const papaData = {
        ...rest,
        program_id: event_id || null,
        // The form holds wall-clock values with no offset. Sent as they are,
        // the database read them as UTC and every time showed an hour late.
        flight_departure_time: fromLocalInputValue(rest.flight_departure_time || ''),
        flight_arrival_time: fromLocalInputValue(rest.flight_arrival_time || ''),
        speaking_schedule: speaking_schedule || [],
        personal_assistants: personal_assistants || [],
        // Briefings fall back to the older column when this figure is 0, so a
        // changed figure goes to both. An untouched one leaves it alone: it may
        // hold the only number there is.
        ...(editingPapa && (rest.entourage_count || 0) !== (editingPapa.entourage_count || 0) ? { entourage_size: rest.entourage_count || null } : {}),
      }
      const writePrivate = shouldWritePapaPrivate({
        allowed: canEditPassport,
        loaded: editPrivateLoaded,
        previous: editPrivateData,
        next: nextPrivate,
      })

      // Without the column every other field still saves, but a mark is never dropped in silence.
      const withMark = (hasMark: boolean) => {
        if (hasMark) return { ...papaData, is_music_minister: Boolean(is_music_minister) }
        if (is_music_minister) throw new UserFacingError('Music ministers cannot be marked yet: the database update for them has not been applied. Untick Music minister to save the rest.')
        return papaData
      }
      let isEdit = false
      let result: Papa[] | null = null
      if (editingPapa) {
        isEdit = true
        // A Papa removed meanwhile, or hidden by the access rules, answers with
        // no rows and no error: that must not read as saved.
        result = await mustSave<Papa>(withMusicMinisterMark(hasMark => supabase.from('papas').update(withMark(hasMark)).eq('id', editingPapa.id).select(papaColumns(hasMark))) as any)
      } else {
        const { data: inserted, error } = await withMusicMinisterMark(hasMark => supabase.from('papas').insert([withMark(hasMark)]).select(papaColumns(hasMark)))
        if (error) throw error
        result = inserted as unknown as Papa[]
      }

      // The Papa is saved by now. A passport failure is reported on its own
      // so a retry never creates the Papa twice.
      const savedId = result?.[0]?.id
      let savedPrivate: PapaPrivateDetails | null = null
      let privateError: unknown = null
      if (writePrivate && savedId) {
        try {
          savedPrivate = await upsertPapaPrivateDetails(supabase as any, savedId, nextPrivate)
        } catch (error) {
          privateError = error
        }
      }
      return { isEdit, result, savedPrivate, privateError }
    },
    onSuccess: (data) => {
      const saved = data.result?.[0] as Papa | undefined
      if (saved) {
        queryClient.setQueryData(['papas'], (old: Papa[] | undefined) => {
          const rest = (old || []).filter(p => p.id !== saved.id)
          return [...rest, saved].sort((a, b) => a.full_name.localeCompare(b.full_name))
        })
        if (data.savedPrivate) setPrivateCache(saved.id, data.savedPrivate)
      }
      queryClient.invalidateQueries({ queryKey: ['papas'] })
      toast.success(data.isEdit ? 'Papa updated' : 'Papa added')
      if (data.privateError) {
        notifyError(data.privateError, 'The Papa was saved, but the passport details were not. Open the Papa to try again.')
      }
      closeForm()
      if (saved) setViewer({ papaId: saved.id, step: data.isEdit ? 'details' : 'photo', fromCreate: !data.isEdit })
    },
    onError: (error: any) => {
      console.error('Error saving papa:', error)
      notifyError(error, 'We could not save this Papa')
    }
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      // RLS turns a refused delete into "0 rows" rather than an error, so ask
      // for the deleted row back and treat an empty result as a refusal.
      const { data, error } = await supabase.from('papas').delete().eq('id', id).select('id')
      if (error) throw error
      if (!data || data.length === 0) {
        throw new UserFacingError('You are not allowed to delete this Papa, or it has already been removed.')
      }
      return id
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['papas'] })
      const previousPapas = queryClient.getQueryData(['papas'])
      queryClient.setQueryData(['papas'], (old: Papa[] | undefined) =>
        old ? old.filter(p => p.id !== id) : []
      )
      return { previousPapas }
    },
    onSuccess: (id) => {
      // The passport row went with the Papa (ON DELETE CASCADE).
      queryClient.removeQueries({ queryKey: papaPrivateKey(id) })
      toast.success('Papa deleted')
    },
    onError: (err, _id, context) => {
      queryClient.setQueryData(['papas'], context?.previousPapas)
      notifyError(err, 'We could not delete this Papa')
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['papas'] })
    }
  })

  const handleSubmit = async (data: any) => {
    if (!canManage) {
      toast.error('You are not authorized to manage Papas')
      return
    }
    saveMutation.mutate(data)
  }

  const handleEdit = (papa: Papa) => {
    setEditingPapa(papa)
    setDialogOpen(true)
  }

  const handleDelete = async (papa: Papa) => {
    if (!canManage) {
      toast.error('You are not authorized to manage Papas')
      return
    }
    if (!await confirm({
      title: `Delete ${papa.full_name}?`,
      message: 'His details, photo and passport record are removed for everyone. This cannot be undone.',
      confirmText: 'Delete Papa',
      variant: 'destructive',
    })) return
    deleteMutation.mutate(papa.id)
  }

  const viewerPapa = viewer ? papas.find(p => p.id === viewer.papaId) ?? null : null

  const setPapaPhoto = (papaId: string, url: string | null) => {
    queryClient.setQueryData(['papas'], (old: Papa[] | undefined) =>
      (old || []).map(p => (p.id === papaId ? { ...p, profile_photo_url: url } : p))
    )
  }

  const openCreateDialog = (start?: { full_name: string; event_id: string }) => {
    setPickerOpen(false)
    setEditingPapa(null)
    setNewPapaStart(start)
    setDialogOpen(true)
  }

  const openAddDialog = () => {
    // With nobody on record there is nothing to choose from.
    if (papas.length === 0) return openCreateDialog()
    setPickerOpen(true)
    // A programme may have been created or completed since the page loaded.
    void queryClient.invalidateQueries({ queryKey: PROGRAMMES_KEY })
  }

  const handleKnownPapasAdded = (created: Papa[], programmeId: string) => {
    setPickerOpen(false)
    queryClient.setQueryData(['papas'], (old: Papa[] | undefined) =>
      [...(old || []).filter(papa => !created.some(added => added.id === papa.id)), ...created].sort((a, b) => a.full_name.localeCompare(b.full_name)))
    void queryClient.invalidateQueries({ queryKey: ['papas'] })
    // One Papa opens, ready for his flight; several are listed on their programme.
    if (created.length === 1) setViewer({ papaId: created[0].id, step: 'details' })
    else {
      clearFilters()
      selectProgramme(programmeId)
    }
  }

  const now = new Date()
  const programmeName = programmeFilter === 'all' ? null : programMap.get(programmeFilter)
  const arrivingToday = programmePapas.filter(p => matchesArrival(p, 'today', now)).length
  const withStageNeeds = programmePapas.map(withoutSpeakerDetails).filter(p => p.needs_water_on_stage || p.has_slides || p.uses_stage_props).length
  const chosenPapa = chosenId ? filteredPapas.find(p => p.id === chosenId) ?? null : null
  const nothingLoaded = papas.length === 0 && (papasPending || papasFailed)
  const filterCount = (filter: ArrivalFilter) => programmePapas.filter(p => matchesArrival(p, filter, now)).length

  return (
    <>
      <PageHood
        title="Papas"
        description={papas.length === 0 ? undefined : [
          programmeName,
          `${programmePapas.length} ${programmePapas.length === 1 ? 'guest' : 'guests'}`,
          arrivingToday > 0 && `${arrivingToday} arriving today`,
          withStageNeeds > 0 && `${withStageNeeds} with stage needs`,
        ].filter(Boolean).join(', ')}
        actions={canManage && (
          <Button onClick={openAddDialog}>
            <Plus aria-hidden="true" />
            Add Papa
          </Button>
        )}
        quick={(
          <>
            <Button variant="ghost" size="icon" aria-label="Filters" aria-expanded={filtersOpen || arrival !== null} aria-controls="papa-filters" onClick={() => setFiltersOpen(open => !open)}>
              <SlidersHorizontal aria-hidden="true" />
            </Button>
            {canManage && (
              <Button size="icon" aria-label="Add Papa" onClick={openAddDialog}>
                <Plus aria-hidden="true" />
              </Button>
            )}
          </>
        )}
      />

      <div className="space-y-4">
        <Toolbar className="nav:items-start">
          <SearchField
            label="Search Papas"
            placeholder="Name, nationality or flight"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div id="papa-filters" className={cn('flex min-w-0 flex-[1_1_100%] flex-wrap items-center gap-x-4 gap-y-2.5 nav:flex-1', !filtersOpen && arrival === null && 'max-nav:hidden')}>
            <Tabs value={arrival ?? 'all'} onValueChange={selectArrival} className="min-w-0 max-w-full">
              <HoodTabs
                flush
                label="Show Papas"
                items={[
                  { value: 'all', label: 'All', count: nothingLoaded ? null : programmePapas.length },
                  { value: '24h', label: 'Next 24 hours', count: nothingLoaded ? null : filterCount('24h') },
                  { value: 'today', label: 'Today', count: nothingLoaded ? null : arrivingToday },
                  { value: 'none', label: 'No flight details', count: nothingLoaded ? null : filterCount('none') },
                ]}
              />
            </Tabs>
            <div className="flex min-w-0 flex-[1_1_14rem] flex-wrap items-center gap-2 nav:justify-end">
              {hasFilters && (
                <Button variant="ghost" onClick={clearFilters}>
                  {!search && !arrival ? 'Show all programmes' : 'Clear'}
                </Button>
              )}
              <Select value={programmeFilter} onValueChange={selectProgramme}>
                <SelectTrigger className="h-11 min-w-0 flex-[1_1_10rem] nav:max-w-[14rem]" aria-label="Filter by programme">
                  <SelectValue placeholder="All programmes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All programmes</SelectItem>
                  {programs.map(p => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                  {/* A programme from the link that is not in the list (deleted, or not visible to you). */}
                  {programmeFilter !== 'all' && !programMap.has(programmeFilter) && (
                    <SelectItem value={programmeFilter}>Unknown programme</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
        </Toolbar>

        {papasFailed && papas.length > 0 && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
            <span className="min-w-0 flex-[1_1_14rem]"><b className="font-bold">The list could not be refreshed.</b> This is the last one we loaded.</span>
            <Button variant="outline" onClick={() => { void refetchPapas() }} pending={papasFetching}>Try again</Button>
          </div>
        )}

        <WithSidePanel panel={chosenPapa && (
          <PapaPanel
            papa={chosenPapa}
            programName={chosenPapa.program_id ? programMap.get(chosenPapa.program_id) : null}
            canManage={canManage}
            onClose={() => setChosenId(null)}
            onOpenProfile={() => setViewer({ papaId: chosenPapa.id, step: 'details' })}
            onEdit={() => handleEdit(chosenPapa)}
            onChangePhoto={() => setViewer({ papaId: chosenPapa.id, step: 'photo' })}
            onDelete={() => { void handleDelete(chosenPapa) }}
          />
        )}>
          {papasFailed && papas.length === 0 ? (
            <div className="rounded-xl bg-card">
              <ErrorState
                title="Papas did not load"
                onRetry={() => { void refetchPapas() }}
                retrying={papasFetching}
              />
            </div>
          ) : papasPending ? (
            <div className="rounded-xl bg-card p-3.5" aria-busy="true" role="status">
              <span className="sr-only">Loading Papas</span>
              {[0, 1, 2, 3, 4, 5].map(row => (
                <div key={row} className="flex min-h-[60px] items-center gap-3">
                  <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
                  <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-4 w-2/3 max-w-60" /><Skeleton className="h-3.5 w-1/2 max-w-40" /></div>
                </div>
              ))}
            </div>
          ) : filteredPapas.length === 0 ? (
            <div className="rounded-xl bg-card">
              <RoadMessage
                title={hasFilters ? 'No Papas found' : 'No Papas yet'}
                action={hasFilters
                  ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
                  : canManage && (
                    <Button variant="outline" onClick={openAddDialog}>
                      <Plus aria-hidden="true" />
                      Add First Papa
                    </Button>
                  )}
              >
                {search
                  ? `Nothing matched "${search}". Check the spelling, or clear the search.`
                  : hasFilters
                    ? 'Nobody matches these filters. Choose another programme or clear them.'
                    : 'His flight, stage needs and entourage are kept here once he is added.'}
              </RoadMessage>
            </div>
          ) : (
            <GroupedList
              grid={COLUMNS}
              headings={[{ label: 'Papa' }, { label: 'Arrival' }, { label: 'Stage' }, { label: 'Entourage', className: WIDE_ONLY }]}
            >
              {groupByArrival(filteredPapas, now).map(group => (
                <ListGroup key={group.key} title={group.title} count={group.papas.length}>
                  {group.papas.map(storedPapa => {
                    const papa = withoutSpeakerDetails(storedPapa)
                    const selected = papa.id === chosenPapa?.id
                    const flight = [papa.airline, papa.flight_number].filter(Boolean).join(' ')
                    const arrives = arrivalParts(papa, now)
                    const near = arrives?.day === 'Today' || arrives?.day === 'Tomorrow'
                    const verb = !arrives ? '' : arrives.due ? 'Due' : papa.flight_number ? 'Lands' : 'Arrives'
                    const when = arrives ? `${verb} ${near && !arrives.due ? '' : `${arrives.day}, `}${arrives.time}` : ''
                    const needs = stageNeeds(papa)
                    const people = entourageLine(papa, entourageOf(papa))
                    return (
                      <ListRow key={papa.id} grid={COLUMNS} selected={selected} onOpen={() => setChosenId(papa.id)}>
                        <span className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-caption font-bold">
                            {papa.profile_photo_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img {...thumbImgProps(papa.profile_photo_url)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover object-top" />
                            ) : papaInitials(papa)}
                          </span>
                          <Cell
                            selected={selected}
                            title={papaName(papa)}
                            detail={papaLine(papa, programmeFilter === 'all' && papa.program_id ? programMap.get(papa.program_id) : null)}
                          />
                        </span>
                        {/* A phone has room for the time and the flight. */}
                        <span className="max-w-[45%] shrink-0 text-right nav:hidden">
                          {arrives && <span className="block text-title tabular-nums">{arrives.time}</span>}
                          <Cell
                            selected={selected}
                            detail={arrives && !near ? arrives.day : papa.flight_number || (arrives ? arrives.day : undefined)}
                            missing={!arrives && !papa.flight_number ? 'No flight' : undefined}
                          />
                        </span>
                        <Cell
                          className="hidden nav:block"
                          selected={selected}
                          title={flight || when || undefined}
                          detail={flight ? when || undefined : when ? papa.arrival_city || undefined : undefined}
                          missing={!flight && !when ? 'No flight details' : !when ? 'No arrival time' : undefined}
                        />
                        <Cell
                          className="hidden nav:block"
                          selected={selected}
                          title={papa.mic_preference ? `Mic: ${papa.mic_preference}` : needs[0]}
                          detail={(papa.mic_preference ? needs : needs.slice(1)).join(', ') || (papa.mic_preference || needs.length ? undefined : 'Not given')}
                        />
                        <Cell className={WIDE_ONLY} selected={selected} title={people || undefined} detail={assistantNames(papa) || (people ? undefined : 'Nobody recorded')} />
                      </ListRow>
                    )
                  })}
                </ListGroup>
              ))}
            </GroupedList>
          )}
        </WithSidePanel>
      </div>

      {/* Add: the Papas already on record first */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add Papas</DialogTitle>
            <DialogDescription>Tick anyone who has been with us before, or create a new Papa.</DialogDescription>
          </DialogHeader>
          <KnownPapaPicker
            papas={papas}
            programmes={programs}
            startProgrammeId={programmeFilter}
            copyPassports={canEditPassport}
            onAdded={handleKnownPapasAdded}
            onCreateNew={openCreateDialog}
          />
        </DialogContent>
      </Dialog>

      {/* Edit / Create Dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) closeForm() }} dirty={formDirty}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{editingPapa ? `Edit ${editingPapa.full_name}` : 'Add a Papa'}</DialogTitle>
          </DialogHeader>
          {editingPapa && canViewPassport && !editPrivateLoaded && privateDetails.isLoading ? (
            <div className="mt-4 space-y-4" aria-busy="true" role="status" aria-label="Loading Papa details">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <PapaFormTabs
              // Remounts only on the first move from not-loaded to loaded
              // (the baseline is frozen after that), so typing is never lost.
              key={`${editingPapa?.id ?? 'new'}:${editPrivateLoaded ? 'private' : 'basic'}`}
              initialData={editingPapa ? {
                ...editingPapa,
                ...(editPrivateData ?? {}),
                event_id: editingPapa.event_id || editingPapa.program_id || '',
              } as any : newPapaStart}
              events={programs}
              onSubmit={handleSubmit}
              onDirtyChange={setFormDirty}
              isEditing={!!editingPapa}
              pending={saveMutation.isPending}
              showPassport={canEditPassport && editPrivateLoaded}
              passportNotice={canEditPassport && !editPrivateLoaded ? (
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span>Passport details couldn&apos;t load, so they are hidden and won&apos;t be changed by this save. Reloading them resets this form.</span>
                  <Button type="button" variant="outline" onClick={() => { void privateDetails.refetch() }} pending={privateDetails.isFetching}>
                    Reload passport
                  </Button>
                </span>
              ) : null}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Photo + details viewer */}
      <Dialog open={!!viewerPapa} onOpenChange={(open) => { if (!open) setViewer(null) }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {viewer?.step === 'photo' ? (viewer.fromCreate ? 'Papa photo' : 'Change photo') : 'Papa details'}
            </DialogTitle>
          </DialogHeader>
          {viewerPapa && viewer?.step === 'photo' && (
            <PapaPhotoStep
              papa={viewerPapa}
              onUploaded={(url) => setPapaPhoto(viewerPapa.id, url)}
              onDone={() => setViewer({ papaId: viewerPapa.id, step: 'details' })}
              doneLabel={viewer.fromCreate ? 'Skip for now' : 'Back to details'}
            />
          )}
          {viewerPapa && viewer?.step === 'details' && (
            <PapaDetailsView
              papa={viewerPapa}
              programName={viewerPapa.program_id ? programMap.get(viewerPapa.program_id) : null}
              canManage={canManage}
              canViewPassport={canViewPassport}
              canEditPassport={canEditPassport}
              passport={canViewPassport ? {
                details: privateDetails.data,
                isLoading: privateDetails.isLoading,
                isError: privateDetails.isError && privateDetails.data === undefined,
                onRetry: () => { void privateDetails.refetch() },
                retrying: privateDetails.isFetching,
              } : undefined}
              onPassportSaved={(details) => setPrivateCache(viewerPapa.id, details)}
              onChangePhoto={() => setViewer({ papaId: viewerPapa.id, step: 'photo' })}
              onEdit={() => {
                setViewer(null)
                handleEdit(viewerPapa)
              }}
            />
          )}
          {viewerPapa && viewer?.step === 'details' && alpha.loadFailed && !canViewPassport && (
            <p className="mt-4 rounded-lg bg-warning-wash px-3.5 py-2.5 text-caption" role="status">
              We couldn&apos;t check your unit access, so any passport details stay hidden. Reload the page to try again.
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
