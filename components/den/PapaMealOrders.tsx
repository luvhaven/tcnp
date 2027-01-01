"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { AnimatePresence, motion } from "framer-motion"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ListState } from "@/components/ui/list-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { useProgrammeStanding } from "@/hooks/useProgrammeStanding"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import ChooseProgramme from "@/components/den/ChooseProgramme"
import { fetchDenGuests } from "@/lib/den-guests"
import { DEN_GUESTS_KEY } from "@/lib/den-plan"
import {
  MEAL_TYPES, NO_DIETARY_NOTE, ORDER_STATUS_LABEL, buildOrderPayload, confirmedOrders, denDietaryNotes, denNotesCaveat, dietaryNotes,
  findExistingOrder, hasDietaryRestriction, menuForSlot, menuItemsForSlot, menusForProgramme, normalizeSelectedItems,
  offMenuItems, orderListText, orderProgress, papaDisplayName, toggleItem,
  type DietaryDenNote, type MenuForSlot, type OrderStatus, type OrderablePapa, type PapaMealOrder,
} from "@/lib/papa-meal-orders"
import {
  ClipboardList, Check, ChevronDown, Store, Utensils, ShieldAlert, Share2, Undo2,
} from "lucide-react"
import { todayInLagos } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"

const supabase = createClient()

// `papa_meal_orders` postdates types/supabase.ts — same cast as DenMenus.tsx uses
// for `vendors`.
const db = supabase as any

// The table arrives with #73's migration. If the client ships first, an empty
// list would read as "no orders taken yet" instead of "this is not live yet" —
// the exact way the vendors rollout misled on /den — so the code below tells
// the two apart and says so on screen.
const SCHEMA_NOT_READY = ["PGRST200", "PGRST204", "PGRST205", "42703", "42P01"]
const isSchemaNotReady = (error: { code?: string } | null | undefined) =>
  !!error && SCHEMA_NOT_READY.includes(error.code ?? "")

type Props = {
  canOrder: boolean
  selectedProgram: string // 'all' or a program id
  currentUserId?: string | null
}

