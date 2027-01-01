"use client"

import { useState } from "react"
import FlowerChecklist, { useTodaysFlowerLogs } from "@/components/cheetahs/FlowerChecklist"
import CheetahPrerequisites from "@/components/cheetahs/CheetahPrerequisites"
import { nextCheetahCallSign } from "@/components/cheetahs/next-call-sign"
import { createClient } from "@/lib/supabase/client"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import type { Database } from "@/types/supabase"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { DatePicker } from "@/components/ui/date-picker"
import { ListState } from "@/components/ui/list-state"
import { PanelNotice, PanelRow, WarningText } from "@/components/units/panel-parts"
import { NumberPlate } from "@/components/route/NumberPlate"
import { Rows, Section } from "@/components/route/PageParts"
import { Pencil, Phone, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { NOTHING_SAVED, mustSave } from '@/lib/save-check'
import { useProgrammes } from '@/lib/use-programmes'
import { formatLagosTime } from '@/lib/lagos-date'
import TangoOperations from "@/components/tango/TangoOperations"
import { KnownCheetahPicker } from "@/components/tango/FleetPicker"
import { cheetahWithPlate } from "@/lib/fleet-reuse"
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
  features: string | null
  last_maintenance: string | null
  next_maintenance: string | null
  /** Copied from the default driver by the database; free text on older vehicles. */
  driver_name: string | null
  driver_phone: string | null
  default_driver_id?: string | null
  created_at: string
  programs: { name: string } | null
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
}

