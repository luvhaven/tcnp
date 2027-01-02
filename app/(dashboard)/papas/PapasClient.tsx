"use client"

import { useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ErrorState } from "@/components/ui/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Users,
  Plus,
  Edit,
  Trash2,
  Search,
  Plane,
  Phone,
  Mail,
  Sparkles,
  Globe,
  Mic,
  Droplets,
  Sliders,
  Eye,
  PlaneLanding,
  Music,
} from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import PapaFormTabs from "@/components/papas/PapaFormTabs"
import { arrivalLine, byArrival, isArrivalFilter, matchesArrival, type ArrivalFilter } from "@/components/papas/papa-arrivals"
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
import { motion, AnimatePresence } from "framer-motion"
import { onlyOrDefault } from '@/lib/default-programme'
import { useDefaultProgrammeId } from '@/lib/use-default-programme'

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
  const selectArrival = (next: ArrivalFilter) => {
    const value = arrival === next ? null : next
    setArrival(value)
    writeAddress('arriving', value)
  }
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
  const appDefaultProgramme = useDefaultProgrammeId()
  const runningProgramme = onlyOrDefault(activeProgrammes, appDefaultProgramme)
  const currentProgramme = runningProgramme && papas.some(p => p.program_id === runningProgramme.id) ? runningProgramme.id : 'all'
  const programmeFilter = chosenProgramme ?? currentProgramme

  const programmePapas = useMemo(
    () => programmeFilter === 'all' ? papas : papas.filter(p => p.program_id === programmeFilter),
    [papas, programmeFilter],
  )
  const filteredPapas = useMemo(() => {
    const q = search.trim().toLowerCase()
    const matching = programmePapas.filter((p) => {
      if (arrival && !matchesArrival(p, arrival)) return false
      if (!q) return true
      return [p.full_name, p.title, p.nationality, p.phone, p.email, p.flight_number, p.airline, p.is_music_minister && 'music minister']
        .filter(Boolean).join(' ').toLowerCase().includes(q)
    })
    // Looking for arrivals: the next to land comes first.
    return arrival ? matching.sort(byArrival) : matching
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

  return (
    <div className="space-y-6 page-enter">
      {/* Header */}
      <PageHeader
        icon={Users}
        title="Papas & Guest Ministers"
        description="VIP registry, personal protocols, stage requirements, and flight coordination."
        actions={canManage && (
          <Button onClick={openAddDialog}>
            <Plus aria-hidden="true" />
            Add Papa
          </Button>
        )}
      />

      {/* Stats Cards */}
      <StatGrid>
        <StatCard label="Papas" value={programmePapas.length} icon={Users} />
        <StatCard label="Arriving today" value={programmePapas.filter(p => matchesArrival(p, 'today')).length} icon={PlaneLanding} tone="info" onClick={() => selectArrival('today')} selected={arrival === 'today'} />
        <StatCard label="No flight details" value={programmePapas.filter(p => matchesArrival(p, 'none')).length} icon={Plane} tone="warning" onClick={() => selectArrival('none')} selected={arrival === 'none'} />
        <StatCard label="Stage Directives" value={programmePapas.map(withoutSpeakerDetails).filter(p => p.needs_water_on_stage || p.has_slides || p.uses_stage_props).length} icon={Sparkles} />
      </StatGrid>

      {/* Registry Card */}
      <Card className="overflow-hidden border-border/60">
        <CardHeader className="pb-3 border-b bg-muted/20">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <CardTitle className="text-base font-semibold flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" />
                <span>Guest Minister Directory</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Detailed dossiers, logistics preferences, and flight coordination
              </CardDescription>
            </div>
            <Badge variant="outline" className="self-start sm:self-auto text-xs font-medium bg-background">
              {filteredPapas.length} of {papas.length} Papas
            </Badge>
          </div>

          {/* Search and filters */}
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                placeholder="Search by name, title, nationality, flight number…"
                aria-label="Search Papas"
                className="pl-9 bg-background text-base sm:h-9 sm:text-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Select value={programmeFilter} onValueChange={selectProgramme}>
              <SelectTrigger className="w-full bg-background sm:h-9 sm:w-56 sm:text-xs" aria-label="Filter by Programme">
                <SelectValue placeholder="All Programmes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Programmes</SelectItem>
                {programs.map(p => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
                {/* A programme from the link that is not in the list (deleted, or not visible to you). */}
                {programmeFilter !== 'all' && !programMap.has(programmeFilter) && (
                  <SelectItem value={programmeFilter}>Unknown Programme</SelectItem>
                )}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant={arrival === '24h' ? 'default' : 'outline'}
              size="sm"
              aria-pressed={arrival === '24h'}
              onClick={() => selectArrival('24h')}
              className="h-11 gap-1.5 text-xs sm:h-9"
            >
              <PlaneLanding className="h-3.5 w-3.5" aria-hidden="true" />
              Arriving in the next 24 hours
            </Button>
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="h-11 text-xs sm:h-9">
                {!search && !arrival ? 'Show all Programmes' : 'Clear'}
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-6">
          {papasFailed && papas.length > 0 && (
            <ErrorState
              className="mb-4 rounded-xl border border-destructive/30 py-4"
              title="Couldn't refresh the Papa list"
              description="Showing the last list we loaded."
              onRetry={() => { void refetchPapas() }}
              retrying={papasFetching}
            />
          )}
          {papasFailed && papas.length === 0 ? (
            <ErrorState
              title="Couldn't load Papas"
              onRetry={() => { void refetchPapas() }}
              retrying={papasFetching}
            />
          ) : filteredPapas.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="h-12 w-12 rounded-2xl bg-muted/60 flex items-center justify-center text-muted-foreground/60 mb-3">
                <Users className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold">{hasFilters ? 'No matching Papas found' : 'No Papas registered'}</p>
              <p className="text-xs text-muted-foreground max-w-sm mt-1">
                {search
                  ? `No results matched "${search}". Try checking the spelling or search term.`
                  : hasFilters
                    ? 'No Papas match these filters. Try another Programme or clear the filters.'
                    : 'Register guest ministers to track flights, stage preferences, and hotel nests.'}
              </p>
              {canManage && !hasFilters && (
                <Button className="mt-4 gap-1.5 text-xs font-semibold" size="sm" onClick={openAddDialog}>
                  <Plus className="h-3.5 w-3.5" />
                  Add First Papa
                </Button>
              )}
            </div>
          ) : (
            <motion.div layout className="grid grid-cols-1 gap-3 sm:gap-4">
              <AnimatePresence>
                {filteredPapas.map((papa) => {
                  const programName = papa.program_id ? programMap.get(papa.program_id) : null
                  const arrives = arrivalLine(papa)
                  const initials = papa.full_name
                    .split(' ')
                    .map(n => n[0])
                    .filter(Boolean)
                    .slice(0, 2)
                    .join('')
                    .toUpperCase()

                  return (
                    <motion.div
                      layout
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      key={papa.id}
                      className="group relative flex min-w-0 flex-col sm:flex-row sm:items-center sm:justify-between gap-4 p-4 rounded-xl border border-border/70 bg-card hover:border-primary/40 hover:shadow-sm transition-all"
                    >
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        {/* VIP photo, falling back to initials */}
                        <button
                          type="button"
                          onClick={() => setViewer({ papaId: papa.id, step: 'details' })}
                          className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-500/5 border border-amber-500/30 text-amber-600 dark:text-amber-400 font-bold text-sm shadow-xs"
                          aria-label={`View ${papa.full_name}`}
                        >
                          {papa.profile_photo_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img {...thumbImgProps(papa.profile_photo_url)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover object-top" />
                          ) : (
                            initials || "VIP"
                          )}
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="min-w-0 break-words font-semibold text-base text-foreground">
                              {papa.title} {papa.full_name}
                            </h3>
                            {programName && (
                              <Badge variant="outline" className="text-xs font-medium bg-primary/5 text-primary border-primary/20 large-text:max-w-full large-text:whitespace-normal">
                                {programName}
                              </Badge>
                            )}
                            {papa.is_music_minister && (
                              <Badge variant="secondary" className="gap-1 text-xs font-medium">
                                <Music className="h-3 w-3" aria-hidden="true" />
                                Music minister
                              </Badge>
                            )}
                          </div>

                          {arrives && (
                            <p className="mt-1 flex items-start gap-1.5 text-sm font-medium">
                              <PlaneLanding className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" aria-hidden="true" />
                              {arrives}
                            </p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {papa.nationality && (
                              <span className="inline-flex items-center gap-1">
                                <Globe className="h-3 w-3 text-muted-foreground/70" />
                                {papa.nationality}
                              </span>
                            )}
                            {papa.flight_number && (
                              <span className="inline-flex items-center gap-1 text-info font-medium">
                                <Plane className="h-3 w-3" />
                                {papa.airline ? `${papa.airline} ` : ''}{papa.flight_number}
                              </span>
                            )}
                            {papa.phone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="h-3 w-3 text-muted-foreground/70" />
                                {papa.phone}
                              </span>
                            )}
                            {papa.email && (
                              <span className="hidden md:inline-flex items-center gap-1">
                                <Mail className="h-3 w-3 text-muted-foreground/70" />
                                {papa.email}
                              </span>
                            )}
                          </div>

                          {/* Stage Requirements Tags */}
                          {(papa.needs_water_on_stage || (papa.has_slides && !papa.is_music_minister) || papa.mic_preference || (papa.entourage_count || 0) > 0) && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {papa.needs_water_on_stage && (
                                <Badge variant="secondary" className="text-[11px] font-medium gap-1 py-0 h-5 bg-sky-500/10 text-sky-600 dark:text-sky-400 border-0">
                                  <Droplets className="h-2.5 w-2.5" />
                                  Stage Water ({papa.water_temperature || "Room"})
                                </Badge>
                              )}
                              {papa.has_slides && !papa.is_music_minister && (
                                <Badge variant="secondary" className="text-[11px] font-medium gap-1 py-0 h-5 bg-primary/10 text-primary border-0">
                                  <Sliders className="h-2.5 w-2.5" />
                                  Slides Ready
                                </Badge>
                              )}
                              {papa.mic_preference && (
                                <Badge variant="secondary" className="text-[11px] font-medium gap-1 py-0 h-5 large-text:h-auto large-text:max-w-full large-text:whitespace-normal bg-amber-500/10 text-amber-600 dark:text-amber-400 border-0">
                                  <Mic className="h-2.5 w-2.5" />
                                  Mic: {papa.mic_preference}
                                </Badge>
                              )}
                              {(papa.entourage_count || 0) > 0 && (
                                <Badge variant="secondary" className="text-[11px] font-medium gap-1 py-0 h-5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-0">
                                  <Users className="h-2.5 w-2.5" />
                                  Entourage: {papa.entourage_count}
                                </Badge>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex w-full large-text:flex-wrap shrink-0 items-center justify-end gap-2 self-end border-t border-border/40 pt-2 sm:w-auto sm:gap-1.5 sm:self-center sm:border-t-0 sm:pt-0">
                        <Button variant="outline" size="sm" onClick={() => setViewer({ papaId: papa.id, step: 'details' })} className="h-11 flex-1 gap-1 text-sm sm:h-9 sm:flex-none sm:text-xs" aria-label={`View ${papa.full_name}`}>
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>View</span>
                        </Button>
                        {papa.phone && (
                          <Button asChild variant="outline" size="sm" className="h-11 flex-1 gap-1 text-sm text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 sm:h-9 sm:flex-none sm:text-xs">
                            <a href={`tel:${papa.phone}`} aria-label={`Call ${papa.full_name}`}>
                              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Call</span>
                            </a>
                          </Button>
                        )}
                        {canManage && (
                          <>
                            <Button variant="ghost" size="icon" onClick={() => handleEdit(papa)} className="h-11 w-11 hover:bg-primary/10 sm:h-9 sm:w-9" aria-label={`Edit ${papa.full_name}`}>
                              <Edit className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => handleDelete(papa)} className="h-11 w-11 hover:bg-destructive/10 text-destructive sm:h-9 sm:w-9" aria-label={`Delete ${papa.full_name}`}>
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </>
                        )}
                      </div>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </motion.div>
          )}
        </CardContent>
      </Card>

      {/* Add: the Papas already on record first */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">Add Papas</DialogTitle>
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
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">{editingPapa ? 'Edit Papa Dossier' : 'Add New Guest Minister'}</DialogTitle>
          </DialogHeader>
          {editingPapa && canViewPassport && !editPrivateLoaded && privateDetails.isLoading ? (
            <div className="space-y-3" aria-busy="true" aria-label="Loading Papa details">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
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
                  <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => { void privateDetails.refetch() }} pending={privateDetails.isFetching}>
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
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">
              {viewer?.step === 'photo' ? (viewer.fromCreate ? 'Papa Photo' : 'Change Papa Photo') : 'Papa Details'}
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
            <p className="text-xs text-muted-foreground" role="status">
              We couldn&apos;t check your unit access, so any passport details stay hidden. Reload the page to try again.
            </p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
