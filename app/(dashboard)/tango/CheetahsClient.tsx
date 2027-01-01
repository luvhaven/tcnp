"use client"

import { useMemo, useState } from "react"
import FlowerChecklist, { useTodaysFlowerLogs } from "@/components/cheetahs/FlowerChecklist"
import CheetahPrerequisites from "@/components/cheetahs/CheetahPrerequisites"
import { nextCheetahCallSign } from "@/components/cheetahs/next-call-sign"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import type { Database } from "@/types/supabase"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { StatCard, StatGrid } from "@/components/ui/stat-card"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { DatePicker } from "@/components/ui/date-picker"
import { ErrorState } from "@/components/ui/error-state"
import { ListState } from "@/components/ui/list-state"
import { Car, Plus, Edit, Trash2, ChevronDown, AlertTriangle, Gauge, UserRound } from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { NOTHING_SAVED, mustSave } from '@/lib/save-check'
import { useProgrammes } from '@/lib/use-programmes'
import { formatLagosTime } from '@/lib/lagos-date'
import { motion, AnimatePresence } from "framer-motion"
import { KnownCheetahPicker } from "@/components/tango/FleetPicker"
import { cheetahWithPlate, onFinishedProgramme } from "@/lib/fleet-reuse"
import { cheetahName, withPapaNames } from "@/lib/cheetah-name"
import TangoOperations from "@/components/tango/TangoOperations"
import { driverOptionLabel, driverShortBlocker, lagosDate, rethrowDriverError, useTangoDriverRoster } from "@/components/tango/DriversPanel"

type Cheetah = {
  id: string
  call_sign: string
  registration_number: string
  reg_no: string | null
  /** Only the plate is required, so any of these may be missing. */
  make: string | null
  model: string | null
  year: number | null
  color: string | null
  status: string
  capacity: number | null
  fuel_status: string | null
  program_id: string | null
  /** The Papa it carries on that programme (20270101210000_cheetah_papa.sql). */
  papa_id?: string | null
  papa_name?: string | null
  /** Its own programme while it carries all the music ministers there, instead of one Papa. */
  music_ministers_program_id?: string | null
  features: string | null
  last_maintenance: string | null
  next_maintenance: string | null
  /** Copied from the default driver by the database; free text on older vehicles. */
  driver_name: string | null
  driver_phone: string | null
  default_driver_id?: string | null
  created_at: string
  programs: { name: string; status?: string | null } | null
  mileage: number | null
  last_service_mileage: number | null
  last_service_date: string | null
}

type CheetahFormState = {
  registration_number: string
  /** Optional default driver (tango_drivers); '' = none. */
  default_driver_id: string
  make: string
  model: string
  /** Year, capacity and mileage are text so one left empty saves as empty, not as a guess. */
  year: string
  color: string
  status: string
  capacity: string
  fuel_status: string
  program_id: string
  /** Optional: a Papa on program_id, or MUSIC_MINISTERS for all of them. */
  papa_id: string
  features: string
  last_maintenance: string
  next_maintenance: string
  mileage: string
}

// default_driver_id is newer than the generated types, and driver_name /
// driver_phone became nullable in 20261116193000_tango_drivers.sql.
type CheetahUpdatePayload = Omit<Database['public']['Tables']['cheetahs']['Update'], 'driver_name' | 'driver_phone'> & {
  driver_name?: string | null
  driver_phone?: string | null
  default_driver_id?: string | null
  papa_id?: string | null
  music_ministers_program_id?: string | null
}

/** The choice beside the Papas for a car shared by the programme's music ministers. */
const MUSIC_MINISTERS = 'music-ministers'

const VEHICLE_STATUS_LABELS: Record<string, string> = {
  available: 'Available',
  in_use: 'In use',
  maintenance: 'Maintenance',
  retired: 'Retired',
}

