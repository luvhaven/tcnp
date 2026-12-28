"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { MoreHorizontal } from "lucide-react"
import { toast } from "sonner"
import DenBulkStock from "@/components/den/DenBulkStock"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { DEN_INVENTORY_KEY, STOCK_MOVEMENT_LABEL, availableStock, compareInventoryItems, formatQuantity, parseAmount, previewMovement, stockLevel, type DenInventoryItem, type StockMovementType } from "@/lib/den-inventory"
import { notifyError, UserFacingError } from "@/lib/notify"
import { mustSave } from "@/lib/save-check"
import { createClient } from "@/lib/supabase/client"
import { FormWindow, Pair, PanelRow } from "@/components/nests/parts"
import { Rows, Section } from "@/components/route/PageParts"
import { useHoodAction } from "@/components/den/hood-action"
import { Field } from "@/components/ui/field"

type Props = {
  selectedProgram: string // 'all' or a program id
  programName: string | null
  /** Head or platform admin: adds items, receives, counts and adjusts stock. */
  canManage: boolean
  /** Head, sub-lead or platform admin: reserves stock, records usage without a Programme. */
  canCoordinate: boolean
  /** A Den member: may record usage for a Programme they are on. */
  isMember: boolean
  currentUserId: string | null
}

type Reservation = { id: string; item_id: string; program_id: string; quantity: number }
type Movement = { id: string; movement_type: StockMovementType; change: number; balance_after: number; program_id: string | null; note: string | null; created_at: string; author: { full_name: string | null } | null; program: { name: string } | null }

const EMPTY_ITEM = { name: "", category: "", unit: "pcs", reorder_level: "", storage_location: "", notes: "" }
const MOVEMENT_COPY: Record<StockMovementType, { title: string; field: string; button: string }> = {
  use: { title: "Record usage", field: "How many were used?", button: "Record usage" },
  receive: { title: "Receive stock", field: "How many came in?", button: "Receive" },
  count: { title: "Stock count", field: "How many are on the shelf now?", button: "Save count" },
  adjust: { title: "Adjust stock", field: "Change (use a minus sign to remove)", button: "Adjust" },
}

/**
 * The Den's stock. Nobody types over a count: every change is recorded as a
 * movement — used, received, counted or adjusted — so the figure can always be
 * explained, and a count on the shelf doubles as the audit.
 */
