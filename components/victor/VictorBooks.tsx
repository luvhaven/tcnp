"use client"

import { useState, type FormEvent } from "react"
import { UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Rows, Section } from "@/components/route/PageParts"
import { PanelRow } from "@/components/units/panel-parts"
import type { VictorSectionProps } from "@/components/victor/VictorPosts"
import { bookTotals, useVictorBooks, useVictorPapas, victorOpsKeys, type Row } from "@/components/victor/victor-ops-data"

const BLANK_BOOK = { papaId: "", title: "", isbn: "", quantity: "", unitPrice: "", currency: "NGN" }

function money(value: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currency || "NGN" }).format(value)
  } catch {
    return `${currency || "NGN"} ${value.toLocaleString()}`
  }
}

export default function VictorBooks({ venue, canManage, currentUserId, action, isBusy }: VictorSectionProps) {
  const db = createClient() as any
  const booksQuery = useVictorBooks(venue.program_id)
  const papasQuery = useVictorPapas(venue.program_id)
  const batches = booksQuery.data ?? []
  const papas = papasQuery.data ?? []
  const [bookForm, setBookForm] = useState(BLANK_BOOK)
  const [copies, setCopies] = useState<Record<string, string>>({})
  const papaId = papas.some((papa) => papa.id === bookForm.papaId) ? bookForm.papaId : ""
  const refresh = [victorOpsKeys.books(venue.program_id)]

  const createBatch = (event: FormEvent) => {
    event.preventDefault()
    void action("book:new", "Book consignment recorded.", async () => {
      const quantity = Number(bookForm.quantity)
      const unitPrice = Number(bookForm.unitPrice)
      if (!papaId) throw new UserFacingError("Choose the Papa these books belong to.")
      if (!bookForm.title.trim() || !Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new UserFacingError("Enter a title, a whole number of copies and the price of one copy.")
      }
      const { error } = await db.from("papa_book_batches").insert({
        papa_id: papaId,
        program_id: venue.program_id,
        title: bookForm.title.trim(),
        isbn: bookForm.isbn.trim() || null,
        quantity_received: quantity,
        unit_price: unitPrice,
        currency: bookForm.currency.trim().toUpperCase() || "NGN",
        created_by: currentUserId,
      })
      if (error) throw error
      setBookForm((current) => ({ ...BLANK_BOOK, papaId: current.papaId, currency: current.currency }))
    }, refresh)
  }

  const recordMovement = (batch: Row, kind: "sale" | "return_to_papa") => action(`movement:${batch.id}`, kind === "sale" ? "Book sale recorded." : "Unsold copies returned to the Papa.", async () => {
    const quantity = Number(copies[batch.id])
    const { remaining } = bookTotals(batch)
    if (!Number.isInteger(quantity) || quantity <= 0) throw new UserFacingError("Enter how many copies, as a whole number.")
    if (quantity > remaining) throw new UserFacingError(`Only ${remaining} ${remaining === 1 ? "copy is" : "copies are"} left.`)
    const { error } = await db.from("papa_book_movements").insert({
      batch_id: batch.id,
      movement_type: kind,
      quantity,
      amount: kind === "sale" ? quantity * Number(batch.unit_price || 0) : 0,
      notes: kind === "sale" ? "Victor sale" : "Unsold stock returned to Papa",
      created_by: currentUserId,
    })
    if (error) throw error
    setCopies((current) => ({ ...current, [batch.id]: "" }))
  }, refresh)

  return (
    <>
      <Section title="Papa book consignments" count={booksQuery.data ? batches.length : null}>
        <p className="-mt-1 mb-3 px-2 text-caption text-muted-foreground nav:px-0">All of the sales money goes to the Papa. A recorded sale or return cannot be edited.</p>
        <ListState query={booksQuery} isEmpty={batches.length === 0} errorTitle="The book consignments could not be loaded" empty={<EmptyState title="No books recorded yet" description="What each Papa brought, what has sold and what they are owed is listed here." />}>
          <Rows>
            {batches.map((batch) => {
              const totals = bookTotals(batch)
              const saving = isBusy(`movement:${batch.id}`)
              return (
                <PanelRow key={batch.id} className="py-3">
                  <p className="break-words text-row">{batch.title}</p>
                  <p className="mt-0.5 break-words text-caption text-muted-foreground">For {papas.find((papa) => papa.id === batch.papa_id)?.full_name || "a Papa"}, {money(Number(batch.unit_price || 0), batch.currency)} a copy</p>
                  <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-caption">
                    {([["Received", Number(batch.quantity_received || 0)], ["Sold", totals.sold], ["Left", totals.remaining], ...(totals.returnedToPapa > 0 ? [["Returned", totals.returnedToPapa]] : []), ["Owed to the Papa", money(totals.payout, batch.currency)]] as [string, number | string][]).map(([name, value]) => (
                      <div key={name}><dt className="text-muted-foreground">{name}</dt><dd className="text-row tabular-nums">{value}</dd></div>
                    ))}
                  </dl>
                  {canManage && (
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <Field label="Copies" className="w-24">{(control) => <Input {...control} type="number" inputMode="numeric" min="1" step="1" value={copies[batch.id] || ""} disabled={saving} onChange={(e) => setCopies((current) => ({ ...current, [batch.id]: e.target.value }))} />}</Field>
                      <Button type="button" variant="dark" pending={saving} aria-label={`Record sale of ${batch.title}`} onClick={() => void recordMovement(batch, "sale")}>Record sale</Button>
                      <Button type="button" variant="outline" disabled={saving} aria-label={`Return to Papa: ${batch.title}`} onClick={() => void recordMovement(batch, "return_to_papa")}>Return to Papa</Button>
                    </div>
                  )}
                </PanelRow>
              )
            })}
          </Rows>
        </ListState>
      </Section>

      {canManage && (
        <Section title="Record a consignment">
          <form onSubmit={createBatch} className="rounded-xl bg-card p-4 [--sf:var(--card)]">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Papa" required error={papasQuery.isError && !papasQuery.data ? "The Papas could not be loaded." : undefined}>{(control) => <Select value={papaId} onValueChange={(value) => setBookForm({ ...bookForm, papaId: value })}><SelectTrigger {...control}><SelectValue placeholder="Choose a Papa" /></SelectTrigger><SelectContent>{papas.map((papa) => <SelectItem key={papa.id} value={papa.id}>{papa.full_name}</SelectItem>)}</SelectContent></Select>}</Field>
              <Field label="Book title" required>{(control) => <Input {...control} required value={bookForm.title} onChange={(e) => setBookForm({ ...bookForm, title: e.target.value })} />}</Field>
              <Field label="Copies received" required>{(control) => <Input {...control} required type="number" inputMode="numeric" min="1" step="1" value={bookForm.quantity} onChange={(e) => setBookForm({ ...bookForm, quantity: e.target.value })} />}</Field>
              <Field label="ISBN">{(control) => <Input {...control} value={bookForm.isbn} onChange={(e) => setBookForm({ ...bookForm, isbn: e.target.value })} />}</Field>
              <Field label="Price of one copy" required>{(control) => <Input {...control} required type="number" inputMode="decimal" min="0" step="0.01" value={bookForm.unitPrice} onChange={(e) => setBookForm({ ...bookForm, unitPrice: e.target.value })} />}</Field>
              <Field label="Currency" className="w-28">{(control) => <Input {...control} value={bookForm.currency} maxLength={3} autoCapitalize="characters" onChange={(e) => setBookForm({ ...bookForm, currency: e.target.value })} />}</Field>
            </div>
            <Button type="submit" variant="dark" className="mt-4 w-full sm:w-auto" pending={isBusy("book:new")}>Record consignment</Button>
          </form>
        </Section>
      )}
    </>
  )
}
