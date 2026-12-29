"use client"

import { useState, type FormEvent } from "react"
import { BookOpen, Plus } from "lucide-react"
import { UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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
    <Card>
      <CardHeader><CardTitle className="text-base">Papa book consignments</CardTitle><CardDescription className="text-xs">What each Papa brought, what has sold, and what they are owed. All of the sales money goes to the Papa. A recorded sale or return cannot be edited.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        {canManage && (
          <form onSubmit={createBatch} className="grid gap-3 rounded-xl border bg-muted/10 p-3 md:grid-cols-3">
            <Field label="Papa" required error={papasQuery.isError && !papasQuery.data ? "The Papas could not be loaded." : undefined}>{(control) => <Select value={papaId} onValueChange={(value) => setBookForm({ ...bookForm, papaId: value })}><SelectTrigger {...control}><SelectValue placeholder="Choose a Papa" /></SelectTrigger><SelectContent>{papas.map((papa) => <SelectItem key={papa.id} value={papa.id}>{papa.full_name}</SelectItem>)}</SelectContent></Select>}</Field>
            <Field label="Book title" required>{(control) => <Input {...control} required value={bookForm.title} onChange={(e) => setBookForm({ ...bookForm, title: e.target.value })} />}</Field>
            <Field label="ISBN">{(control) => <Input {...control} value={bookForm.isbn} onChange={(e) => setBookForm({ ...bookForm, isbn: e.target.value })} />}</Field>
            <Field label="Copies received" required>{(control) => <Input {...control} required type="number" inputMode="numeric" min="1" step="1" value={bookForm.quantity} onChange={(e) => setBookForm({ ...bookForm, quantity: e.target.value })} />}</Field>
            <div className="grid grid-cols-[1fr_5rem] gap-2">
              <Field label="Price of one copy" required>{(control) => <Input {...control} required type="number" inputMode="decimal" min="0" step="0.01" value={bookForm.unitPrice} onChange={(e) => setBookForm({ ...bookForm, unitPrice: e.target.value })} />}</Field>
              <Field label="Currency">{(control) => <Input {...control} value={bookForm.currency} maxLength={3} onChange={(e) => setBookForm({ ...bookForm, currency: e.target.value })} className="uppercase" />}</Field>
            </div>
            <div className="flex items-end"><Button type="submit" className="w-full gap-1.5" pending={isBusy("book:new")}>{!isBusy("book:new") && <Plus className="h-3.5 w-3.5" aria-hidden="true" />}Record consignment</Button></div>
          </form>
        )}
        <ListState query={booksQuery} isEmpty={batches.length === 0} errorTitle="The book consignments could not be loaded" empty={<div className="rounded-xl border border-dashed p-8 text-center text-xs text-muted-foreground"><BookOpen className="mx-auto mb-2 h-7 w-7 opacity-30" aria-hidden="true" />No book consignments recorded for this programme.</div>}>
          <div className="grid gap-3 lg:grid-cols-2">
            {batches.map((batch) => {
              const totals = bookTotals(batch)
              const saving = isBusy(`movement:${batch.id}`)
              return (
                <div key={batch.id} className="rounded-xl border p-3">
                  <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="break-words text-sm font-semibold">{batch.title}</p><p className="text-xs text-muted-foreground">For {papas.find((papa) => papa.id === batch.papa_id)?.full_name || "a Papa"} · {money(Number(batch.unit_price || 0), batch.currency)} a copy</p></div><Badge variant="outline" className="shrink-0 text-xs">{Number(batch.quantity_received || 0)} received</Badge></div>
                  <div className="mt-3 grid grid-cols-3 gap-2 large-text:grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))] text-center">
                    <div className="rounded-lg bg-muted/50 p-2"><p className="text-xs text-muted-foreground">Sold</p><p className="mt-1 text-lg font-bold tabular-nums">{totals.sold}</p></div>
                    <div className="rounded-lg bg-muted/50 p-2"><p className="text-xs text-muted-foreground">Remaining</p><p className="mt-1 text-lg font-bold tabular-nums">{totals.remaining}</p></div>
                    <div className="rounded-lg bg-success/10 p-2"><p className="text-xs text-success">Owed to Papa</p><p className="mt-1 text-sm font-bold tabular-nums text-success">{money(totals.payout, batch.currency)}</p></div>
                  </div>
                  {totals.returnedToPapa > 0 && <p className="mt-2 text-xs text-muted-foreground">{totals.returnedToPapa} returned to the Papa</p>}
                  {canManage && (
                    <div className="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_auto_auto]">
                      <Field label="Copies" className="col-span-2 sm:col-span-1">{(control) => <Input {...control} type="number" inputMode="numeric" min="1" step="1" value={copies[batch.id] || ""} disabled={saving} onChange={(e) => setCopies((current) => ({ ...current, [batch.id]: e.target.value }))} />}</Field>
                      <Button type="button" pending={saving} onClick={() => void recordMovement(batch, "sale")}>Record sale</Button>
                      <Button type="button" variant="outline" disabled={saving} onClick={() => void recordMovement(batch, "return_to_papa")}>Return to Papa</Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </ListState>
      </CardContent>
    </Card>
  )
}
