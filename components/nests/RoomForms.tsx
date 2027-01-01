"use client"

import { Choice, FormWindow, Pair } from "@/components/nests/parts"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { PHOTO_INPUT_ACCEPT } from "@/lib/security/upload-validation"

/* The five windows of the Nest's rooms. What is typed and what is sent stay in RoomOperations. */

export const BLANK_ROOM = { nest_id: "", room_number: "", name: "", room_type: "suite", floor: "", notes: "" }
export const BLANK_STAY = { room_id: "", papa_id: "", program_id: "", planned_check_in: "", planned_check_out: "", special_requests: "", guest_names: "" }
export const BLANK_INSPECTION = { room_id: "", stay_id: "", assigned_to: "", due_at: "", notes: "" }
export const BLANK_ITEM = { room_id: "", stay_id: "", item_name: "", quantity: 1, category: "gift", notes: "" }
export const BLANK_ISSUE = { room_id: "", stay_id: "", title: "", description: "", severity: "medium", assigned_to: "", next_use_blocked: false }

type Option = { value: string; label: string }
type FormProps<Values> = {
  open: boolean
  onClose: () => void
  values: Values
  set: (change: Partial<Values>) => void
  onSubmit: () => void
  pending: boolean
}

/** True once anything differs from the empty form. The programme is filled in by the page, not by the officer. */
const typed = (values: object, blank: object) => {
  const plain = (form: object) => JSON.stringify({ ...form, program_id: "" })
  return plain(values) !== plain({ ...blank })
}

export function RoomWindow({ nests, values, set, ...form }: FormProps<typeof BLANK_ROOM> & { nests: Option[] }) {
  return (
    <FormWindow {...form} title="Add a room" description="A new room starts as Preparing. An inspection that passes makes it ready." submitLabel="Add room" dirty={typed(values, BLANK_ROOM)}>
      <Choice label="Hotel" required value={values.nest_id} onChange={nest_id => set({ nest_id })} options={nests} placeholder="Choose a hotel" />
      <Pair>
        <Field label="Room number" required>{control => <Input {...control} required value={values.room_number} onChange={event => set({ room_number: event.target.value })} placeholder="1204" />}</Field>
        <Field label="Floor">{control => <Input {...control} value={values.floor} onChange={event => set({ floor: event.target.value })} />}</Field>
      </Pair>
      <Pair>
        <Field label="Name">{control => <Input {...control} value={values.name} onChange={event => set({ name: event.target.value })} placeholder="Executive suite" />}</Field>
        <Choice label="Type" value={values.room_type} onChange={room_type => set({ room_type })} options={[{ value: "suite", label: "Suite" }, { value: "standard", label: "Standard" }, { value: "apartment", label: "Apartment" }]} />
      </Pair>
    </FormWindow>
  )
}

export function StayWindow({ rooms, papas, notice, values, set, ...form }: FormProps<typeof BLANK_STAY> & { rooms: Option[]; papas: Option[]; notice?: React.ReactNode }) {
  return (
    <FormWindow {...form} className="max-w-2xl" title="Assign a room" description="The Papa is the main guest. Add everyone who shares the room." submitLabel="Assign room" dirty={typed(values, BLANK_STAY)}>
      {notice}
      <Pair>
        <Choice label="Papa" required value={values.papa_id} onChange={papa_id => set({ papa_id })} options={papas} placeholder="Choose a Papa" />
        <Choice label="Room" required value={values.room_id} onChange={room_id => set({ room_id })} options={rooms} placeholder="Choose a room" hint="Blocked rooms are left out." />
      </Pair>
      <Pair>
        <Field label="Planned check-in" required>{control => <Input {...control} type="datetime-local" required value={values.planned_check_in} onChange={event => set({ planned_check_in: event.target.value })} />}</Field>
        <Field label="Planned check-out" required>{control => <Input {...control} type="datetime-local" required value={values.planned_check_out} onChange={event => set({ planned_check_out: event.target.value })} />}</Field>
      </Pair>
      <Pair>
        <Field label="Others sharing the room" hint="One full name on each line.">{control => <Textarea {...control} rows={3} value={values.guest_names} onChange={event => set({ guest_names: event.target.value })} />}</Field>
        <Field label="Special requests">{control => <Textarea {...control} rows={3} value={values.special_requests} onChange={event => set({ special_requests: event.target.value })} />}</Field>
      </Pair>
    </FormWindow>
  )
}

