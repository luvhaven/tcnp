'use client'

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { groupMembers, musicMinistersOf, type GroupMember } from '@/lib/music-ministers'

export type MusicMinistersInput = {
  /** The group being updated, or null for a programme that has none yet. */
  id: string | null
  program_id: string
  members: GroupMember[]
  notes: string
}

type Group = { id: string; full_name: string; program_id?: string | null; personal_assistants?: unknown; additional_notes?: string | null }

const SELECT = 'flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60 sm:h-10 sm:text-sm'

/**
 * The short form for a programme's Music Ministers: who is in the group, and
 * nothing a single Papa would be asked. A programme has one group, so choosing
 * a programme that already has it opens that one.
 */
export default function MusicMinistersForm({ group, papas, programs, pending, onSubmit, onCancel }: {
  /** The group opened for editing; its programme is then fixed. */
  group?: Group | null
  papas: Group[]
  programs: Array<{ id: string; name: string }>
  pending: boolean
  onSubmit: (input: MusicMinistersInput) => void
  onCancel: () => void
}) {
  const [programId, setProgramId] = useState(group?.program_id ?? '')
  const existing = group ?? musicMinistersOf(papas, programId) ?? null

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="music-program">Program *</Label>
        <select id="music-program" className={SELECT} value={programId} disabled={pending || Boolean(group?.program_id)} onChange={(event) => setProgramId(event.target.value)}>
          <option value="">Select program</option>
          {programs.map((program) => <option key={program.id} value={program.id}>{program.name}</option>)}
        </select>
        {!group && existing && (
          <p className="text-sm text-muted-foreground" role="status">This program already has its Music Ministers group. Your changes update it.</p>
        )}
      </div>
      {programId && (
        // Each programme starts from its own list.
        <GroupDetails key={existing?.id ?? programId} group={existing} pending={pending} onCancel={onCancel}
          onSave={(members, notes) => onSubmit({ id: existing?.id ?? null, program_id: programId, members, notes })} />
      )}
    </div>
  )
}

function GroupDetails({ group, pending, onSave, onCancel }: {
  group: Group | null
  pending: boolean
  onSave: (members: GroupMember[], notes: string) => void
  onCancel: () => void
}) {
  const [members, setMembers] = useState<GroupMember[]>(() => {
    const saved = groupMembers(group?.personal_assistants)
    return saved.length ? saved : [{ name: '', role: '', phone: '' }]
  })
  const [notes, setNotes] = useState(group?.additional_notes ?? '')
  const change = (index: number, field: keyof GroupMember, value: string) =>
    setMembers((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)))
  // A phone number or instrument with no name would be dropped without a word.
  const unnamed = members.some((member) => !member.name.trim() && (member.role.trim() || member.phone.trim()))

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!pending && !unnamed) onSave(groupMembers(members), notes.trim())
      }}
    >
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Who is in the group</legend>
        <p className="text-sm text-muted-foreground">Optional. You can add names later, and each journey&apos;s notes say who travels on it.</p>
        {members.map((member, index) => (
          <div key={index} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-center sm:border-0 sm:p-0">
            <Input aria-label={`Name of music minister ${index + 1}`} placeholder="Name" maxLength={120} value={member.name} onChange={(event) => change(index, 'name', event.target.value)} />
            <Input aria-label={`Role of music minister ${index + 1}`} placeholder="Role, e.g. Lead vocals" maxLength={120} value={member.role} onChange={(event) => change(index, 'role', event.target.value)} />
            <Input aria-label={`Phone of music minister ${index + 1}`} placeholder="Phone" type="tel" maxLength={40} value={member.phone} onChange={(event) => change(index, 'phone', event.target.value)} />
            <Button type="button" variant="ghost" size="icon" className="h-11 w-11 justify-self-end sm:h-10 sm:w-10" aria-label={`Remove music minister ${index + 1}`} onClick={() => setMembers((rows) => rows.filter((_, i) => i !== index))}>
              <X className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        ))}
        {unnamed && <p className="text-sm text-destructive" role="alert">Give each person a name, or remove the row.</p>}
        <Button type="button" variant="outline" className="min-h-11 gap-1.5 sm:min-h-9" onClick={() => setMembers((rows) => [...rows, { name: '', role: '', phone: '' }])}>
          <Plus className="h-4 w-4" aria-hidden />Add a person
        </Button>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor="music-notes">Notes</Label>
        <Textarea id="music-notes" rows={3} maxLength={2000} placeholder="Instruments, equipment, anything the team should know" value={notes} onChange={(event) => setNotes(event.target.value)} />
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={onCancel} disabled={pending}>Cancel</Button>
        <Button type="submit" className="min-h-11 sm:min-h-9" pending={pending} disabled={unnamed}>{group ? 'Save group' : 'Create group'}</Button>
      </div>
    </form>
  )
}