export default function DenInventory({ selectedProgram, programName, canManage, canCoordinate, isMember, currentUserId }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const scoped = selectedProgram !== "all"
  const programId = scoped ? selectedProgram : null

  const [itemDialog, setItemDialog] = useState<{ editing: DenInventoryItem | null } | null>(null)
  const [itemForm, setItemForm] = useState(EMPTY_ITEM)
  const [move, setMove] = useState<{ item: DenInventoryItem; type: StockMovementType } | null>(null)
  const [moveForm, setMoveForm] = useState({ amount: "", note: "" })
  const [reserve, setReserve] = useState<{ item: DenInventoryItem; current: Reservation | null } | null>(null)
  const [reserveAmount, setReserveAmount] = useState("")
  const [historyOf, setHistoryOf] = useState<DenInventoryItem | null>(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: DEN_INVENTORY_KEY })

  const items = useQuery({
    queryKey: [...DEN_INVENTORY_KEY, "items"],
    queryFn: async () => {
      const [itemRows, reservationRows] = await Promise.all([
        db.from("den_inventory_items").select("id, name, category, unit, quantity, reorder_level, storage_location, notes, is_active").eq("is_active", true),
        db.from("den_inventory_reservations").select("id, item_id, program_id, quantity"),
      ])
      if (itemRows.error) throw itemRows.error
      if (reservationRows.error) throw reservationRows.error
      return {
        items: ((itemRows.data ?? []) as DenInventoryItem[]).sort(compareInventoryItems),
        reservations: (reservationRows.data ?? []) as Reservation[],
      }
    },
  })

  const history = useQuery({
    queryKey: [...DEN_INVENTORY_KEY, "history", historyOf?.id],
    enabled: Boolean(historyOf),
    queryFn: async () => {
      const { data, error } = await db.from("den_inventory_movements")
        .select("id, movement_type, change, balance_after, program_id, note, created_at, author:users!den_inventory_movements_created_by_fkey(full_name), program:programs(name)")
        .eq("item_id", historyOf!.id).order("created_at", { ascending: false }).limit(100)
      if (error) throw error
      return (data ?? []) as Movement[]
    },
  })

  const saveItem = useMutation({
    mutationFn: async () => {
      const reorder = itemForm.reorder_level.trim() ? parseAmount(itemForm.reorder_level, { allowZero: true }) : 0
      if (reorder == null) throw new UserFacingError("The reorder level must be a number.")
      const values = {
        name: itemForm.name.trim(),
        category: itemForm.category.trim() || null,
        unit: itemForm.unit.trim() || "pcs",
        reorder_level: reorder,
        storage_location: itemForm.storage_location.trim() || null,
        notes: itemForm.notes.trim() || null,
      }
      if (itemDialog?.editing) {
        const { data, error } = await db.from("den_inventory_items").update(values).eq("id", itemDialog.editing.id).select("id")
        if (error) throw error
        if (!data?.length) throw new UserFacingError("You are not allowed to change this item.")
      } else {
        const { error } = await db.from("den_inventory_items").insert([{ ...values, created_by: currentUserId }])
        if (error) throw error
      }
    },
    onSuccess: () => { refresh(); setItemDialog(null); toast.success(itemDialog?.editing ? "Item updated" : "Item added. Receive stock to set its count.") },
    onError: (error: any) => {
      if (error?.code === "23505") toast.error("An item with that name already exists")
      else notifyError(error, "Could not save this item")
    },
  })

  const retireItem = useMutation({
    mutationFn: async (item: DenInventoryItem) => {
      const { data, error } = await db.from("den_inventory_items").update({ is_active: false }).eq("id", item.id).select("id")
      if (error) throw error
      if (!data?.length) throw new UserFacingError("You are not allowed to retire this item.")
    },
    onSuccess: () => { refresh(); setItemDialog(null); toast.success("Item retired. Its history is kept.") },
    onError: (error) => notifyError(error, "Could not retire this item"),
  })

  const record = useMutation({
    mutationFn: async () => {
      if (!move) throw new UserFacingError("Nothing to record.")
      const amount = parseAmount(moveForm.amount, { allowNegative: move.type === "adjust", allowZero: move.type === "count" })
      if (amount == null) throw new UserFacingError("Enter a number with at most two decimal places.")
      const preview = previewMovement(move.item, move.type, amount)
      if (!preview.ok) throw new UserFacingError(preview.reason)
      const { data, error } = await db.rpc("den_record_stock", {
        target_item: move.item.id,
        movement: move.type,
        amount,
        target_program: move.type === "use" ? programId : null,
        movement_note: moveForm.note.trim() || null,
      })
      if (error) throw error
      return { item: move.item, after: Number(data) }
    },
    onSuccess: ({ item, after }) => {
      refresh()
      setMove(null)
      toast.success(`${item.name}: ${formatQuantity(after)} ${item.unit} in stock`)
    },
    onError: (error) => notifyError(error, "Could not record this"),
  })

  const saveReservation = useMutation({
    mutationFn: async () => {
      if (!reserve || !programId) throw new UserFacingError("Choose a programme first.")
      const amount = reserveAmount.trim() ? parseAmount(reserveAmount, { allowZero: true }) : 0
      if (amount == null) throw new UserFacingError("Enter a number.")
      if (amount === 0) {
        if (reserve.current) {
          await mustSave(db.from("den_inventory_reservations").delete().eq("id", reserve.current.id).select("id"))
        }
        return 0
      }
      const { error } = await db.from("den_inventory_reservations")
        .upsert([{ item_id: reserve.item.id, program_id: programId, quantity: amount, created_by: currentUserId }], { onConflict: "item_id,program_id" })
      if (error) throw error
      return amount
    },
    onSuccess: (amount) => { refresh(); setReserve(null); toast.success(amount === 0 ? "Reservation released" : "Stock reserved") },
    onError: (error) => notifyError(error, "Could not reserve this stock"),
  })

  const list = items.data?.items ?? []
  const reservations = items.data?.reservations ?? []
  const reservedFor = (itemId: string) => reservations.filter(row => row.item_id === itemId).reduce((sum, row) => sum + Number(row.quantity), 0)
  const reservationHere = (itemId: string) => reservations.find(row => row.item_id === itemId && row.program_id === programId) ?? null
  const low = list.filter(item => stockLevel(item) === "low").length
  const out = list.filter(item => stockLevel(item) === "out").length
  const known = items.data !== undefined
  // Usage is tied to a programme for members; coordinators may also record it without one.
  const canUse = canCoordinate || (isMember && scoped)

  const openItem = (item: DenInventoryItem | null) => {
    setItemForm(item
      ? { name: item.name, category: item.category ?? "", unit: item.unit, reorder_level: Number(item.reorder_level) ? formatQuantity(item.reorder_level) : "", storage_location: item.storage_location ?? "", notes: item.notes ?? "" }
      : EMPTY_ITEM)
    setItemDialog({ editing: item })
  }
  const askToRetire = async (item: DenInventoryItem) => {
    if (await confirm({
      title: `Retire ${item.name}?`,
      message: `It leaves the stock list${Number(item.quantity) > 0 ? `, with ${formatQuantity(item.quantity)} ${item.unit} still recorded` : ""}. Its history is kept.`,
      confirmText: "Retire item",
      // It is kept on record, so this is not a delete.
      variant: "dark",
    })) retireItem.mutate(item)
  }
  const openMove = (item: DenInventoryItem, type: StockMovementType) => { setMoveForm({ amount: "", note: "" }); setMove({ item, type }) }

  const typed = move ? parseAmount(moveForm.amount, { allowNegative: move.type === "adjust", allowZero: move.type === "count" }) : null
  const preview = move && typed != null ? previewMovement(move.item, move.type, typed) : null

  const standing = !known ? null : list.length === 0 ? null
    : [out > 0 && `${out} out of stock`, low > 0 && `${low} running low`].filter(Boolean).join(", ")
  // What is short comes first.
  const rank = { out: 0, low: 1 } as Record<string, number>
  const ordered = [...list].sort((a, b) => (rank[stockLevel(a)] ?? 2) - (rank[stockLevel(b)] ?? 2))
  useHoodAction(canManage ? "Add item" : null, () => openItem(null))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-2 nav:px-0">
        <div className="min-w-0 flex-1 basis-60 text-body">
          {standing !== null && <p className={standing ? "font-semibold text-warning-text" : "text-muted-foreground"}>{standing || "Nothing is running low."}</p>}
          <p className="text-muted-foreground">
            {canUse
              ? `Record what is used as it is used${programName ? `. It counts for ${programName}` : ""}.`
              : isMember ? "Choose a programme you are on to record usage." : "Stock held by November (Den)."}
          </p>
        </div>
        {canManage && <DenBulkStock currentUserId={currentUserId} existingNames={(items.data?.items ?? []).map(item => item.name)} />}
      </div>

      <Section title="Stock" count={known ? list.length : undefined}>
        <ListState
          query={items}
          isEmpty={list.length === 0}
          errorTitle="The stock did not load"
          empty={<EmptyState title="No stock items yet" description={canManage ? "Add what the Den keeps, then receive stock to set each count." : "The Team Lead adds stock items here."} />}
        >
          <Rows>
            {ordered.map(item => {
              const level = stockLevel(item)
              const reserved = reservedFor(item.id)
              const here = reservationHere(item.id)
              return (
                <PanelRow key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
                  <div className="min-w-0 flex-[1_1_12rem]">
                    <h3 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-row">
                      <span className="min-w-0 break-words">{item.name}</span>
                      {level === "out" && <Badge variant="warning">Out of stock</Badge>}
                      {level === "low" && <Badge variant="warning">Low</Badge>}
                    </h3>
                    <p className="mt-0.5 break-words text-caption text-muted-foreground">
                      {[
                        item.category, item.storage_location,
                        Number(item.reorder_level) > 0 && `reorder at ${formatQuantity(item.reorder_level)}`,
                        reserved > 0 && `${formatQuantity(reserved)} reserved, ${formatQuantity(availableStock(item, reserved))} free`,
                        here && `${formatQuantity(here.quantity)} for this programme`,
                      ].filter(Boolean).join(", ") || "No category"}
                    </p>
                  </div>
                  <p className="ml-auto shrink-0 text-right">
                    <span className="text-title font-extrabold tabular-nums">{formatQuantity(item.quantity)}</span>
                    <span className="ml-1 text-caption text-muted-foreground">{item.unit}</span>
                  </p>
                  {/* On a phone the actions take their own full-width row, sized for a thumb. */}
                  <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                    {canUse && <Button type="button" size="sm" variant="outline" className="flex-1 sm:flex-none" disabled={level === "out"} onClick={() => openMove(item, "use")}>Use</Button>}
                    {canManage && <Button type="button" size="sm" variant="outline" className="flex-1 sm:flex-none" onClick={() => openMove(item, "receive")}>Receive</Button>}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" aria-label={`More for ${item.name}`} size="icon" variant="ghost" className="ml-auto"><MoreHorizontal aria-hidden="true" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setHistoryOf(item)}>History</DropdownMenuItem>
                        {canCoordinate && scoped && (
                          <DropdownMenuItem onSelect={() => { setReserveAmount(here ? formatQuantity(here.quantity) : ""); setReserve({ item, current: here }) }}>
                            {here ? "Change reservation" : "Reserve for this programme"}
                          </DropdownMenuItem>
                        )}
                        {canManage && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => openMove(item, "count")}>Stock count</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => openMove(item, "adjust")}>Adjust with a reason</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => openItem(item)}>Edit item</DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </PanelRow>
              )
            })}
          </Rows>
        </ListState>
      </Section>

      <FormWindow
        open={Boolean(move)}
        onClose={() => setMove(null)}
        dirty={Boolean(moveForm.amount.trim() || moveForm.note.trim())}
        title={move ? `${MOVEMENT_COPY[move.type].title}: ${move.item.name}` : ""}
        description={move && (
          <>
            {formatQuantity(move.item.quantity)} {move.item.unit} in stock now
            {move.type === "use" && programName ? `, for ${programName}` : ""}
            {move.type === "count" ? ". Enter what you counted; the difference is recorded for you." : ""}
          </>
        )}
        onSubmit={() => { if (preview?.ok) record.mutate() }}
        pending={record.isPending}
        disabled={!move || !preview?.ok || (move.type === "adjust" && !moveForm.note.trim())}
        submitLabel={move ? MOVEMENT_COPY[move.type].button : "Save"}
      >
        {move && (
          <>
            <Field
              id="den-stock-amount" label={MOVEMENT_COPY[move.type].field} required
              hint={(
                <span aria-live="polite" className={preview && !preview.ok ? "font-semibold text-warning-text" : undefined}>
                  {!moveForm.amount.trim() ? `In ${move.item.unit}`
                    : !preview ? "Enter a number with at most two decimal places."
                    : preview.ok ? `Stock will be ${formatQuantity(preview.after)} ${move.item.unit}${move.type === "count" && preview.change !== 0 ? ` (${preview.change > 0 ? "+" : ""}${formatQuantity(preview.change)} against the record)` : ""}.`
                    : preview.reason}
                </span>
              )}
            >
              {control => <Input {...control} autoFocus inputMode="decimal" required value={moveForm.amount} onChange={(event) => setMoveForm({ ...moveForm, amount: event.target.value })} />}
            </Field>
            <Field id="den-stock-note" label={move.type === "adjust" ? "Reason" : "Note"} required={move.type === "adjust"}>
              {control => <Textarea {...control} rows={2} maxLength={300} required={move.type === "adjust"} placeholder={move.type === "adjust" ? "Six glasses broken during set-up" : undefined} value={moveForm.note} onChange={(event) => setMoveForm({ ...moveForm, note: event.target.value })} />}
            </Field>
            {canManage && move.type === "count" && <Button type="button" variant="link" onClick={() => openMove(move.item, "adjust")}>Adjust instead</Button>}
          </>
        )}
      </FormWindow>

      <FormWindow
        open={Boolean(reserve)}
        onClose={() => setReserve(null)}
        title={`Reserve ${reserve?.item.name ?? "stock"}`}
        description={reserve && (
          <>For {programName ?? "this programme"}. {formatQuantity(availableStock(reserve.item, reservedFor(reserve.item.id) - Number(reserve.current?.quantity ?? 0)))} {reserve.item.unit} are free to reserve. Recording usage for the programme draws the reservation down.</>
        )}
        onSubmit={() => saveReservation.mutate()}
        pending={saveReservation.isPending}
        submitLabel="Save"
      >
        <Field id="den-reserve-amount" label={`Set aside (${reserve?.item.unit ?? ""})`} hint="0 releases the reservation.">
          {control => <Input {...control} autoFocus inputMode="decimal" value={reserveAmount} onChange={(event) => setReserveAmount(event.target.value)} />}
        </Field>
      </FormWindow>

      <FormWindow
        open={Boolean(itemDialog)}
        onClose={() => setItemDialog(null)}
        title={itemDialog?.editing ? "Edit item" : "Add a stock item"}
        description={itemDialog?.editing ? "The count is changed by recording a movement, not here." : "It starts at zero. Receive stock next to set the count."}
        onSubmit={() => { if (itemForm.name.trim()) saveItem.mutate() }}
        pending={saveItem.isPending}
        disabled={!itemForm.name.trim()}
        submitLabel={itemDialog?.editing ? "Save item" : "Add item"}
      >
        <Pair>
          <Field id="den-item-name" label="Item" required>{control => <Input {...control} required maxLength={120} placeholder="Bottled water 50cl" value={itemForm.name} onChange={(event) => setItemForm({ ...itemForm, name: event.target.value })} />}</Field>
          <Field id="den-item-unit" label="Unit" required>{control => <Input {...control} required maxLength={20} placeholder="pcs, packs" value={itemForm.unit} onChange={(event) => setItemForm({ ...itemForm, unit: event.target.value })} />}</Field>
        </Pair>
        <Pair>
          <Field id="den-item-category" label="Category">{control => <Input {...control} maxLength={60} placeholder="Drinks, Linen, Tableware" value={itemForm.category} onChange={(event) => setItemForm({ ...itemForm, category: event.target.value })} />}</Field>
          <Field id="den-item-reorder" label="Warn me at">{control => <Input {...control} inputMode="decimal" value={itemForm.reorder_level} onChange={(event) => setItemForm({ ...itemForm, reorder_level: event.target.value })} />}</Field>
        </Pair>
        <Field id="den-item-location" label="Where it is kept">{control => <Input {...control} maxLength={120} value={itemForm.storage_location} onChange={(event) => setItemForm({ ...itemForm, storage_location: event.target.value })} />}</Field>
        {itemDialog?.editing && <Button type="button" variant="outline" disabled={retireItem.isPending} onClick={() => void askToRetire(itemDialog.editing!)}>Retire item</Button>}
      </FormWindow>

      <Dialog open={Boolean(historyOf)} onOpenChange={(open) => { if (!open) setHistoryOf(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{historyOf?.name}: history</DialogTitle>
            <DialogDescription>Every change to this item&apos;s count, newest first.</DialogDescription>
          </DialogHeader>
          <div className="mt-3">
            <ListState
              query={history}
              isEmpty={(history.data ?? []).length === 0}
              errorTitle="The history did not load"
              skeleton={<Skeleton className="h-24 rounded-lg" />}
              empty={<p className="text-body text-muted-foreground">Nothing recorded yet.</p>}
            >
              <ul className="divide-y divide-border">
                {(history.data ?? []).map(row => (
                  <li key={row.id} className="flex items-start gap-3 py-3">
                    <div className="min-w-0 flex-1 break-words text-caption text-muted-foreground">
                      <p className="text-row text-foreground">
                        {STOCK_MOVEMENT_LABEL[row.movement_type] ?? row.movement_type}
                        <span className="ml-2 tabular-nums">{Number(row.change) > 0 ? "+" : ""}{formatQuantity(row.change)}</span>
                      </p>
                      <p>{[row.author?.full_name ?? "An officer", format(new Date(row.created_at), "d MMM yyyy, HH:mm"), row.program?.name].filter(Boolean).join(", ")}</p>
                      {row.note && <p className="text-foreground">{row.note}</p>}
                    </div>
                    <span className="shrink-0 text-caption tabular-nums text-muted-foreground">left {formatQuantity(row.balance_after)}</span>
                  </li>
                ))}
              </ul>
            </ListState>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