export default function PapaMealOrders({ canOrder, selectedProgram, currentUserId }: Props) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  // Den notes are readable by Command, the Den's leads and Den officers on that
  // programme (can_view_den_program). Anyone else gets an empty answer, which
  // must not read as "no allergies". The page has already asked for the standing.
  const denAccess = useUnitAccess("november_den")
  const leadsDen = denAccess.canCoordinate || denAccess.isCommand
  const { activeOnProgramme } = useProgrammeStanding(selectedProgram === "all" ? null : selectedProgram, denAccess.isMember && !leadsDen)
  const readsDenNotes = leadsDen || (denAccess.isMember && activeOnProgramme === true)
  const today = todayInLagos()
  const [orderDate, setOrderDate] = useState(today)
  const [mealType, setMealType] = useState<string>("lunch")
  const [openPapaId, setOpenPapaId] = useState<string | null>(null)
  const [draftItems, setDraftItems] = useState<string[]>([])
  const [draftNote, setDraftNote] = useState("")

  // The papas table shows November a Papa only once he has a Nest. The Den
  // orders for every Papa on the programme, so its team reads the Den's own
  // list, which is one programme at a time. Command reads the table in full.
  const denTeam = denAccess.isMember && !denAccess.isCommand
  const chooseFirst = denTeam && selectedProgram === "all"

  const papasQuery = useQuery({
    queryKey: ["papa-meal-order-papas", selectedProgram, denTeam],
    enabled: !denAccess.isLoading && !chooseFirst,
    queryFn: async () => {
      if (denTeam) {
        const guests = await fetchDenGuests(selectedProgram)
        // Null: not on this programme. They may also be a Nest officer, so the table answers below.
        if (guests) return guests.map(guest => ({ ...guest, program_id: selectedProgram })) as OrderablePapa[]
      }
      // Straight at `papas` so the stage-scoped RLS decides who is listed, and
      // because the dietary columns are not on the papas_basic view.
      let query = db
        .from("papas")
        .select("id, program_id, title, full_name, dietary_restrictions, food_preferences, special_requirements")
        .or("is_deleted.is.null,is_deleted.eq.false")
        .order("full_name", { ascending: true })
        .limit(180)
      if (selectedProgram !== "all") query = query.eq("program_id", selectedProgram)
      const { data, error } = await query
      if (error) throw error
      return (data ?? []) as OrderablePapa[]
    },
  })

  const menusQuery = useQuery({
    queryKey: ["papa-meal-order-menus", selectedProgram, orderDate],
    queryFn: async () => {
      let query = db
        .from("program_menus")
        .select("id, program_id, menu_date, meal_type, title, items, vendors(id, name, is_active)")
        .eq("menu_date", orderDate)
      // A general menu (no programme) is on offer whichever programme is chosen.
      if (selectedProgram !== "all") query = query.or(`program_id.eq.${selectedProgram},program_id.is.null`)
      const { data, error } = await query
      if (error) throw error
      return (data ?? []) as MenuForSlot[]
    },
  })

  const ordersQuery = useQuery({
    queryKey: ["papa-meal-orders", selectedProgram, orderDate],
    queryFn: async () => {
      let query = db.from("papa_meal_orders").select("*").eq("order_date", orderDate)
      if (selectedProgram !== "all") query = query.eq("program_id", selectedProgram)
      const { data, error } = await query
      if (error) {
        if (isSchemaNotReady(error)) return { orders: [] as PapaMealOrder[], schemaReady: false }
        throw error
      }
      return { orders: (data ?? []) as PapaMealOrder[], schemaReady: true }
    },
  })

  // What the Den has written down about these Papas and food: an allergy a
  // colleague noted is as binding as one on the Papa's own profile.
  const papaIds = useMemo(() => (papasQuery.data ?? []).map(papa => papa.id), [papasQuery.data])
  const denNotesQuery = useQuery({
    // Under the guests key, so an allergy just written on the Papas & needs tab is read again here.
    queryKey: [...DEN_GUESTS_KEY, "food-notes", selectedProgram, papaIds],
    enabled: (leadsDen || denAccess.isMember) && papaIds.length > 0,
    queryFn: async () => {
      // In two halves at most: the ids travel in the address, which has a length limit.
      const batches = [papaIds.slice(0, 100), papaIds.slice(100)].filter(batch => batch.length > 0)
      const answers = await Promise.all(batches.map(batch => db
        .from("den_guest_notes")
        .select("papa_id, category, note")
        .in("category", ["allergy", "dietary"])
        .in("papa_id", batch)))
      return answers.flatMap(({ data, error }) => {
        if (error) throw error
        return (data ?? []) as DietaryDenNote[]
      })
    },
  })

  // Memoised because the `?? []` fallbacks would otherwise hand a fresh array to
  // the memos below on every render while a query is still loading or errored.
  const orders = useMemo(() => ordersQuery.data?.orders ?? [], [ordersQuery.data])
  const schemaReady = ordersQuery.data?.schemaReady !== false
  const papas = useMemo(() => papasQuery.data ?? [], [papasQuery.data])
  const menus = useMemo(() => menusQuery.data ?? [], [menusQuery.data])

  const denNotes = useMemo(() => denNotesQuery.data ?? [], [denNotesQuery.data])

  const anyMenu = menuItemsForSlot(menus, orderDate, mealType).length > 0
  // The vendors cooking this meal; more than one when every programme is shown.
  const vendors = Array.from(new Set(menus
    .filter(menu => menuForSlot([menu], orderDate, mealType) && menu.vendors?.name)
    .map(menu => `${menu.vendors!.name}${menu.vendors!.is_active === false ? " (retired)" : ""}`)))
  const confirmed = confirmedOrders(orders, orderDate, mealType)
  // Confirmed for a Papa this officer's list does not hold: no name to print, so say so.
  const unlisted = papasQuery.data ? confirmed.filter(order => !papaIds.includes(order.papa_id)).length : 0
  const drafts = orders.filter(order => order.order_date === orderDate && order.meal_type === mealType && order.status === "draft").length
  const progress = useMemo(
    () => orderProgress(papas, orders, orderDate, mealType),
    [papas, orders, orderDate, mealType]
  )

  // The Den Overview's "not yet served" count sits under this key too.
  const refreshOrders = () => queryClient.invalidateQueries({ queryKey: ["papa-meal-orders"] })

  const saveMutation = useMutation({
    mutationFn: async ({ papaId, status }: { papaId: string; status: OrderStatus }) => {
      const papa = papas.find(p => p.id === papaId)
      const programId = papa?.program_id ?? (selectedProgram !== "all" ? selectedProgram : null)
      const payload = buildOrderPayload({
        papaId,
        programId,
        menuId: menuForSlot(menusForProgramme(menus, programId), orderDate, mealType)?.id ?? null,
        date: orderDate,
        mealType,
        selectedItems: draftItems,
        note: draftNote,
        status,
        takenBy: currentUserId ?? null,
      })
      // Upsert on the unique index, so re-ordering for the same Papa, date and
      // meal updates the order already taken instead of raising 23505.
      const { error } = await db
        .from("papa_meal_orders")
        .upsert(payload, { onConflict: "papa_id,order_date,meal_type" })
      if (error) {
        if (isSchemaNotReady(error)) {
          throw new UserFacingError("Meal ordering is unavailable until its database migration is applied.")
        }
        throw error
      }
      return status
    },
    onSuccess: (status) => {
      toast.success(status === "draft" ? "Draft saved" : status === "submitted" ? "Order confirmed" : "Order updated")
      setOpenPapaId(null)
      refreshOrders()
    },
    onError: (err: any) => notifyError(err, "Failed to save the order"),
  })

  const statusMutation = useMutation({
    mutationFn: async ({ orderId, status }: { orderId: string; status: OrderStatus }) => {
      await mustSave(db
        .from("papa_meal_orders")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", orderId)
        .select("id"))
      return status
    },
    onSuccess: (status) => {
      toast.success(status === "cancelled" ? "Order cancelled" : status === "fulfilled" ? "Marked as served" : "Back to confirmed")
      setOpenPapaId(null)
      refreshOrders()
    },
    onError: (err: any) => notifyError(err, "Failed to change the order"),
  })

  const cancelOrder = async (papa: OrderablePapa, orderId: string) => {
    if (await confirm({
      title: "Cancel this order?",
      message: `The order for ${papaDisplayName(papa)} will no longer be counted or shared.`,
      confirmText: "Cancel order",
      cancelText: "Keep it",
      variant: "destructive",
    })) statusMutation.mutate({ orderId, status: "cancelled" })
  }

  // Nothing here reaches the vendor by itself, so the list is handed to the
  // officer's own messaging app. Without a share sheet it is copied instead.
  const shareOrderList = async () => {
    const text = orderListText({ papas, orders, date: orderDate, mealType, heading: "Meal orders" })
    if (!text) return
    try {
      if (navigator.share) {
        await navigator.share({ title: "Meal orders", text })
        return
      }
      await navigator.clipboard.writeText(text)
      toast.success("Order list copied. Paste it into a message to the vendor.")
    } catch (error) {
      // Closing the share sheet is a choice, not a failure.
      if ((error as Error)?.name !== "AbortError") notifyError(error, "The order list could not be shared. Please try again.")
    }
  }

  const openPapa = (papa: OrderablePapa) => {
    if (openPapaId === papa.id) {
      setOpenPapaId(null)
      return
    }
    const existing = findExistingOrder(orders, papa.id, orderDate, mealType)
    setDraftItems(normalizeSelectedItems(existing?.selected_items))
    setDraftNote(existing?.note ?? "")
    setOpenPapaId(papa.id)
  }

  // Re-reads the order rather than toggling against stale draft state when the
  // day or meal changed underneath an open Papa.
  const changeSlot = (next: { date?: string; meal?: string }) => {
    if (next.date !== undefined) setOrderDate(next.date)
    if (next.meal !== undefined) setMealType(next.meal)
    setOpenPapaId(null)
  }

  const toggleDraftItem = (label: string) => setDraftItems(current => toggleItem(current, label))

  if (chooseFirst) {
    return <ChooseProgramme icon={ClipboardList} description="Meal orders are taken one programme at a time, for every Papa on it." className="py-8" />
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <ClipboardList className="h-5 w-5 text-primary" /> Meal orders
        </h3>
        <p className="text-sm text-muted-foreground">
          Take each Papa&apos;s order at their chair and confirm it, then share the list with the vendor.
        </p>
      </div>

      {/* Day and meal stay reachable with a thumb while the list scrolls. */}
      <div className="sticky top-0 z-10 grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border bg-background/95 p-3 backdrop-blur sm:grid-cols-[auto_1fr_auto] sm:items-end sm:gap-3">
        <div className="space-y-1">
          <Label htmlFor="meal-order-date" className="text-xs">Day</Label>
          <Input
            id="meal-order-date" type="date" value={orderDate} className="h-11"
            // Clearing the box gives an empty date, which cannot be looked up.
            onChange={event => { if (event.target.value) changeSlot({ date: event.target.value }) }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="meal-order-meal" className="text-xs">Meal</Label>
          <Select value={mealType} onValueChange={value => changeSlot({ meal: value })}>
            <SelectTrigger id="meal-order-meal" className="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MEAL_TYPES.map(meal => (
                <SelectItem key={meal.value} value={meal.value} className="py-3">{meal.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="col-span-2 flex items-center gap-2 text-sm sm:col-span-1 sm:pb-1">
          {papasQuery.data && ordersQuery.data && (
            <Badge variant="secondary" className="tabular-nums">{progress.taken}/{progress.total} ordered</Badge>
          )}
          {vendors.length > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Store className="h-3 w-3" aria-hidden="true" />{vendors.join(", ")}
            </span>
          )}
        </div>
      </div>

      {!schemaReady && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          Meal ordering is not live on this environment yet — its database migration has not been applied.
          Orders cannot be taken or read until it is.
        </p>
      )}

      {schemaReady && confirmed.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">
            {confirmed.length} confirmed. The vendor is not told by the app: share the list with them.
            {drafts > 0 && ` ${drafts} still in draft, not on the list.`}
            {unlisted > 0 && ` ${unlisted} confirmed for Papas not shown here, so not on the list.`}
          </p>
          <Button type="button" variant="outline" className="h-11 shrink-0 gap-2" disabled={!papasQuery.data || unlisted === confirmed.length} onClick={() => void shareOrderList()}>
            <Share2 className="h-4 w-4" aria-hidden="true" />Share order list
          </Button>
        </div>
      )}

      {!denAccess.isLoading && !readsDenNotes && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          Some allergy notes written by the Den may not be shown to you here. Check with a Den officer before you confirm an order.
        </p>
      )}
      {denNotesQuery.isError && (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          The Den&apos;s allergy notes could not be loaded, so an allergy may be missing below.{" "}
          <button type="button" className="font-medium underline" onClick={() => void denNotesQuery.refetch()}>Try again</button>
        </p>
      )}

      {menusQuery.isError ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          The menu could not be loaded, so dishes may be missing.{" "}
          <button type="button" className="font-medium underline" onClick={() => void menusQuery.refetch()}>Try again</button>
        </p>
      ) : menusQuery.data && !anyMenu && schemaReady && (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          No menu is published for this day and meal. You can still record what a Papa asked for as a note.
        </p>
      )}

      {/* Both are needed: a list of Papas without their orders would read as "No order taken". */}
      <ListState
        query={ordersQuery.data === undefined ? ordersQuery : papasQuery}
        isEmpty={papas.length === 0}
        errorTitle={ordersQuery.data === undefined ? "We couldn't load the orders" : "We couldn't load the Papas"}
        empty={
          <div className="rounded-xl border border-dashed py-14 text-center">
            <Utensils className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium">No Papas to order for in this view</p>
          </div>
        }
      >
        <ul className="space-y-2">
          {papas.map(papa => {
            const foodNotes = denDietaryNotes(denNotes, papa.id)
            const caveat = denNotesCaveat({
              readable: readsDenNotes, loaded: denNotesQuery.data !== undefined, failed: denNotesQuery.isError, shown: foodNotes.length,
            })
            const existing = findExistingOrder(orders, papa.id, orderDate, mealType)
            const isOpen = openPapaId === papa.id
            const ordered = !!existing && existing.status !== "cancelled"
            const settled = existing?.status === "submitted" || existing?.status === "fulfilled"
            const orderedItems = normalizeSelectedItems(existing?.selected_items)
            const available = menuItemsForSlot(menusForProgramme(menus, papa.program_id), orderDate, mealType)
            const offMenu = offMenuItems(orderedItems, available)
            const edited = draftNote !== (existing?.note ?? "")
              || draftItems.length !== orderedItems.length || draftItems.some(label => !orderedItems.includes(label))
            return (
              <li key={papa.id} className="overflow-hidden rounded-xl border bg-card">
                {/* The whole row is the target — a 56px bar, not an icon to aim at. */}
                <button
                  type="button"
                  onClick={() => openPapa(papa)}
                  aria-expanded={isOpen}
                  className="flex min-h-[56px] w-full items-center gap-3 p-4 text-left"
                >
                  <span
                    aria-hidden
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${ordered ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                  >
                    {ordered ? <Check className="h-4 w-4" /> : <Utensils className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{papaDisplayName(papa)}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {existing ? `${ORDER_STATUS_LABEL[existing.status as OrderStatus] ?? existing.status} · ${orderedItems.length} item(s)` : "No order taken"}
                    </span>
                  </span>
                  {(hasDietaryRestriction(papa) || foodNotes.length > 0) && (
                    <Badge variant="outline" className="shrink-0 gap-1 text-xs">
                      <ShieldAlert className="h-3 w-3" aria-hidden="true" />{foodNotes[0]?.category === "allergy" ? "Allergy" : "Dietary"}
                    </Badge>
                  )}
                  <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
                </button>

                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden border-t"
                    >
                      <div className="space-y-4 p-4">
                        {/* Dietary context stays on screen while ordering, never shortened. */}
                        <div className="rounded-lg bg-muted/40 p-3">
                          <p className="flex items-center gap-2 text-xs font-medium"><Utensils className="h-3.5 w-3.5 text-primary" />Dietary and allergy notes</p>
                          {foodNotes.length > 0 && (
                            <ul className="mt-1 space-y-1 text-sm">
                              {foodNotes.map((note, index) => (
                                <li key={index} className="whitespace-pre-wrap break-words">
                                  <span className="font-medium">{note.category === "allergy" ? "Allergy" : "Dietary"} (Den note):</span> {note.note}
                                </li>
                              ))}
                            </ul>
                          )}
                          {(foodNotes.length === 0 || dietaryNotes(papa) !== NO_DIETARY_NOTE) && (
                            <p className="mt-1 whitespace-pre-line break-words text-sm text-muted-foreground">{dietaryNotes(papa)}</p>
                          )}
                          {caveat && <p role="status" className="mt-1 text-sm font-medium text-warning">{caveat}</p>}
                          {papa.special_requirements && (
                            <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
                              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />{papa.special_requirements}
                            </p>
                          )}
                        </div>

                        {menusQuery.data && anyMenu && available.length === 0 && (
                          <p className="text-sm text-muted-foreground">There is no menu for this Papa&apos;s programme at this meal. Record what he asked for as a note.</p>
                        )}
                        {available.length + offMenu.length > 0 && (
                          <ul className="space-y-2">
                            {[...available, ...offMenu].map(label => {
                              const checked = draftItems.includes(label)
                              return (
                                <li key={label}>
                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={checked}
                                    disabled={!canOrder}
                                    onClick={() => toggleDraftItem(label)}
                                    className={`flex min-h-[52px] w-full items-center gap-3 rounded-lg border p-3 text-left disabled:opacity-60 ${checked ? "border-primary bg-primary/5" : ""}`}
                                  >
                                    <span
                                      aria-hidden
                                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${checked ? "border-primary bg-primary text-primary-foreground" : ""}`}
                                    >
                                      {checked && <Check className="h-4 w-4" />}
                                    </span>
                                    <span className="text-sm">
                                      {label}
                                      {/* Only once the menu has loaded can a dish be said to have left it. */}
                                      {menusQuery.data && offMenu.includes(label) && (
                                        <span className="block text-xs text-warning">No longer on the menu</span>
                                      )}
                                    </span>
                                  </button>
                                </li>
                              )
                            })}
                          </ul>
                        )}

                        <div className="space-y-1">
                          <Label htmlFor={`order-note-${papa.id}`} className="text-xs">Anything else the Papa asked for</Label>
                          <Textarea
                            id={`order-note-${papa.id}`} value={draftNote} disabled={!canOrder}
                            onChange={event => setDraftNote(event.target.value)}
                            placeholder="Less pepper, serve at 1pm…"
                          />
                        </div>

                        {canOrder && (
                          <div className="flex flex-col gap-2 sm:flex-row">
                            {existing && settled ? (
                              <>
                                {/* Saving changes keeps the status: a confirmed order must not slip back to a draft. */}
                                <Button
                                  type="button" variant="outline" className="h-11 flex-1"
                                  disabled={!edited || saveMutation.isPending}
                                  onClick={() => saveMutation.mutate({ papaId: papa.id, status: existing.status as OrderStatus })}
                                >
                                  Update order
                                </Button>
                                <Button
                                  type="button" className="h-11 flex-1 gap-2"
                                  variant={existing.status === "fulfilled" ? "outline" : "default"}
                                  disabled={edited || statusMutation.isPending}
                                  onClick={() => statusMutation.mutate({ orderId: existing.id, status: existing.status === "fulfilled" ? "submitted" : "fulfilled" })}
                                >
                                  {existing.status === "fulfilled" ? "Not served yet" : <><Check className="h-4 w-4" aria-hidden="true" />Mark served</>}
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  type="button" variant="outline" className="h-11 flex-1"
                                  disabled={saveMutation.isPending}
                                  onClick={() => saveMutation.mutate({ papaId: papa.id, status: "draft" })}
                                >
                                  Save draft
                                </Button>
                                <Button
                                  type="button" className="h-11 flex-1 gap-2"
                                  disabled={saveMutation.isPending}
                                  onClick={() => saveMutation.mutate({ papaId: papa.id, status: "submitted" })}
                                >
                                  <Check className="h-4 w-4" aria-hidden="true" />Confirm order
                                </Button>
                              </>
                            )}
                            {existing && existing.status !== "cancelled" && (
                              <Button
                                type="button" variant="ghost" className="h-11 gap-2 text-destructive"
                                disabled={statusMutation.isPending}
                                onClick={() => void cancelOrder(papa, existing.id)}
                              >
                                <Undo2 className="h-4 w-4" aria-hidden="true" />Cancel order
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </li>
            )
          })}
        </ul>
      </ListState>
    </div>
  )
}
