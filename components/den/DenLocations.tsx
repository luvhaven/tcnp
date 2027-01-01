"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Phone, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { ListState, type ListStateQuery } from "@/components/ui/list-state"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { initialsOf } from "@/components/den/DenTeam"
import { useDenTeam, type DenTeamMember } from "@/hooks/useDenTeam"
import { DEN_ACCESS_LABEL } from "@/lib/den"
import { notifyError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { todayInLagos } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { Choice, FormWindow, Notice, Pair } from "@/components/nests/parts"
import { Fact, Facts, Row, Rows, Section, SidePanel, WithSidePanel } from "@/components/route/PageParts"
import { useHoodAction } from "@/components/den/hood-action"
import { Field } from "@/components/ui/field"

export type DenProgram = { id: string; name: string; status: string | null }

type DenAssignment = {
  id: string
  user_id: string
  nest_id: string | null
  program_id: string | null
  is_active: boolean
  assigned_date: string
}

type Props = {
  densQuery: ListStateQuery & { data: any[] | undefined }
  programs: DenProgram[]
  selectedProgram: string // 'all' or a program id
  /** May add, edit and delete Den locations (nests of type 'den'). */
  canManage: boolean
  /**
   * May post officers to a Den for this programme (noscar_assignments). Its
   * policy differs from the locations one, so it is asked per programme.
   * Defaults to canManage.
   */
  canPostOfficersFor?: (programId: string | null) => boolean
  onOpenProfile: (member: DenTeamMember) => void
}

const EMPTY_FORM = { name: "", address: "", city: "", phone: "", email: "", rating: 5, amenities: "", program_id: "" }

/** Den lounges and the officers posted to each one. */
export default function DenLocations({ densQuery, programs, selectedProgram, canManage, canPostOfficersFor, onOpenProfile }: Props) {
  const postingAllowed = (programId: string | null | undefined) =>
    canPostOfficersFor ? canPostOfficersFor(programId ?? null) : canManage
  const canPost = (den: { program_id?: string | null }) => postingAllowed(den.program_id)
  const supabase = createClient()
  const confirm = useConfirm()
  const queryClient = useQueryClient()
  const { data: team } = useDenTeam()
  const dens = densQuery.data ?? []

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  // What the form opened with, to tell whether closing it would lose anything.
  const [openedForm, setOpenedForm] = useState(EMPTY_FORM)
  const formDirty = JSON.stringify(form) !== JSON.stringify(openedForm)
  const [openDen, setOpenDen] = useState<string | null>(null)
  const [assignTo, setAssignTo] = useState<any>(null)
  const [officerId, setOfficerId] = useState("")

  const assignmentsQuery = useQuery({
    queryKey: ["noscar_assignments", "den"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("noscar_assignments")
        .select("id, user_id, nest_id, program_id, is_active, assigned_date")
        // Den postings are stored under the legacy 'theatre' assignment type.
        .eq("assignment_type", "theatre")
        .order("assigned_date", { ascending: false })
      if (error) throw error
      return (data ?? []) as DenAssignment[]
    },
  })

  const assignments = assignmentsQuery.data ?? []

  const members = team?.members ?? []
  const memberById = new Map(members.map(member => [member.id, member]))

  const saveDen = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        rating: Number.isFinite(form.rating) ? form.rating : 5,
        amenities: form.amenities.trim() || null,
        type: "den",
        program_id: form.program_id || null,
      }
      if (editing) {
        await mustSave((supabase as any).from("nests").update(payload).eq("id", editing.id).select("id"))
      } else {
        const { error } = await (supabase as any).from("nests").insert([payload])
        if (error) throw error
      }
      return Boolean(editing)
    },
    onSuccess: (wasEdit) => {
      queryClient.invalidateQueries({ queryKey: ["nests"] })
      toast.success(wasEdit ? "Den location updated" : "Den location added")
      setDialogOpen(false)
      setEditing(null)
      setForm(EMPTY_FORM)
    },
    onError: (error) => notifyError(error, "Could not save this Den location"),
  })

  const deleteDen = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from("nests").delete().eq("id", id).select("id"))
    },
    onMutate: async (id) => {
      // This page's list, not ["nests"], which belongs to the Nests page.
      await queryClient.cancelQueries({ queryKey: ["nests", "den"] })
      const previous = queryClient.getQueryData<any[]>(["nests", "den"])
      queryClient.setQueryData<any[]>(["nests", "den"], old => old?.filter(nest => nest.id !== id))
      return { previous }
    },
    onSuccess: () => toast.success("Den location deleted"),
    onError: (error, _id, context) => {
      if (context?.previous) queryClient.setQueryData(["nests", "den"], context.previous)
      notifyError(error, "Could not delete this Den location")
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["nests"] }),
  })

  const assignOfficer = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).from("noscar_assignments").insert([{
        user_id: officerId,
        nest_id: assignTo.id,
        assignment_type: "theatre",
        program_id: assignTo.program_id,
        is_active: true,
        assigned_date: todayInLagos(),
      }])
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["noscar_assignments"] })
      toast.success("Officer assigned")
      setAssignTo(null)
      setOfficerId("")
    },
    onError: (error) => notifyError(error, "Could not assign this officer"),
  })

  const toggleAssignment = useMutation({
    mutationFn: async (assignment: DenAssignment) => {
      await mustSave((supabase as any)
        .from("noscar_assignments")
        .update({ is_active: !assignment.is_active })
        .eq("id", assignment.id)
        .select("id"))
      return !assignment.is_active
    },
    onSuccess: (isActive) => {
      queryClient.invalidateQueries({ queryKey: ["noscar_assignments"] })
      toast.success(isActive ? "Officer marked on duty" : "Officer marked off duty")
    },
    onError: (error) => notifyError(error, "Could not update this posting"),
  })

  const removeAssignment = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from("noscar_assignments").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["noscar_assignments"] })
      toast.success("Officer removed from this Den")
    },
    onError: (error) => notifyError(error, "Could not remove this officer"),
  })

  const openAdd = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setOpenedForm(EMPTY_FORM)
    setDialogOpen(true)
  }

  const openEdit = (den: any) => {
    setEditing(den)
    const values = {
      name: den.name ?? "",
      address: den.address ?? "",
      city: den.city ?? "",
      phone: den.phone ?? "",
      email: den.email ?? "",
      rating: den.rating ?? 5,
      amenities: den.amenities ?? "",
      program_id: den.program_id ?? "",
    }
    setForm(values)
    setOpenedForm(values)
    setDialogOpen(true)
  }

  const visibleDens = dens
    .filter(den => den.type === "den")
    .filter(den => selectedProgram === "all" || den.program_id === selectedProgram)

  const postedTo = (denId: string) => assignments.filter(assignment => assignment.nest_id === denId)
  const assignable = assignTo
    ? members.filter(member => !postedTo(assignTo.id).some(assignment => assignment.user_id === member.id))
    : []

  useHoodAction(canManage ? "Add Den" : null, openAdd)

  const programmeOf = (den: any) => programs.find(program => program.id === den.program_id)?.name
  const postedLine = (den: any) => {
    if (assignmentsQuery.data === undefined) return assignmentsQuery.isError ? "Officers could not be checked" : "Checking who is posted here"
    const count = postedTo(den.id).length
    return count === 0 ? <span className="font-semibold text-warning-text">No officer posted</span> : `${count} ${count === 1 ? "officer" : "officers"} posted`
  }

  const den = openDen ? visibleDens.find(row => row.id === openDen) : null
  const posted = den ? postedTo(den.id) : []

  const panel = den && (
    <SidePanel
      title={den.name}
      detail={den.city}
      onClose={() => setOpenDen(null)}
      actions={canManage && (
        <>
          <Button type="button" variant="outline" aria-label={`Edit ${den.name}`} onClick={() => openEdit(den)}>Edit</Button>
          <Button
            type="button" variant="destructive" aria-label={`Delete ${den.name}`}
            onClick={async () => {
              if (await confirm({
                title: `Delete ${den.name}?`,
                message: "The location and its officer postings will be removed. This cannot be undone.",
                confirmText: "Delete location",
                variant: "destructive",
              })) deleteDen.mutate(den.id)
            }}
          >
            Delete
          </Button>
        </>
      )}
    >
      <Facts>
        <Fact name="Programme">{programmeOf(den) ?? "No programme"}</Fact>
        {den.address && <Fact name="Address">{den.address}</Fact>}
        {den.phone && (
          <Fact name="Phone">
            <a href={`tel:${den.phone}`} aria-label={`Call ${den.name} on ${den.phone}`} className="-my-2 inline-flex min-h-11 items-center gap-2 tabular-nums underline underline-offset-4">
              <Phone className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />{den.phone}
            </a>
          </Fact>
        )}
      </Facts>
      <div className="mt-3 border-t border-border pt-3">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
          <h3 className="text-title-sm">Officers{assignmentsQuery.data && <span className="font-semibold tabular-nums text-muted-foreground"> {posted.length}</span>}</h3>
          {canPost(den) && <Button type="button" variant="outline" size="sm" aria-label={`Post an officer to ${den.name}`} onClick={() => { setAssignTo(den); setOfficerId("") }}><Plus aria-hidden="true" />Post officer</Button>}
        </div>
        {assignmentsQuery.data === undefined ? (
          assignmentsQuery.isError
            ? <Notice className="mt-1" retrying={assignmentsQuery.isFetching} onRetry={() => void assignmentsQuery.refetch()}>Could not check who is posted here.</Notice>
            : <p className="text-caption text-muted-foreground">Checking who is posted here</p>
        ) : posted.length === 0 ? (
          <p className="text-caption text-muted-foreground">No officer is posted here yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {posted.map(assignment => {
              const member = memberById.get(assignment.user_id)
              const name = member?.full_name ?? (team ? "Former Den officer" : "Officer")
              return (
                <li key={assignment.id} className="flex items-center gap-1 py-1">
                  <button
                    type="button"
                    disabled={!member}
                    onClick={() => member && onOpenProfile(member)}
                    className="flex min-h-[3.25rem] min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-offset-[-3px] disabled:cursor-default"
                  >
                    <Avatar>
                      {member?.photo_url && <AvatarImage src={member.photo_url} alt="" />}
                      <AvatarFallback>{initialsOf(member?.full_name)}</AvatarFallback>
                    </Avatar>
                    <span className="min-w-0">
                      <span className="block break-words text-row">{name}</span>
                      <span className="block text-caption text-muted-foreground">{assignment.is_active ? "On duty" : "Off duty"}</span>
                    </span>
                  </button>
                  {postingAllowed(assignment.program_id) && (
                    <>
                      <Switch
                        aria-label={`${member?.full_name ?? "Officer"} on duty`}
                        checked={assignment.is_active}
                        onCheckedChange={() => toggleAssignment.mutate(assignment)}
                      />
                      <Button
                        type="button" variant="ghost" size="icon" className="text-destructive-text"
                        aria-label={`Remove ${member?.full_name ?? "officer"} from ${den.name}`}
                        onClick={async () => {
                          if (await confirm({
                            title: "Remove this officer?",
                            message: `${member?.full_name ?? "This officer"} will no longer be posted to ${den.name}.`,
                            confirmText: "Remove",
                            variant: "destructive",
                          })) {
                            removeAssignment.mutate(assignment.id)
                          }
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </SidePanel>
  )

  return (
    <>
      <ListState
        query={densQuery}
        isEmpty={visibleDens.length === 0}
        errorTitle="The Dens did not load"
        empty={<EmptyState
          title={selectedProgram === "all" ? "No Dens yet" : "No Dens for this programme"}
          description={canManage ? "Add the lounge where guests will be hosted, then post officers to it." : undefined}
        />}
      >
        <WithSidePanel panel={panel || undefined}>
          <Section title="Dens" count={visibleDens.length}>
            <Rows>
              {visibleDens.map(row => (
                <Row
                  key={row.id}
                  title={row.name}
                  detail={<>
                    <span className="block">{[row.city, programmeOf(row)].filter(Boolean).join(", ")}</span>
                    <span className="mt-0.5 block">{postedLine(row)}</span>
                  </>}
                  selected={openDen === row.id}
                  onOpen={() => setOpenDen(row.id)}
                />
              ))}
            </Rows>
          </Section>
        </WithSidePanel>
      </ListState>

      <FormWindow
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        className="max-w-2xl"
        title={editing ? "Edit Den" : "Add a Den"}
        description={editing ? undefined : "A private lounge where guests are hosted."}
        dirty={formDirty}
        onSubmit={() => {
          if (!canManage) {
            toast.error("You are not authorised to manage Den locations")
            return
          }
          saveDen.mutate()
        }}
        pending={saveDen.isPending}
        submitLabel={editing ? "Save changes" : "Add Den"}
      >
        <Pair>
          <Field id="den-name" label="Name" required>{control => <Input {...control} required placeholder="Main Church Den" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} />}</Field>
          <Choice id="den-program" label="Programme" value={form.program_id} onChange={program_id => setForm({ ...form, program_id })} none="No programme" options={programs.map(program => ({ value: program.id, label: program.name }))} />
        </Pair>
        <Pair>
          <Field id="den-address" label="Address" required>{control => <Input {...control} required placeholder="1 Aguiyi Ironsi Street" value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} />}</Field>
          <Field id="den-city" label="City" required>{control => <Input {...control} required placeholder="Abuja" value={form.city} onChange={event => setForm({ ...form, city: event.target.value })} />}</Field>
        </Pair>
        <Pair>
          <Field id="den-phone" label="Phone">{control => <Input {...control} type="tel" placeholder="+234 800 000 0000" value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} />}</Field>
          <Field id="den-email" label="Email">{control => <Input {...control} type="email" placeholder="info@den.com" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />}</Field>
        </Pair>
        <Field id="den-rating" label="Rating, 1 to 5">{control => <Input {...control} type="number" inputMode="numeric" min="1" max="5" value={form.rating} onChange={event => setForm({ ...form, rating: parseInt(event.target.value, 10) })} />}</Field>
        <Field id="den-amenities" label="Amenities" hint="Put a comma between them.">{control => <Textarea {...control} placeholder="Sound system, seating, refreshments" value={form.amenities} onChange={event => setForm({ ...form, amenities: event.target.value })} />}</Field>
      </FormWindow>

      <FormWindow
        open={Boolean(assignTo)}
        onClose={() => setAssignTo(null)}
        title={`Post an officer to ${assignTo?.name ?? "this Den"}`}
        description="Any officer serving in November (Den) can be posted here."
        onSubmit={() => {
          if (!officerId) {
            toast.error("Please select an officer")
            return
          }
          assignOfficer.mutate()
        }}
        pending={assignOfficer.isPending}
        disabled={!officerId}
        submitLabel="Post officer"
      >
        {assignable.length === 0 ? (
          <p className="text-body text-muted-foreground">{team ? "Every Den officer is already posted here." : "The Den team has not loaded. Close this and try again."}</p>
        ) : (
          <Choice id="den-assign-officer" label="Officer" required value={officerId} onChange={setOfficerId} placeholder="Choose an officer" options={assignable.map(member => ({ value: member.id, label: `${member.full_name ?? member.email}, ${DEN_ACCESS_LABEL[member.level]}` }))} />
        )}
      </FormWindow>
    </>
  )
}