const VEHICLE_STATUS_LABELS: Record<string, string> = {
  available: 'Available',
  in_use: 'In use',
  maintenance: 'In maintenance',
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

/** The phone's own list, in the shape of the other fields: 56px on a phone, 44 with a mouse. */
const SELECT = 'h-14 w-full min-w-0 rounded-md border-[1.5px] border-input bg-card px-3 text-body-lg text-foreground sm:h-11'

/** A whole number typed into the form, or null when it was left empty. */
function wholeNumber(text: string): number | null {
  const value = Number.parseInt(text.trim(), 10)
  return Number.isFinite(value) && value >= 0 ? value : null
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
  /** The Cheetah whose FLOWER check is open, and how much of it is ticked and not logged. */
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [ticked, setTicked] = useState(0)

  const [formData, setFormData] = useState<CheetahFormState>(blankCheetahForm)
  /** The form as it opened, to know whether closing would lose something. */
  const [openedForm, setOpenedForm] = useState<CheetahFormState>(blankCheetahForm)

  const tangoAccess = useUnitAccess('tango')

  // A failed server read seeds nothing (not a fresh empty fleet), so the
  // client fetches and an error shows instead of "No Cheetahs".
  const cheetahsQuery = useQuery({
    queryKey: ['cheetahs'],
    queryFn: async () => {
      const { data, error } = await supabase.from('cheetahs').select(`*, programs(name)`).order('call_sign').limit(100)
      if (error) throw error
      return data as any[]
    },
    initialData: initialCheetahsError ? undefined : initialCheetahs,
  })

  const cheetahs = cheetahsQuery.data ?? []
  const fleetKnown = cheetahsQuery.data !== undefined
  // A retired vehicle stays on the list but is not part of the working fleet.
  const inFleet = cheetahs.filter(cheetah => cheetah.status !== 'retired')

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

  const vehicleOf = (cheetah: Cheetah) => cheetah.call_sign || cheetah.registration_number
  const checking = cheetahs.find(cheetah => cheetah.id === checkingId) ?? null
  const startCheck = (id: string) => { setTicked(0); setCheckingId(id) }
  const inUse = cheetahs.filter(cheetah => cheetah.status === 'in_use').length
  const inMaintenance = cheetahs.filter(cheetah => cheetah.status === 'maintenance').length
  const uncheckedToday = flowerToday.data ? inFleet.filter(cheetah => !flowerToday.data[cheetah.id]).length : 0

  const fleet = (
    <Section
      title="Fleet"
      count={fleetKnown ? cheetahs.length : null}
      actions={uncheckedToday > 0 && <WarningText>{uncheckedToday} not checked today</WarningText>}
    >
      <ListState query={cheetahsQuery} isEmpty={cheetahs.length === 0} errorTitle="The fleet could not be loaded" empty={(
        <EmptyState title="No Cheetahs yet" description={canAdd ? 'Add the first one with the button at the top.' : 'Cheetahs added by the Tango team appear here.'} />
      )}>
        {flowerToday.isError && (
          <PanelNotice className="mb-3" onRetry={() => void flowerToday.refetch()} retrying={flowerToday.isFetching}>{flowerToday.data ? "Today's FLOWER checks could not be refreshed and may be out of date." : "Today's FLOWER checks could not be loaded, so they are not shown below."}</PanelNotice>
        )}
        <Rows>
          {cheetahs.map((cheetah) => {
            const log = flowerToday.data && cheetah.status !== 'retired' ? flowerToday.data[cheetah.id] ?? null : undefined
            return (
              <PanelRow key={cheetah.id} className="py-3 nav:flex nav:items-center nav:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <NumberPlate callSign={cheetah.call_sign || 'No call sign'} />
                    {/* Beside the plate, not in it: the plate never wraps, and a long registration was cut off on a small phone. */}
                    {(cheetah.registration_number || cheetah.reg_no) && <span className="min-w-0 break-words text-caption font-semibold tabular-nums">{cheetah.registration_number || cheetah.reg_no}</span>}
                    <Badge variant={cheetah.status === 'available' ? 'success' : cheetah.status === 'maintenance' ? 'warning' : cheetah.status === 'in_use' ? 'secondary' : 'outline'}>
                      {vehicleStatusLabel(cheetah.status)}
                    </Badge>
                  </div>
                  {/* Only the plate is required, so each line says what is on record. */}
                  {(cheetah.make || cheetah.model || cheetah.year) && <p className="mt-1.5 break-words text-row">{[cheetah.make, cheetah.model, cheetah.year].filter(Boolean).join(' ')}</p>}
                  {(cheetah.color || cheetah.capacity || cheetah.mileage != null) && (
                    <p className="mt-0.5 break-words text-caption text-muted-foreground">
                      {[cheetah.color, cheetah.capacity ? `${cheetah.capacity} passengers` : null, cheetah.mileage != null ? `${cheetah.mileage.toLocaleString()} mi` : null].filter(Boolean).join(', ')}
                    </p>
                  )}
                  {cheetah.programs?.name && <p className="mt-0.5 break-words text-caption text-muted-foreground">Programme: {cheetah.programs.name}</p>}
                  {cheetah.driver_name && (
                    <p className="flex flex-wrap items-center gap-x-3 text-caption text-muted-foreground">
                      <span className="min-w-0 break-words">{cheetah.default_driver_id ? 'Default driver' : 'Driver'}: {cheetah.driver_name}</span>
                      {cheetah.driver_phone && (
                        <a href={`tel:${cheetah.driver_phone}`} aria-label={`Call ${cheetah.driver_name}`} className="inline-flex min-h-11 items-center gap-1.5 font-semibold tabular-nums text-foreground underline underline-offset-4">
                          <Phone className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />{cheetah.driver_phone}
                        </a>
                      )}
                    </p>
                  )}
                  {/* The limit is the vehicle's age in miles (SOP TCNP.01.05), so a
                      service does not clear it: "Service Due" said the wrong thing. */}
                  {cheetah.mileage != null && cheetah.mileage >= 30000 && (
                    <WarningText className="mt-1">{cheetah.mileage >= 35000 ? 'Over the 35,000 mi limit' : 'Near the 35,000 mi limit'}</WarningText>
                  )}
                </div>
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 nav:mt-0 nav:justify-end">
                  {log === null && <WarningText>FLOWER not done today</WarningText>}
                  {log && <Badge variant={log.all_passed ? 'success' : 'warning'} className="whitespace-normal">{`FLOWER ${log.all_passed ? 'all clear' : 'not all clear'} ${formatLagosTime(log.performed_at)}`}</Badge>}
                  <span className="ml-auto flex items-center gap-1 nav:ml-0">
                    {canRunFlower && (
                      <Button type="button" variant={log === null ? 'dark' : 'outline'} size="sm" aria-label={`FLOWER check for ${vehicleOf(cheetah)}`} onClick={() => startCheck(cheetah.id)}>
                        {log ? 'Check again' : 'Start check'}
                      </Button>
                    )}
                    {canManage && (
                      <>
                        <Button aria-label={`Edit ${vehicleOf(cheetah)}`} variant="ghost" size="icon" onClick={() => handleEdit(cheetah)}><Pencil aria-hidden="true" /></Button>
                        <Button aria-label={`Delete ${vehicleOf(cheetah)}`} variant="ghost" size="icon" onClick={() => handleDelete(cheetah)}><Trash2 aria-hidden="true" /></Button>
                      </>
                    )}
                  </span>
                </div>
              </PanelRow>
            )
          })}
        </Rows>
      </ListState>
    </Section>
  )

  return (
    <>
      <TangoOperations
        cheetahs={cheetahs}
        programs={programs}
        description={fleetKnown
          ? `Transport, ${inFleet.length} Cheetah${inFleet.length === 1 ? '' : 's'}, ${inUse} out${inMaintenance > 0 ? `, ${inMaintenance} in maintenance` : ''}`
          : 'Transport'}
        fleetCount={fleetKnown ? cheetahs.length : null}
        fleet={fleet}
        checks={flowerToday.data}
        onStartCheck={canRunFlower ? startCheck : undefined}
        actions={canAdd && (
          <Button onClick={openAdd}><Plus aria-hidden="true" />Add Cheetahs</Button>
        )}
        quick={canAdd && (
          <Button size="icon" aria-label="Add Cheetahs" onClick={openAdd}><Plus aria-hidden="true" /></Button>
        )}
        notices={(
          <>
            {cheetahsQuery.isError && !fleetKnown && (
              <PanelNotice role="alert" className="mb-4" onRetry={() => { void cheetahsQuery.refetch() }} retrying={cheetahsQuery.isFetching}>The fleet could not be loaded, so the names of Cheetahs are missing.</PanelNotice>
            )}
            {tangoAccess.loadFailed && !tangoAccess.isCommand && (
              <PanelNotice role="alert" className="mb-4" onRetry={() => void queryClient.invalidateQueries({ queryKey: ['unit-access'] })}>Your Tango access could not be checked. Everything is read only until it loads.</PanelNotice>
            )}
          </>
        )}
      />

      <Dialog open={checking !== null} onOpenChange={(open) => { if (!open) setCheckingId(null) }} dirty={ticked > 0}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{checking ? `Check ${vehicleOf(checking)}` : 'Check'}</DialogTitle>
            <DialogDescription>Do this before the car leaves.</DialogDescription>
          </DialogHeader>
          {checking && (
            <div className="mt-4 space-y-6">
              <FlowerChecklist flat onTicked={setTicked} cheetahId={checking.id} cheetahCallSign={vehicleOf(checking)} />
              <CheetahPrerequisites flat cheetahId={checking.id} cheetahCallSign={vehicleOf(checking)} />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Add: the Cheetahs already in the fleet first */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="max-w-2xl">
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
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingCheetah ? `Edit ${vehicleOf(editingCheetah)}` : 'Add a Cheetah'}</DialogTitle>
            <DialogDescription>
              {editingCheetah ? 'What you change here shows on every journey it is on.' : 'It gets the next free call sign.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <Field id="registration_number" label="Registration number" required>
              {control => <Input {...control} required placeholder="ABC-123-XY" value={formData.registration_number} onChange={(e) => setFormData({ ...formData, registration_number: e.target.value })} />}
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="make" label="Make">
                {control => <Input {...control} placeholder="Toyota" value={formData.make} onChange={(e) => setFormData({ ...formData, make: e.target.value })} />}
              </Field>
              <Field id="model" label="Model">
                {control => <Input {...control} placeholder="Land Cruiser" value={formData.model} onChange={(e) => setFormData({ ...formData, model: e.target.value })} />}
              </Field>
              <Field id="year" label="Year">
                {control => <Input {...control} type="number" inputMode="numeric" placeholder="2023" min="1990" max={new Date().getFullYear() + 1} value={formData.year} onChange={(e) => setFormData({ ...formData, year: e.target.value })} />}
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="color" label="Colour">
                {control => <Input {...control} placeholder="Black" value={formData.color} onChange={(e) => setFormData({ ...formData, color: e.target.value })} />}
              </Field>
              <Field id="capacity" label="Passengers">
                {control => <Input {...control} type="number" inputMode="numeric" placeholder="4" min="1" max="20" value={formData.capacity} onChange={(e) => setFormData({ ...formData, capacity: e.target.value })} />}
              </Field>
              <Field id="mileage" label="Mileage">
                {control => <Input {...control} type="number" min="0" placeholder="25000" inputMode="numeric" value={formData.mileage} onChange={(e) => setFormData({ ...formData, mileage: e.target.value })} />}
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="status" label="Status">
                {control => (
                  <select {...control} className={SELECT} value={formData.status} onChange={(e) => setFormData({ ...formData, status: e.target.value })}>
                    <option value="available">Available</option>
                    <option value="in_use">In use</option>
                    <option value="maintenance">Maintenance</option>
                    <option value="retired">Retired</option>
                  </select>
                )}
              </Field>
              <Field id="fuel_status" label="Fuel">
                {control => (
                  <select {...control} className={SELECT} value={formData.fuel_status} onChange={(e) => setFormData({ ...formData, fuel_status: e.target.value })}>
                    <option value="full">Full</option>
                    <option value="three_quarters">Three quarters</option>
                    <option value="half">Half</option>
                    <option value="quarter">A quarter</option>
                    <option value="empty">Empty</option>
                  </select>
                )}
              </Field>
            </div>

            <Field
              id="default_driver_id"
              label="Default driver"
              hint={rosterQuery.isError
                ? 'Drivers could not be loaded. You can save the vehicle and pick a driver later.'
                : editingCheetah && !editingCheetah.default_driver_id && editingCheetah.driver_name && !formData.default_driver_id
                  ? `Recorded as free text: ${editingCheetah.driver_name}${editingCheetah.driver_phone ? `, ${editingCheetah.driver_phone}` : ''}. Pick a driver to link this vehicle to the driver list.`
                  : 'Optional. Journeys allocated this Cheetah start with this driver. Drivers are managed in the Drivers tab.'}
            >
              {control => (
                <select {...control} className={SELECT} value={formData.default_driver_id} onChange={(e) => setFormData({ ...formData, default_driver_id: e.target.value })}>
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
              )}
            </Field>

            <Field id="program_id" label="Programme">
              {control => (
                <select {...control} className={SELECT} value={formData.program_id} onChange={(e) => setFormData({ ...formData, program_id: e.target.value })}>
                  <option value="">No programme</option>
                  {(tangoAccess.isProgrammeHop ? reuseProgrammes : formProgrammes).map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="last_maintenance" label="Last maintenance">
                {control => <DatePicker {...control} value={formData.last_maintenance} onChange={(value) => setFormData({ ...formData, last_maintenance: value })} placeholder="Choose a date" />}
              </Field>
              <Field id="next_maintenance" label="Next maintenance">
                {control => <DatePicker {...control} value={formData.next_maintenance} onChange={(value) => setFormData({ ...formData, next_maintenance: value })} placeholder="Choose a date" />}
              </Field>
            </div>

            <Field id="features" label="Features">
              {control => <Textarea {...control} placeholder="GPS, armoured, tinted windows" value={formData.features} onChange={(e) => setFormData({ ...formData, features: e.target.value })} />}
            </Field>

            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveMutation.isPending}>
                {editingCheetah ? 'Save Cheetah' : 'Add Cheetah'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
