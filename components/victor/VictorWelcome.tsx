"use client"

import { useState, type FormEvent } from "react"
import { Phone, X } from "lucide-react"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { UserFacingError } from "@/lib/notify"
import { formatLagosDateTime } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { DateTimePicker } from "@/components/ui/date-time-picker"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelRow } from "@/components/units/panel-parts"
import type { VictorSectionProps } from "@/components/victor/VictorPosts"
import { endBeforeStart, useVictorEntourage, useVictorOfficers, useVictorPapas, useVictorParties, victorOpsKeys, type Row } from "@/components/victor/victor-ops-data"

const BLANK_PARTY = { papaId: "none", label: "", startsAt: "", endsAt: "", notes: "" }
const BLANK_GUEST = { category: "associate", title: "", fullName: "", phone: "", email: "" }
const GUEST_KINDS = [
  ["senior_minister", "Senior minister"], ["associate", "Associate"], ["personal_assistant", "Personal assistant"], ["family", "Family"], ["entourage", "Entourage"],
] as const
const guestKind = (value: string) => GUEST_KINDS.find(([key]) => key === value)?.[1] ?? value

export default function VictorWelcome({ venue, canManage, currentUserId, action, isBusy }: VictorSectionProps) {
  const db = createClient() as any
  const confirm = useConfirm()
  const partiesQuery = useVictorParties(venue.id)
  const papasQuery = useVictorPapas(venue.program_id)
  const officers = useVictorOfficers()
  const parties = partiesQuery.data ?? []
  const papas = papasQuery.data ?? []

  const [partyForm, setPartyForm] = useState(BLANK_PARTY)
  const [memberChoices, setMemberChoices] = useState<Record<string, string>>({})
  const [chosenPapaId, setChosenPapaId] = useState("")
  const [guestForm, setGuestForm] = useState(BLANK_GUEST)
  const partyTimeError = endBeforeStart(partyForm.startsAt, partyForm.endsAt)
  const papa = papas.find((item) => item.id === chosenPapaId) ?? papas[0]
  const entourageQuery = useVictorEntourage(papa?.id ?? "")

  const nameOf = (userId: string) => officers.data?.find((officer) => officer.id === userId)?.full_name || "An officer"

  const createParty = (event: FormEvent) => {
    event.preventDefault()
    void action("party:new", "Welcome party created.", async () => {
      if (!partyForm.label.trim() || !partyForm.startsAt) throw new UserFacingError("Give the welcome party a name and a start time.")
      if (partyTimeError) throw new UserFacingError(partyTimeError)
      const { error } = await db.from("welcome_parties").insert({
        program_venue_id: venue.id,
        papa_id: partyForm.papaId === "none" ? null : partyForm.papaId,
        label: partyForm.label.trim(),
        scheduled_start: partyForm.startsAt,
        scheduled_end: partyForm.endsAt || null,
        status: "planned",
        notes: partyForm.notes.trim() || null,
        created_by: currentUserId,
      })
      if (error) throw error
      setPartyForm(BLANK_PARTY)
    }, [victorOpsKeys.parties(venue.id)])
  }

  const addMember = (party: Row) => action(`party-member:${party.id}`, "Added to the welcome party.", async () => {
    const userId = memberChoices[party.id]
    if (!userId) throw new UserFacingError("Choose an officer first.")
    const { error } = await db.from("welcome_party_members").upsert({ party_id: party.id, user_id: userId, role: "member", assigned_by: currentUserId }, { onConflict: "party_id,user_id" })
    if (error) throw error
    setMemberChoices((current) => ({ ...current, [party.id]: "" }))
  }, [victorOpsKeys.parties(venue.id)])

  const removeMember = async (party: Row, userId: string) => {
    if (!await confirm({ title: "Remove from the welcome party?", message: `${nameOf(userId)} will be taken off ${party.label}.`, confirmText: "Remove", variant: "destructive" })) return
    await action(`party-member:${party.id}:${userId}`, "Removed from the welcome party.", async () => {
      await mustSave(db.from("welcome_party_members").delete().eq("party_id", party.id).eq("user_id", userId).select("user_id"))
    }, [victorOpsKeys.parties(venue.id)])
  }

  const addGuest = (event: FormEvent) => {
    event.preventDefault()
    void action("entourage:new", "Guest added to the Papa's entourage.", async () => {
      if (!papa || !guestForm.fullName.trim()) throw new UserFacingError("Choose a Papa and enter the guest's name.")
      const { error } = await db.from("papa_entourage_members").insert({
        papa_id: papa.id,
        category: guestForm.category,
        title: guestForm.title.trim() || null,
        full_name: guestForm.fullName.trim(),
        phone: guestForm.phone.trim() || null,
        email: guestForm.email.trim() || null,
        created_by: currentUserId,
      })
      if (error) throw error
      setGuestForm(BLANK_GUEST)
    }, papa ? [victorOpsKeys.entourage(papa.id)] : [])
  }

  const assistants: Row[] = papa?.personal_assistants ?? []
  const entourage = entourageQuery.data ?? []

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(20rem,0.7fr)]">
      <div className="min-w-0 space-y-6">
        <Section title="Welcome parties" count={partiesQuery.data ? parties.length : null}>
          <ListState query={partiesQuery} isEmpty={parties.length === 0} errorTitle="The welcome parties could not be loaded" empty={<EmptyState title="No welcome parties yet" description="The officers who meet a Papa, or everyone arriving at a set time, are listed here." />}>
            <Rows>
              {parties.map((party) => {
                const members: Row[] = party.members ?? []
                return (
                  <PanelRow key={party.id} className="py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-words text-row">{party.label}</p>
                        <p className="mt-0.5 break-words text-caption text-muted-foreground">{party.papa_id ? papas.find((item) => item.id === party.papa_id)?.full_name || "One Papa" : "Everyone arriving"}, {formatLagosDateTime(party.scheduled_start, "time not set")}{party.scheduled_end ? ` to ${formatLagosDateTime(party.scheduled_end)}` : ""}</p>
                      </div>
                      {party.status && <span className="shrink-0 text-caption font-semibold">{party.status.charAt(0).toUpperCase() + party.status.slice(1)}</span>}
                    </div>
                    {party.notes && <p className="mt-1 whitespace-pre-wrap break-words text-body">{party.notes}</p>}
                    {members.length === 0
                      ? <p className="mt-2 text-caption text-muted-foreground">No members assigned</p>
                      : (
                        <ul className="mt-2 flex flex-wrap gap-2" aria-label={`Officers in ${party.label}`}>
                          {members.map((member) => (
                            <li key={member.user_id} className={`inline-flex min-h-11 max-w-full items-center rounded-md bg-muted pl-3 text-caption font-semibold ${canManage ? "" : "pr-3"}`}>
                              <span className="min-w-0 break-words">{nameOf(member.user_id)}</span>
                              {canManage && <button type="button" aria-label={`Remove ${nameOf(member.user_id)} from ${party.label}`} disabled={isBusy(`party-member:${party.id}:${member.user_id}`)} onClick={() => void removeMember(party, member.user_id)} className="grid h-11 w-11 shrink-0 place-items-center rounded-md hover:bg-border disabled:opacity-50"><X className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" /></button>}
                            </li>
                          ))}
                        </ul>
                      )}
                    {canManage && (
                      <div className="mt-2 flex gap-2">
                        <div className="min-w-0 flex-1 sm:max-w-xs">
                          <Select value={memberChoices[party.id] || ""} onValueChange={(value) => setMemberChoices((current) => ({ ...current, [party.id]: value }))}><SelectTrigger aria-label={`Officer to add to ${party.label}`}><SelectValue placeholder={officers.isError && !officers.data ? "Officers could not be loaded" : "Choose an officer"} /></SelectTrigger><SelectContent>{(officers.data ?? []).filter((officer) => !members.some((member) => member.user_id === officer.id)).map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || "Unnamed officer"}</SelectItem>)}</SelectContent></Select>
                        </div>
                        <Button type="button" variant="outline" aria-label={`Add the officer to ${party.label}`} pending={isBusy(`party-member:${party.id}`)} disabled={!memberChoices[party.id]} onClick={() => void addMember(party)}>Add</Button>
                      </div>
                    )}
                  </PanelRow>
                )
              })}
            </Rows>
          </ListState>
        </Section>

        {canManage && (
          <Section title="Add a welcome party">
            <form onSubmit={createParty} className="rounded-xl bg-card p-4 [--sf:var(--card)]">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Party name" required>{(control) => <Input {...control} required value={partyForm.label} onChange={(e) => setPartyForm({ ...partyForm, label: e.target.value })} placeholder="Evening welcome" />}</Field>
                <Field label="Welcoming" error={papasQuery.isError && !papasQuery.data ? "The Papas could not be loaded." : undefined}>{(control) => (
                  <Select value={partyForm.papaId} onValueChange={(value) => setPartyForm({ ...partyForm, papaId: value })}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Everyone arriving</SelectItem>{papas.map((item) => <SelectItem key={item.id} value={item.id}>{item.full_name}</SelectItem>)}</SelectContent></Select>
                )}</Field>
                <Field label="Starts" required>{(control) => <DateTimePicker {...control} value={partyForm.startsAt} onChange={(value) => setPartyForm((current) => ({ ...current, startsAt: value }))} />}</Field>
                <Field label="Ends" error={partyTimeError}>{(control) => <DateTimePicker {...control} value={partyForm.endsAt} onChange={(value) => setPartyForm((current) => ({ ...current, endsAt: value }))} />}</Field>
                <Field label="Notes" className="sm:col-span-2">{(control) => <Textarea {...control} value={partyForm.notes} onChange={(e) => setPartyForm({ ...partyForm, notes: e.target.value })} className="min-h-16" />}</Field>
              </div>
              <Button type="submit" variant="dark" className="mt-4 w-full sm:w-auto" pending={isBusy("party:new")} disabled={Boolean(partyTimeError)}>Add welcome party</Button>
            </form>
          </Section>
        )}
      </div>

      <Section title="Entourage">
        <ListState query={papasQuery} isEmpty={papas.length === 0} errorTitle="The Papas could not be loaded" empty={<EmptyState title="No Papas on this programme yet" description="The people travelling with each Papa are listed here." />}>
          {papa && (
            <div className="space-y-4">
              <Select value={papa.id} onValueChange={setChosenPapaId}><SelectTrigger aria-label="Papa" className="bg-card"><SelectValue /></SelectTrigger><SelectContent>{papas.map((item) => <SelectItem key={item.id} value={item.id}>{item.full_name}</SelectItem>)}</SelectContent></Select>
              {assistants.length > 0 && (
                <Rows aria-label="Assistants from the Papa form">
                  {assistants.map((assistant, index) => (
                    <PanelRow key={`pa-${index}`} className="py-2.5">
                      <p className="break-words text-row">{assistant.name || "Unnamed PA"}</p>
                      <p className="mt-0.5 break-words text-caption text-muted-foreground">{assistant.role || "Personal assistant"}, from the Papa form</p>
                      {assistant.phone && <CallLink phone={assistant.phone} name={assistant.name || "the assistant"} />}
                    </PanelRow>
                  ))}
                </Rows>
              )}
              <ListState query={entourageQuery} isEmpty={entourage.length === 0} errorTitle="The entourage could not be loaded" empty={assistants.length === 0 ? <p className="px-2 text-body text-muted-foreground nav:px-0">Nobody is listed with this Papa yet.</p> : null}>
                <Rows aria-label="Entourage">
                  {entourage.map((member) => (
                    <PanelRow key={member.id} className="py-2.5">
                      <p className="break-words text-row">{member.title ? `${member.title} ` : ""}{member.full_name}</p>
                      <p className="mt-0.5 break-words text-caption text-muted-foreground">{[guestKind(member.category), member.email, member.notes, !member.phone && !member.email && !member.notes && "no contact detail"].filter(Boolean).join(", ")}</p>
                      {member.phone && <CallLink phone={member.phone} name={member.full_name} />}
                    </PanelRow>
                  ))}
                </Rows>
              </ListState>
              {canManage && (
                <form onSubmit={addGuest} aria-label="Add someone to the entourage" className="space-y-4 rounded-xl bg-card p-4 [--sf:var(--card)]">
                  <h3 className="text-title-sm">Add a guest</h3>
                  <Field label="Full name" required>{(control) => <Input {...control} required value={guestForm.fullName} onChange={(e) => setGuestForm({ ...guestForm, fullName: e.target.value })} />}</Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="They are">{(control) => <Select value={guestForm.category} onValueChange={(value) => setGuestForm({ ...guestForm, category: value })}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent>{GUEST_KINDS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>}</Field>
                    <Field label="Title">{(control) => <Input {...control} value={guestForm.title} onChange={(e) => setGuestForm({ ...guestForm, title: e.target.value })} />}</Field>
                    <Field label="Phone">{(control) => <Input {...control} type="tel" value={guestForm.phone} onChange={(e) => setGuestForm({ ...guestForm, phone: e.target.value })} />}</Field>
                    <Field label="Email">{(control) => <Input {...control} type="email" value={guestForm.email} onChange={(e) => setGuestForm({ ...guestForm, email: e.target.value })} />}</Field>
                  </div>
                  <Button type="submit" variant="dark" className="w-full" pending={isBusy("entourage:new")}>Add guest</Button>
                </form>
              )}
            </div>
          )}
        </ListState>
      </Section>
    </div>
  )
}

function CallLink({ phone, name }: { phone: string; name: string }) {
  return (
    <a href={`tel:${phone}`} aria-label={`Call ${name}, ${phone}`} className="inline-flex min-h-11 items-center gap-1.5 text-caption font-semibold tabular-nums underline underline-offset-4">
      <Phone className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />{phone}
    </a>
  )
}
