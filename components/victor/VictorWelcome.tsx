"use client"

import { useState, type FormEvent } from "react"
import { Plus, Trash2, UserPlus } from "lucide-react"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { UserFacingError } from "@/lib/notify"
import { formatLagosDateTime } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { DateTimePicker } from "@/components/ui/date-time-picker"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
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

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(20rem,0.7fr)]">
      <Card>
        <CardHeader><CardTitle className="text-base">Welcome parties</CardTitle><CardDescription className="text-caption">The officers who meet a Papa, or everyone arriving at a set time.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {canManage && (
            <form onSubmit={createParty} className="grid gap-3 rounded-xl border bg-muted/10 p-3 sm:grid-cols-2">
              <Field label="Party name" required>{(control) => <Input {...control} required value={partyForm.label} onChange={(e) => setPartyForm({ ...partyForm, label: e.target.value })} placeholder="Evening welcome" />}</Field>
              <Field label="Welcoming" error={papasQuery.isError && !papasQuery.data ? "The Papas could not be loaded." : undefined}>{(control) => (
                <Select value={partyForm.papaId} onValueChange={(value) => setPartyForm({ ...partyForm, papaId: value })}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Everyone arriving</SelectItem>{papas.map((item) => <SelectItem key={item.id} value={item.id}>{item.full_name}</SelectItem>)}</SelectContent></Select>
              )}</Field>
              <Field label="Starts" required>{(control) => <DateTimePicker {...control} value={partyForm.startsAt} onChange={(value) => setPartyForm((current) => ({ ...current, startsAt: value }))} />}</Field>
              <Field label="Ends" error={partyTimeError}>{(control) => <DateTimePicker {...control} value={partyForm.endsAt} onChange={(value) => setPartyForm((current) => ({ ...current, endsAt: value }))} />}</Field>
              <Field label="Notes" className="sm:col-span-2">{(control) => <Textarea {...control} value={partyForm.notes} onChange={(e) => setPartyForm({ ...partyForm, notes: e.target.value })} className="min-h-16" />}</Field>
              <Button type="submit" size="sm" className="gap-1.5 sm:col-span-2" pending={isBusy("party:new")} disabled={Boolean(partyTimeError)}>{!isBusy("party:new") && <Plus className="h-3.5 w-3.5" aria-hidden="true" />}Create welcome party</Button>
            </form>
          )}
          <ListState query={partiesQuery} isEmpty={parties.length === 0} errorTitle="The welcome parties could not be loaded" empty={<div className="rounded-xl border border-dashed p-8 text-center text-caption text-muted-foreground">No welcome parties are scheduled.</div>}>
            <div className="space-y-3">
              {parties.map((party) => {
                const members: Row[] = party.members ?? []
                return (
                  <div key={party.id} className="rounded-xl border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold">{party.label}</p>
                        <p className="mt-0.5 text-caption text-muted-foreground">{party.papa_id ? papas.find((item) => item.id === party.papa_id)?.full_name || "One Papa" : "Everyone arriving"} · {formatLagosDateTime(party.scheduled_start, "Time not set")}{party.scheduled_end ? ` to ${formatLagosDateTime(party.scheduled_end)}` : ""}</p>
                        {party.notes && <p className="mt-1 whitespace-pre-wrap break-words text-caption">{party.notes}</p>}
                      </div>
                      <Badge variant="secondary" className="text-caption">{party.status}</Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {members.length === 0 && <span className="text-caption text-muted-foreground">No members assigned</span>}
                      {members.map((member) => (
                        <Badge key={member.user_id} variant="outline" className="gap-1 text-caption">
                          {nameOf(member.user_id)}
                          {canManage && <button type="button" aria-label={`Remove ${nameOf(member.user_id)} from ${party.label}`} disabled={isBusy(`party-member:${party.id}:${member.user_id}`)} onClick={() => void removeMember(party, member.user_id)} className="-my-1 -mr-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:h-8 sm:w-8"><Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" /></button>}
                        </Badge>
                      ))}
                    </div>
                    {canManage && (
                      <div className="mt-3 flex gap-2">
                        <Select value={memberChoices[party.id] || ""} onValueChange={(value) => setMemberChoices((current) => ({ ...current, [party.id]: value }))}><SelectTrigger aria-label={`Officer to add to ${party.label}`} className="h-9 min-w-0 flex-1 text-caption"><SelectValue placeholder={officers.isError && !officers.data ? "Officers could not be loaded" : "Choose officer"} /></SelectTrigger><SelectContent>{(officers.data ?? []).filter((officer) => !members.some((member) => member.user_id === officer.id)).map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || "Unnamed officer"}</SelectItem>)}</SelectContent></Select>
                        <Button type="button" size="sm" variant="outline" className="h-9 gap-1 text-caption" pending={isBusy(`party-member:${party.id}`)} disabled={!memberChoices[party.id]} onClick={() => void addMember(party)}>{!isBusy(`party-member:${party.id}`) && <UserPlus className="h-3 w-3" aria-hidden="true" />}Add</Button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </ListState>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Entourage</CardTitle><CardDescription className="text-caption">The people travelling with each Papa.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <ListState query={papasQuery} isEmpty={papas.length === 0} errorTitle="The Papas could not be loaded" empty={<p className="rounded-xl border border-dashed p-6 text-center text-caption text-muted-foreground">No Papas are on this programme yet.</p>}>
            {papa && (
              <div className="space-y-3">
                <Field label="Papa">{(control) => <Select value={papa.id} onValueChange={setChosenPapaId}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent>{papas.map((item) => <SelectItem key={item.id} value={item.id}>{item.full_name}</SelectItem>)}</SelectContent></Select>}</Field>
                {(papa.personal_assistants as Row[]).map((assistant, index) => (
                  <div key={`pa-${index}`} className="rounded-lg border bg-muted/10 p-2.5">
                    <div className="flex items-center justify-between"><p className="text-caption font-semibold">{assistant.name || "Unnamed PA"}</p><Badge variant="secondary" className="text-caption">From the Papa form</Badge></div>
                    <p className="text-caption text-muted-foreground">{assistant.role || "Personal assistant"}{assistant.phone ? <> · <a href={`tel:${assistant.phone}`} className="underline-offset-2 hover:underline">{assistant.phone}</a></> : ""}</p>
                  </div>
                ))}
                <ListState query={entourageQuery} isEmpty={(entourageQuery.data ?? []).length === 0} errorTitle="The entourage could not be loaded" empty={(papa.personal_assistants as Row[]).length === 0 ? <p className="text-caption text-muted-foreground">Nobody is listed with this Papa yet.</p> : null}>
                  <div className="space-y-2">
                    {(entourageQuery.data ?? []).map((member) => (
                      <div key={member.id} className="rounded-lg border p-2.5">
                        <div className="flex items-center justify-between gap-2"><p className="truncate text-caption font-semibold">{member.title ? `${member.title} ` : ""}{member.full_name}</p><Badge variant="outline" className="shrink-0 text-caption">{guestKind(member.category)}</Badge></div>
                        <p className="mt-0.5 truncate text-caption text-muted-foreground">{member.phone || member.email || member.notes || "No contact detail"}</p>
                      </div>
                    ))}
                  </div>
                </ListState>
                {canManage && (
                  <form onSubmit={addGuest} className="space-y-3 border-t pt-3">
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="They are">{(control) => <Select value={guestForm.category} onValueChange={(value) => setGuestForm({ ...guestForm, category: value })}><SelectTrigger {...control}><SelectValue /></SelectTrigger><SelectContent>{GUEST_KINDS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>}</Field>
                      <Field label="Title">{(control) => <Input {...control} value={guestForm.title} onChange={(e) => setGuestForm({ ...guestForm, title: e.target.value })} />}</Field>
                    </div>
                    <Field label="Full name" required>{(control) => <Input {...control} required value={guestForm.fullName} onChange={(e) => setGuestForm({ ...guestForm, fullName: e.target.value })} />}</Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Phone">{(control) => <Input {...control} type="tel" value={guestForm.phone} onChange={(e) => setGuestForm({ ...guestForm, phone: e.target.value })} />}</Field>
                      <Field label="Email">{(control) => <Input {...control} type="email" value={guestForm.email} onChange={(e) => setGuestForm({ ...guestForm, email: e.target.value })} />}</Field>
                    </div>
                    <Button type="submit" size="sm" variant="outline" className="w-full gap-1.5" pending={isBusy("entourage:new")}>{!isBusy("entourage:new") && <Plus className="h-3.5 w-3.5" aria-hidden="true" />}Add guest</Button>
                  </form>
                )}
              </div>
            )}
          </ListState>
        </CardContent>
      </Card>
    </div>
  )
}