export function AssignInspectionWindow({ rooms, stays, people, notice, values, set, ...form }: FormProps<typeof BLANK_INSPECTION> & { rooms: Option[]; stays: Option[]; people: Option[]; notice?: React.ReactNode }) {
  return (
    <FormWindow {...form} title="Assign an inspection" description="The officer answers six checks in the room." submitLabel="Assign inspection" dirty={typed(values, BLANK_INSPECTION)}>
      {notice}
      <Choice label="Room" required value={values.room_id} onChange={room_id => set({ room_id, stay_id: "" })} options={rooms} placeholder="Choose a room" />
      <Choice label="For which stay" value={values.stay_id} onChange={stay_id => set({ stay_id })} options={stays} none="General room inspection" />
      <Choice label="Officer" required value={values.assigned_to} onChange={assigned_to => set({ assigned_to })} options={people} placeholder="Choose an officer" />
      <Field label="Due" required>{control => <Input {...control} type="datetime-local" required value={values.due_at} onChange={event => set({ due_at: event.target.value })} />}</Field>
    </FormWindow>
  )
}

export const ITEM_CATEGORIES: Option[] = [
  { value: "gift", label: "Gift" }, { value: "amenity", label: "Amenity" }, { value: "food", label: "Food" },
  { value: "welcome_note", label: "Welcome note" }, { value: "equipment", label: "Equipment" },
]

export function ItemWindow({ rooms, photo, onPhoto, photoInputKey, values, set, ...form }: FormProps<typeof BLANK_ITEM> & { rooms: Option[]; photo: File | null; onPhoto: (file: File | null) => void; photoInputKey: number }) {
  return (
    <FormWindow {...form} title="Add a gift or item" description="Its photo stays private to the Nest." submitLabel="Save item" dirty={photo !== null || typed(values, BLANK_ITEM)}>
      <Choice label="Room" required value={values.room_id} onChange={room_id => set({ room_id, stay_id: "" })} options={rooms} placeholder="Choose a room" />
      <Field label="Item" required>{control => <Input {...control} required value={values.item_name} onChange={event => set({ item_name: event.target.value })} placeholder="Welcome hamper" />}</Field>
      <Pair>
        <Choice label="Category" value={values.category} onChange={category => set({ category })} options={ITEM_CATEGORIES} />
        <Field label="How many">{control => <Input {...control} type="number" inputMode="numeric" min={1} value={values.quantity} onChange={event => set({ quantity: Math.max(1, Number(event.target.value)) })} />}</Field>
      </Pair>
      <Field label="Photo">{control => <Input {...control} key={photoInputKey} type="file" accept={PHOTO_INPUT_ACCEPT} onChange={event => onPhoto(event.target.files?.[0] || null)} />}</Field>
    </FormWindow>
  )
}

export function IssueWindow({ rooms, people, notice, values, set, ...form }: FormProps<typeof BLANK_ISSUE> & { rooms: Option[]; people: Option[]; notice?: React.ReactNode }) {
  return (
    <FormWindow {...form} title="Report a room issue" submitLabel="Report issue" dirty={typed(values, BLANK_ISSUE)}>
      {notice}
      <Choice label="Room" required value={values.room_id} onChange={room_id => set({ room_id, stay_id: "" })} options={rooms} placeholder="Choose a room" />
      <Field label="What is wrong" required>{control => <Input {...control} required value={values.title} onChange={event => set({ title: event.target.value })} placeholder="Air conditioning fault" />}</Field>
      <Field label="Details" required>{control => <Textarea {...control} required rows={3} value={values.description} onChange={event => set({ description: event.target.value })} />}</Field>
      <Pair>
        <Choice label="Severity" value={values.severity} onChange={severity => set({ severity })} options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "critical", label: "Critical" }]} />
        <Choice label="Who puts it right" value={values.assigned_to} onChange={assigned_to => set({ assigned_to })} options={people} none="Nobody yet" />
      </Pair>
      <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-lg bg-muted px-3.5 py-2.5">
        <span className="min-w-0">
          <span className="block text-row">Close this room until it is put right</span>
          <span className="mt-0.5 block text-caption text-muted-foreground">For safety, hygiene or comfort faults the next guest must not meet.</span>
        </span>
        <Switch checked={values.next_use_blocked} onCheckedChange={next_use_blocked => set({ next_use_blocked })} />
      </label>
    </FormWindow>
  )
}