/** Readable vehicle status; unknown values fall back to the stored text with underscores spaced. */
function vehicleStatusLabel(status: string | null | undefined): string {
  if (!status) return 'Unknown'
  const known = VEHICLE_STATUS_LABELS[status]
  if (known) return known
  const spaced = status.replace(/_/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** A whole number typed into the form, or null when it was left empty. */
function wholeNumber(text: string): number | null {
  const value = Number.parseInt(text.trim(), 10)
  return Number.isFinite(value) && value >= 0 ? value : null
}

/** "Toyota Prado (2023) • EKY 21 JE", with whatever is on record. */
function cheetahLine(cheetah: Pick<Cheetah, 'make' | 'model' | 'year' | 'registration_number' | 'reg_no'>): string {
  const car = [cheetah.make, cheetah.model, cheetah.year ? `(${cheetah.year})` : null].filter(Boolean).join(' ')
  return [car, cheetah.registration_number || cheetah.reg_no].filter(Boolean).join(' • ')
}

const blankCheetahForm = (): CheetahFormState => ({
  registration_number: '',
  default_driver_id: '',
  make: '',
  model: '',
  year: '',
  color: '',
  status: 'available',
  capacity: '',
  fuel_status: 'full',
  program_id: '',
  papa_id: '',
  features: '',
  last_maintenance: '',
  next_maintenance: '',
  mileage: '',
})

export default function CheetahsClient({ initialCheetahs, initialCheetahsError = false }: { initialCheetahs: any[]; initialCheetahsError?: boolean }) {
  const supabase = createClient()
  const confirm = useConfirm()
  const queryClient = useQueryClient()

  const [dialogOpen, setDialogOpen] = useState(false)
  // Adding starts from the Cheetahs already in the fleet; the empty form is for a new car.
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editingCheetah, setEditingCheetah] = useState<Cheetah | null>(null)
  const [showFinished, setShowFinished] = useState(false)
  const [expandedFlower, setExpandedFlower] = useState<string | null>(null)

  const [formData, setFormData] = useState<CheetahFormState>(blankCheetahForm)
  /** The form as it opened, to know whether closing would lose something. */
  const [openedForm, setOpenedForm] = useState<CheetahFormState>(blankCheetahForm)

  const tangoAccess = useUnitAccess('tango')

  // A failed server read seeds nothing (not a fresh empty fleet), so the
  // client fetches and an error shows instead of "No Cheetahs".
  const cheetahsQuery = useQuery({
    queryKey: ['cheetahs'],
    queryFn: async () => {
      const { data, error } = await supabase.from('cheetahs').select(`*, programs(name, status)`).order('call_sign').limit(100)
      if (error) throw error
      return data as any[]
    },
    initialData: initialCheetahsError ? undefined : initialCheetahs,
  })

  // Papas' names come from papas_basic: most officers cannot read papas itself.
  const papaIds = [...new Set((cheetahsQuery.data ?? []).map(cheetah => cheetah.papa_id).filter(Boolean))].sort() as string[]
  const papaNamesQuery = useQuery({
    queryKey: ['cheetah-papa-names', papaIds],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from('papas_basic').select('id, full_name').in('id', papaIds)
      if (error) throw error
      return (data ?? []) as { id: string; full_name: string }[]
    },
    enabled: papaIds.length > 0,
  })
  const cheetahs = useMemo(() => withPapaNames<any>(cheetahsQuery.data ?? [], papaNamesQuery.data ?? []), [cheetahsQuery.data, papaNamesQuery.data])
  const fleetKnown = cheetahsQuery.data !== undefined
  // Cars from a finished programme are out of the way until asked for. Adding
  // Cheetahs still offers them, and putting one on a programme brings it back.
  const finished = cheetahs.filter(onFinishedProgramme)
  const listed = showFinished ? cheetahs : cheetahs.filter(cheetah => !onFinishedProgramme(cheetah))
  // A retired vehicle stays on the list but is not part of the working fleet.
  const inFleet = listed.filter(cheetah => cheetah.status !== 'retired')
  const countWith = (status: string) => (fleetKnown ? listed.filter(cheetah => cheetah.status === status).length : '—')

  const { programmes: programs } = useProgrammes({ openOnly: true })
  // The vehicle form also lists the finished programme a vehicle is still on.
  const { programmes: formProgrammes } = useProgrammes({ openOnly: true, keep: editingCheetah?.program_id })

  // cheetahs writes: Tango head (cheetahs_tango_head_manage_v4) or Command
  // (cheetahs_command_manage). FLOWER checks: any Tango member or Command.
  const canManage = tangoAccess.canManage || tangoAccess.isCommand
  const canRunFlower = tangoAccess.isMember || tangoAccess.isCommand
  // Adding only: also a Tango member who is active on an open programme
  // (cheetahs_tango_programme_member_add). Editing and deleting stay with canManage.
  const canAdd = canManage || tangoAccess.canAddRecords
  // Using an existing car again: everywhere for those who manage the fleet, and
  // on their own open programmes for a Tango member or a programme's HOP.
  const reuseProgrammes = canManage ? programs : programs.filter(programme => tangoAccess.addToProgrammeIds.includes(programme.id))
  const canReuse = canManage || reuseProgrammes.length > 0
  // Only the vehicle form reads the drivers here, so ask when it opens.
  const rosterQuery = useTangoDriverRoster(canAdd && dialogOpen)
  const flowerToday = useTodaysFlowerLogs(canRunFlower)
  const drivers = rosterQuery.data ?? []
  const formPapasQuery = useQuery({
    queryKey: ['cheetah-form-papas', formData.program_id],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from('papas_basic').select('id, title, full_name').eq('program_id', formData.program_id).order('full_name')
      if (error) throw error
      return (data ?? []) as { id: string; title: string | null; full_name: string }[]
    },
    enabled: dialogOpen && Boolean(formData.program_id),
  })
  const formPapas = formPapasQuery.data ?? []
  const today = lagosDate(new Date()) as string

  const saveMutation = useMutation({
    mutationFn: async (payload: { isEdit: boolean, data: any }) => {
      if (payload.isEdit) {
        const { data, error } = await (supabase as any).from('cheetahs').update(payload.data).eq('id', editingCheetah!.id).select('id')
        if (error) rethrowDriverError(error)
        if (!data?.length) throw new UserFacingError(NOTHING_SAVED)
      } else {
        // Read just before saving, and stop if it fails: guessing here would
        // put two cars on the radio under one call sign.
        const { data: existing, error: readError } = await supabase.from('cheetahs').select('id, call_sign, registration_number, reg_no, status').limit(1000)
        if (readError) throw readError
        // One car is one record. A second would split its mileage and checks.
        const same = cheetahWithPlate(payload.data.registration_number, existing ?? [])
        if (same) {
          const name = same.call_sign || 'A Cheetah'
          throw new UserFacingError(`${name} already has the plate ${same.registration_number || same.reg_no}. ${
            !canReuse ? 'Ask the Tango head to put it on your programme.'
              : same.status === 'retired' ? `It is retired: ${canManage ? 'edit it and set' : 'ask the Tango head to set'} its status to Available to use it again.`
                : 'Close this form, press Add Cheetahs and tick it to use it again.'}`)
        }
        const callSign = nextCheetahCallSign((existing ?? []).map(row => row.call_sign))
        // driver_name / driver_phone are optional now and copied from the default driver.
        const { error } = await (supabase as any).from('cheetahs').insert([{ ...payload.data, call_sign: callSign }])
        if (error) rethrowDriverError(error)
      }
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['cheetahs'] })
      toast.success(variables.isEdit ? 'Cheetah updated' : 'Cheetah added')
      setDialogOpen(false)
      setEditingCheetah(null)
    },
    onError: (error: any) => {
      console.error('Error saving cheetah:', error)
      notifyError(error, 'The Cheetah could not be saved')
    }
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from('cheetahs').delete().eq('id', id).select('id'))
      return id
    },
    onMutate: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: ['cheetahs'] })
      const previous = queryClient.getQueryData<any[]>(['cheetahs'])
      if (previous) {
        queryClient.setQueryData<any[]>(['cheetahs'], old => old?.filter(c => c.id !== deletedId))
      }
      return { previous }
    },
    onSuccess: () => {
      toast.success('Cheetah deleted')
    },
    onError: (err, newTodo, context) => {
      queryClient.setQueryData(['cheetahs'], context?.previous)
      notifyError(err, 'The Cheetah could not be deleted')
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['cheetahs'] })
    }
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    const trimmedRegNo = formData.registration_number.trim()
    // The one required field; the browser lets a plate of only spaces through.
    if (!trimmedRegNo) {
      toast.error('Enter the registration number')
      return
    }
    const trimmedMake = formData.make.trim()
    const trimmedModel = formData.model.trim()
    const trimmedColor = formData.color.trim()
    const trimmedFeatures = formData.features.trim()
    const trimmedLastMaintenance = formData.last_maintenance.trim()
    const trimmedNextMaintenance = formData.next_maintenance.trim()

    const basePayload: CheetahUpdatePayload = {
      reg_no: trimmedRegNo,
      registration_number: trimmedRegNo,
      default_driver_id: formData.default_driver_id || null,
      make: trimmedMake || null,
      model: trimmedModel || null,
      year: wholeNumber(formData.year),
      color: trimmedColor || null,
      status: formData.status,
      capacity: wholeNumber(formData.capacity),
      fuel_status: formData.fuel_status.trim() || null,
      program_id: formData.program_id ? formData.program_id : null,
      papa_id: formData.program_id && formData.papa_id && formData.papa_id !== MUSIC_MINISTERS ? formData.papa_id : null,
      music_ministers_program_id: formData.program_id && formData.papa_id === MUSIC_MINISTERS ? formData.program_id : null,
      features: trimmedFeatures ? trimmedFeatures : null,
      last_maintenance: trimmedLastMaintenance ? trimmedLastMaintenance : null,
      next_maintenance: trimmedNextMaintenance ? trimmedNextMaintenance : null,
      mileage: wholeNumber(formData.mileage)
    }

    // Removing a default driver also clears the details copied from them.
    // Older free-text details (no default driver) are left as they are.
    if (editingCheetah?.default_driver_id && !formData.default_driver_id) {
      basePayload.driver_name = null
      basePayload.driver_phone = null
    }

    if (saveMutation.isPending) return
    saveMutation.mutate({ isEdit: !!editingCheetah, data: basePayload })
  }

  const handleEdit = (cheetah: any) => {
    setEditingCheetah(cheetah)
    const opened: CheetahFormState = {
      registration_number: cheetah.registration_number || cheetah.reg_no || '',
      default_driver_id: cheetah.default_driver_id || '',
      make: cheetah.make || '',
      model: cheetah.model || '',
      year: cheetah.year != null ? String(cheetah.year) : '',
      color: cheetah.color || '',
      status: cheetah.status || 'available',
      capacity: cheetah.capacity != null ? String(cheetah.capacity) : '',
      fuel_status: cheetah.fuel_status || 'full',
      program_id: cheetah.program_id || '',
      papa_id: cheetah.music_ministers_program_id ? MUSIC_MINISTERS : cheetah.papa_id || '',
      features: cheetah.features || '',
      last_maintenance: cheetah.last_maintenance || '',
      next_maintenance: cheetah.next_maintenance || '',
      mileage: cheetah.mileage != null ? String(cheetah.mileage) : ''
    }
    setFormData(opened)
    setOpenedForm(opened)
    setDialogOpen(true)
  }

  const handleDelete = async (cheetah: any) => {
    const name = cheetah.call_sign || cheetah.registration_number
    if (!await confirm({
      title: `Delete ${name}?`,
      message: `${[cheetah.make, cheetah.model, cheetah.registration_number].filter(Boolean).join(' ')} will be removed from the fleet. To keep its record, set its status to Retired instead.`,
      confirmText: 'Delete Cheetah',
      variant: 'destructive',
    })) return
    deleteMutation.mutate(cheetah.id)
  }

  const openCreateDialog = (start?: Pick<CheetahFormState, 'registration_number' | 'program_id'>) => {
    setPickerOpen(false)
    setEditingCheetah(null)
    const blank = { ...blankCheetahForm(), ...start }
    setFormData(blank)
    setOpenedForm(blank)
    setDialogOpen(true)
  }

  // Someone who may only add new cars goes straight to the form.
  const openAdd = () => {
    if (canReuse && cheetahs.length > 0) setPickerOpen(true)
    else openCreateDialog()
  }

  return (
    <div className="space-y-6 page-enter">
      <PageHeader
        icon={Car}
        title="Tango"
        badge="Cheetah Fleet & Transport"
        description="Cheetahs, their drivers and FLOWER safety checks."
        actions={canAdd && (
          <Button onClick={openAdd}>
            <Plus aria-hidden="true" />
            Add Cheetahs
          </Button>
        )}
      />

      {/* Stats */}
      <StatGrid>
        <StatCard label="Total Fleet" value={fleetKnown ? inFleet.length : '—'} />
        <StatCard label="Available" value={countWith('available')} tone="success" />
        <StatCard label="In Use" value={countWith('in_use')} tone="info" />
        <StatCard label="Maintenance" value={countWith('maintenance')} tone="warning" />
      </StatGrid>

      {cheetahsQuery.isError && !fleetKnown && (
        <ErrorState
          title="The fleet could not be loaded"
          description="Cheetah names are missing below until it loads."
          onRetry={() => { void cheetahsQuery.refetch() }}
          retrying={cheetahsQuery.isFetching}
          className="rounded-xl border py-6"
        />
      )}

      {tangoAccess.loadFailed && !tangoAccess.isCommand && (
        <ErrorState
          title="Your Tango access could not be checked"
          description="Vehicles are shown read-only until your unit membership loads."
          onRetry={() => void queryClient.invalidateQueries({ queryKey: ['unit-access'] })}
          className="rounded-xl border py-6"
        />
      )}

      <TangoOperations
        cheetahs={cheetahs}
        listed={listed}
        programs={programs}
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center space-x-2">
            <Car className="h-5 w-5" />
            <span>Fleet</span>
          </CardTitle>
          <CardDescription>
            {finished.length > 0 && !showFinished
              ? 'Cheetahs on current programmes or on none, retired ones included.'
              : 'Every protocol Cheetah, retired ones included.'}
          </CardDescription>
          {finished.length > 0 && (
            <div>
              <Button type="button" variant="outline" size="sm" aria-pressed={showFinished} onClick={() => setShowFinished(!showFinished)}>
                {showFinished ? 'Hide Cheetahs from finished programmes' : `Show ${finished.length} from finished programmes`}
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent>
          <ListState query={cheetahsQuery} isEmpty={listed.length === 0} errorTitle="The fleet could not be loaded" empty={(
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Car className="h-12 w-12 text-muted-foreground/50" />
              <p className="mt-4 text-sm font-medium">{finished.length > 0 ? 'No Cheetahs on a current programme' : 'No vehicles yet'}</p>
              <p className="text-xs text-muted-foreground">
                {finished.length > 0 ? (canReuse ? 'Add Cheetahs lets you use earlier ones again' : 'Earlier ones are under the button above')
                  : canAdd ? 'Add your first vehicle to get started' : 'Vehicles added by the Tango team will appear here'}
              </p>
              {canAdd && (
                <Button className="mt-4" onClick={openAdd}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add Vehicle
                </Button>
              )}
            </div>
          )}>
            {flowerToday.isError && (
              <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                <span>{flowerToday.data ? "Today's FLOWER checks could not be refreshed and may be out of date." : "Today's FLOWER checks could not be loaded, so they are not shown below."}</span>
                <Button type="button" variant="outline" size="sm" pending={flowerToday.isFetching} onClick={() => void flowerToday.refetch()}>Retry</Button>
              </div>
            )}
            <motion.div layout className="space-y-3">
              <AnimatePresence>
                {listed.map((cheetah) => (
                  <div key={cheetah.id}>
                    <motion.div
                      layout
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      className="flex min-w-0 flex-col gap-3 overflow-hidden rounded-lg border p-4 transition-all hover:bg-accent hover:shadow-md hover:border-primary/30 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-lg">
                          {cheetahName(cheetah)}
                        </p>
                        <p className="truncate text-sm text-muted-foreground">
                          {cheetahLine(cheetah)}
                        </p>
                        {(cheetah.color || cheetah.capacity) && (
                          <p className="mt-1 truncate text-xs text-muted-foreground">
                            {[cheetah.color, cheetah.capacity ? `Capacity: ${cheetah.capacity} passengers` : null].filter(Boolean).join(' • ')}
                          </p>
                        )}
                        {cheetah.programs?.name && (
                          <p className="mt-1 truncate text-xs text-muted-foreground">Programme: {cheetah.programs.name}</p>
                        )}
                        {cheetah.driver_name && (
                          <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                            <UserRound className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              {cheetah.default_driver_id ? 'Default driver' : 'Driver'}: {cheetah.driver_name}
                              {cheetah.driver_phone ? ` · ${cheetah.driver_phone}` : ''}
                            </span>
                          </p>
                        )}
                        {/* Mileage display + SOP 35k warning */}
                        {cheetah.mileage != null && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <Gauge className="h-3 w-3 text-muted-foreground" />
                            <span className="text-xs text-muted-foreground">{cheetah.mileage.toLocaleString()} mi</span>
                            {cheetah.mileage >= 35000 && (
                              // The limit is the vehicle's age in miles (SOP TCNP.01.05), so a
                              // service does not clear it: "Service Due" said the wrong thing.
                              <Badge variant="destructive" className="gap-1 text-[11px]">
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />Over the 35,000 mi limit
                              </Badge>
                            )}
                            {cheetah.mileage >= 30000 && cheetah.mileage < 35000 && (
                              <Badge variant="outline" className="gap-1 border-warning/40 text-[11px] text-warning">
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />Near the 35,000 mi limit
                              </Badge>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
                        <Badge variant={cheetah.status === 'available' ? 'success' : cheetah.status === 'in_use' ? 'warning' : 'secondary'}>
                          {vehicleStatusLabel(cheetah.status)}
                        </Badge>
                        {flowerToday.data && cheetah.status !== 'retired' && (() => {
                          const log = flowerToday.data[cheetah.id]
                          if (!log) return <Badge variant="outline" className="text-warning">FLOWER not done today</Badge>
                          return (
                            <Badge variant="outline" className={log.all_passed ? 'text-success' : 'text-destructive'}>
                              FLOWER {log.all_passed ? 'all clear' : 'not all clear'} {formatLagosTime(log.performed_at)}
                            </Badge>
                          )
                        })()}
                        {canManage && (
                          <>
                            <Button aria-label={`Edit ${cheetah.call_sign || cheetah.registration_number}`} variant="ghost" size="icon" onClick={() => handleEdit(cheetah)} className="hover:bg-primary/10">
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button aria-label={`Delete ${cheetah.call_sign || cheetah.registration_number}`} variant="ghost" size="icon" onClick={() => handleDelete(cheetah)} className="hover:bg-destructive/10">
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </>
                        )}
                        {canRunFlower && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={`FLOWER check for ${cheetah.call_sign || cheetah.registration_number}`}
                            aria-expanded={expandedFlower === cheetah.id}
                            onClick={() => setExpandedFlower(expandedFlower === cheetah.id ? null : cheetah.id)}
                          >
                            FLOWER check
                            <ChevronDown className={`transition-transform ${expandedFlower === cheetah.id ? 'rotate-180' : ''}`} aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </motion.div>
                    {canRunFlower && expandedFlower === cheetah.id && (
                      <div className="px-2 pb-3 space-y-2">
                        <FlowerChecklist cheetahId={cheetah.id} cheetahCallSign={cheetah.call_sign || cheetah.registration_number} />
                        <CheetahPrerequisites cheetahId={cheetah.id} cheetahCallSign={cheetah.call_sign || cheetah.registration_number} />
                      </div>
                    )}
                  </div>
                ))}
              </AnimatePresence>
            </motion.div>
          </ListState>
        </CardContent>
      </Card>

      {/* Add: the Cheetahs already in the fleet first */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Cheetahs</DialogTitle>
            <DialogDescription>Tick the cars to use again on a programme, or create a new one.</DialogDescription>
          </DialogHeader>
          <KnownCheetahPicker
            cheetahs={cheetahs}
            programmes={reuseProgrammes}
            asMember={!canManage}
            onAdded={() => {
              setPickerOpen(false)
              void queryClient.invalidateQueries({ queryKey: ['cheetahs'] })
            }}
            onCreateNew={openCreateDialog}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(formData) !== JSON.stringify(openedForm)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingCheetah ? 'Edit Cheetah' : 'Add New Cheetah'}</DialogTitle>
            <DialogDescription>
              {editingCheetah ? 'Update Cheetah information' : 'Add a new Cheetah to the fleet'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label htmlFor="registration_number">Registration Number *</Label>
              <Input
                id="registration_number"
                required
                placeholder="e.g., ABC-123-XY"
                value={formData.registration_number}
                onChange={(e) => setFormData({ ...formData, registration_number: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="default_driver_id">Default driver</Label>
              <select
                id="default_driver_id"
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 sm:h-10"
                value={formData.default_driver_id}
                onChange={(e) => setFormData({ ...formData, default_driver_id: e.target.value })}
              >
                <option value="">No default driver</option>
                {/* While the roster is loading or failed, keep the saved driver visible
                    instead of letting the select fall back to "No default driver". */}
                {formData.default_driver_id && !drivers.some(driver => driver.id === formData.default_driver_id) && (
                  <option value={formData.default_driver_id}>
                    {formData.default_driver_id === editingCheetah?.default_driver_id && editingCheetah?.driver_name
                      ? `${editingCheetah.driver_name} (current)`
                      : 'Current driver'}
                  </option>
                )}
                {drivers
                  .filter(driver => driver.status !== 'inactive' || driver.id === formData.default_driver_id)
                  .map(driver => {
                    // The current choice stays selectable so an edit never silently drops it.
                    const reason = driver.id === editingCheetah?.default_driver_id ? null : driverShortBlocker(driver, null, today)
                    return (
                      <option key={driver.id} value={driver.id} disabled={Boolean(reason)}>
                        {driverOptionLabel(driver, reason)}
                      </option>
                    )
                  })}
              </select>
              <p className="text-xs text-muted-foreground">
                {rosterQuery.isError
                  ? 'Drivers could not be loaded. You can save the vehicle and pick a driver later.'
                  : editingCheetah && !editingCheetah.default_driver_id && editingCheetah.driver_name && !formData.default_driver_id
                    ? `Recorded as free text: ${editingCheetah.driver_name}${editingCheetah.driver_phone ? ` · ${editingCheetah.driver_phone}` : ''}. Pick a driver to link this vehicle to the driver list.`
                    : 'Optional. Journeys allocated this Cheetah start with this driver. Drivers are managed in the Drivers tab.'}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="program_id">Programme</Label>
              <select
                id="program_id"
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                value={formData.program_id}
                // A Papa belongs to one programme, so a new programme starts without one.
                onChange={(e) => setFormData({ ...formData, program_id: e.target.value, papa_id: '' })}
              >
                <option value="">Select programme (optional)</option>
                {(tangoAccess.isProgrammeHop ? reuseProgrammes : formProgrammes).map((program) => (
                  <option key={program.id} value={program.id}>
                    {program.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="papa_id">Papa</Label>
              <select
                id="papa_id"
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                value={formData.papa_id}
                disabled={!formData.program_id}
                onChange={(e) => setFormData({ ...formData, papa_id: e.target.value })}
              >
                <option value="">{formData.program_id ? 'Select Papa (optional)' : 'Choose a programme first'}</option>
                {formData.program_id && <option value={MUSIC_MINISTERS}>All Music Ministers</option>}
                {/* Keeps the saved Papa chosen while the list loads, or if it fails. */}
                {formData.papa_id && formData.papa_id !== MUSIC_MINISTERS && !formPapas.some(papa => papa.id === formData.papa_id) && (
                  <option value={formData.papa_id}>{editingCheetah?.papa_name || 'Current Papa'}</option>
                )}
                {formPapas.map(papa => (
                  <option key={papa.id} value={papa.id}>{[papa.title?.trim(), papa.full_name.trim()].filter(Boolean).join(' ')}</option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {formPapasQuery.isError
                  ? 'Papas could not be loaded. You can save the Cheetah and choose its Papa later.'
                  : formData.program_id && formPapasQuery.data?.length === 0
                    ? 'No Papas are on this programme yet.'
                    : "The Papa's last name shows beside the call sign when a Cheetah is chosen for a journey."}
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="make">Make</Label>
                <Input
                  id="make"
                  placeholder="e.g., Toyota"
                  value={formData.make}
                  onChange={(e) => setFormData({ ...formData, make: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="model">Model</Label>
                <Input
                  id="model"
                  placeholder="e.g., Land Cruiser"
                  value={formData.model}
                  onChange={(e) => setFormData({ ...formData, model: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="year">Year</Label>
                <Input
                  id="year"
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g., 2023"
                  min="1990"
                  max={new Date().getFullYear() + 1}
                  value={formData.year}
                  onChange={(e) => setFormData({ ...formData, year: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="mileage">Mileage</Label>
                <Input
                  id="mileage"
                  type="number"
                  min="0"
                  placeholder="e.g., 25000"
                  inputMode="numeric"
                  value={formData.mileage}
                  onChange={(e) => setFormData({ ...formData, mileage: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 nav:grid-cols-4">
              <div className="space-y-2">
                <Label htmlFor="color">Color</Label>
                <Input
                  id="color"
                  placeholder="e.g., Black"
                  value={formData.color}
                  onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="capacity">Capacity</Label>
                <Input
                  id="capacity"
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g., 4"
                  min="1"
                  max="20"
                  value={formData.capacity}
                  onChange={(e) => setFormData({ ...formData, capacity: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="fuel_status">Fuel Status</Label>
                <select
                  id="fuel_status"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                  value={formData.fuel_status}
                  onChange={(e) => setFormData({ ...formData, fuel_status: e.target.value })}
                >
                  <option value="full">Full</option>
                  <option value="three_quarters">3/4 Full</option>
                  <option value="half">Half</option>
                  <option value="quarter">1/4</option>
                  <option value="empty">Empty</option>
                </select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="status">Status</Label>
                <select
                  id="status"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                >
                  <option value="available">Available</option>
                  <option value="in_use">In Use</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="retired">Retired</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="features">Features</Label>
              <Textarea
                id="features"
                placeholder="e.g., GPS, Armored, Tinted windows..."
                value={formData.features}
                onChange={(e) => setFormData({ ...formData, features: e.target.value })}
              />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="last_maintenance">Last Maintenance</Label>
                <DatePicker
                  id="last_maintenance"
                  value={formData.last_maintenance}
                  onChange={(value) => setFormData({ ...formData, last_maintenance: value })}
                  placeholder="Select date"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="next_maintenance">Next Maintenance</Label>
                <DatePicker
                  id="next_maintenance"
                  value={formData.next_maintenance}
                  onChange={(value) => setFormData({ ...formData, next_maintenance: value })}
                  placeholder="Select date"
                />
              </div>
            </div>

            <div className="flex justify-end space-x-2">
              <DialogClose>Cancel</DialogClose>
              <Button type="submit" pending={saveMutation.isPending}>
                {editingCheetah ? 'Update Cheetah' : 'Add Cheetah'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
