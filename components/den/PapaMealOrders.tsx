"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { ListState } from "@/components/ui/list-state"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { useProgrammeStanding } from "@/hooks/useProgrammeStanding"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import ChooseProgramme from "@/components/den/ChooseProgramme"
import { fetchDenGuests } from "@/lib/den-guests"
import { DEN_GUESTS_KEY } from "@/lib/den-plan"
import { MEAL_TYPES, NO_DIETARY_NOTE, ORDER_STATUS_LABEL, buildOrderPayload, confirmedOrders, denDietaryNotes, denNotesCaveat, dietaryNotes, findExistingOrder, hasDietaryRestriction, menuForSlot, menuItemsForSlot, menusForProgramme, normalizeSelectedItems, offMenuItems, orderListText, orderProgress, papaDisplayName, toggleItem, type DietaryDenNote, type MenuForSlot, type OrderStatus, type OrderablePapa, type PapaMealOrder } from "@/lib/papa-meal-orders"
import { Check, ChevronDown } from "lucide-react"
import { todayInLagos } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { cn } from "@/lib/utils"
import { Notice } from "@/components/nests/parts"
import { Rows, Section } from "@/components/route/PageParts"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"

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
      variant: "dark",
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
    return <ChooseProgramme description="Meal orders are taken one programme at a time, for every Papa on it." className="rounded-xl bg-card" />
  }

  return (
    <Section title="Meal orders">
      <div className="space-y-3">
        {/* Day and meal stay reachable with a thumb while the list scrolls, unless large words make them half the screen. */}
        <div className="sticky top-[var(--strip-h)] z-10 grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] items-center gap-x-3 gap-y-2 rounded-xl bg-card px-3.5 py-3 nav:grid-cols-[11rem_11rem_1fr] large-text:max-nav:static">
          <Input
            id="meal-order-date" aria-label="Day" type="date" value={orderDate} className="h-11"
            // Clearing the box gives an empty date, which cannot be looked up.
            onChange={event => { if (event.target.value) changeSlot({ date: event.target.value }) }}
          />
          <Select value={mealType} onValueChange={value => changeSlot({ meal: value })}>
            <SelectTrigger id="meal-order-meal" aria-label="Meal" className="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MEAL_TYPES.map(meal => <SelectItem key={meal.value} value={meal.value}>{meal.label}</SelectItem>)}
            </SelectContent>
          </Select>
          {((papasQuery.data && ordersQuery.data) || vendors.length > 0) && (
            <p className="col-span-full min-w-0 break-words text-body nav:col-auto">
              {papasQuery.data && ordersQuery.data && <span className="font-bold tabular-nums">{progress.taken} of {progress.total} ordered</span>}
              {vendors.length > 0 && <span className="text-muted-foreground"> from {vendors.join(", ")}</span>}
            </p>
          )}
        </div>

        {!schemaReady && <Notice>Meal ordering is not live here yet. Orders cannot be taken or read until its database change is applied.</Notice>}

        {!denAccess.isLoading && !readsDenNotes && (
          <Notice>Some allergy notes written by the Den may not be shown to you here. Check with a Den officer before you confirm an order.</Notice>
        )}
        {denNotesQuery.isError && (
          <Notice retrying={denNotesQuery.isFetching} onRetry={() => void denNotesQuery.refetch()}>The Den&apos;s allergy notes could not be loaded, so an allergy may be missing below.</Notice>
        )}

        {menusQuery.isError ? (
          <Notice retrying={menusQuery.isFetching} onRetry={() => void menusQuery.refetch()}>The menu could not be loaded, so dishes may be missing.</Notice>
        ) : menusQuery.data && !anyMenu && schemaReady && (
          <p className="px-2 text-body text-muted-foreground nav:px-0">No menu is published for this day and meal. You can still record what a Papa asked for as a note.</p>
        )}

        {/* Both are needed: a list of Papas without their orders would read as "No order taken". */}
        <ListState
          query={ordersQuery.data === undefined ? ordersQuery : papasQuery}
          isEmpty={papas.length === 0}
          errorTitle={ordersQuery.data === undefined ? "The orders did not load" : "The Papas did not load"}
          empty={<EmptyState title="No Papas to order for here" description="Choose another programme to see its Papas." />}
        >
          <Rows>
            {papas.map(papa => {
              const foodNotes = denDietaryNotes(denNotes, papa.id)
              const caveat = denNotesCaveat({
                readable: readsDenNotes, loaded: denNotesQuery.data !== undefined, failed: denNotesQuery.isError, shown: foodNotes.length,
              })
              const existing = findExistingOrder(orders, papa.id, orderDate, mealType)
              const isOpen = openPapaId === papa.id
              const settled = existing?.status === "submitted" || existing?.status === "fulfilled"
              const orderedItems = normalizeSelectedItems(existing?.selected_items)
              const available = menuItemsForSlot(menusForProgramme(menus, papa.program_id), orderDate, mealType)
              const offMenu = offMenuItems(orderedItems, available)
              const edited = draftNote !== (existing?.note ?? "")
                || draftItems.length !== orderedItems.length || draftItems.some(label => !orderedItems.includes(label))
              const panelId = `meal-order-${papa.id}`
              return (
                <li key={papa.id} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
                  {/* The whole row is the target, not an icon to aim at. */}
                  <button
                    type="button"
                    onClick={() => openPapa(papa)}
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? panelId : undefined}
                    className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-row">{papaDisplayName(papa)}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-caption text-muted-foreground">
                        {settled && <Check className="-mr-1 h-4 w-4 text-success-text" strokeWidth={3} aria-hidden="true" />}
                        {existing ? `${ORDER_STATUS_LABEL[existing.status as OrderStatus] ?? existing.status}, ${orderedItems.length} ${orderedItems.length === 1 ? "item" : "items"}` : "No order taken"}
                        {(hasDietaryRestriction(papa) || foodNotes.length > 0) && (
                          <span className="font-semibold text-foreground">{foodNotes[0]?.category === "allergy" ? "Has an allergy" : "Has food needs"}</span>
                        )}
                      </span>
                    </span>
                    <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground", isOpen && "rotate-180")} aria-hidden="true" />
                  </button>

                  {isOpen && (
                    <div id={panelId} className="space-y-4 px-3.5 pb-4 pt-1">
                      {/* Dietary context stays on screen while ordering, never shortened. */}
                      <div className="break-words rounded-lg bg-muted px-3.5 py-3 text-body">
                        <h4 className="text-row">Food and allergies</h4>
                        {foodNotes.length > 0 && (
                          <ul className="mt-1 space-y-1">
                            {foodNotes.map((note, index) => (
                              <li key={index} className="whitespace-pre-wrap">
                                <span className="font-semibold">{note.category === "allergy" ? "Allergy" : "Dietary"} (Den note):</span> {note.note}
                              </li>
                            ))}
                          </ul>
                        )}
                        {(foodNotes.length === 0 || dietaryNotes(papa) !== NO_DIETARY_NOTE) && (
                          <p className="mt-1 whitespace-pre-line">{dietaryNotes(papa)}</p>
                        )}
                        {caveat && <p role="status" className="mt-1 font-semibold text-warning-text">{caveat}</p>}
                        {papa.special_requirements && <p className="mt-2 whitespace-pre-line"><span className="font-semibold">Also:</span> {papa.special_requirements}</p>}
                      </div>

                      {menusQuery.data && anyMenu && available.length === 0 && (
                        <p className="text-body text-muted-foreground">There is no menu for this Papa&apos;s programme at this meal. Record what was asked for as a note.</p>
                      )}
                      {available.length + offMenu.length > 0 && (
                        <ul className="divide-y divide-border">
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
                                  className="flex min-h-[3.25rem] w-full items-center gap-3 py-2 text-left text-body focus-visible:outline-offset-[-3px] disabled:cursor-default"
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-sm border-[1.5px]", checked ? "border-foreground bg-foreground text-card" : "border-input")}
                                  >
                                    {checked && <Check className="h-5 w-5" strokeWidth={3} />}
                                  </span>
                                  <span className="min-w-0 break-words">
                                    {label}
                                    {/* Only once the menu has loaded can a dish be said to have left it. */}
                                    {menusQuery.data && offMenu.includes(label) && (
                                      <span className="block text-caption font-semibold text-warning-text">No longer on the menu</span>
                                    )}
                                  </span>
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                      )}

                      <Field label="Anything else the Papa asked for" id={`order-note-${papa.id}`}>
                        {control => (
                          <Textarea {...control} value={draftNote} disabled={!canOrder} onChange={event => setDraftNote(event.target.value)} placeholder="Less pepper, serve at 1pm" />
                        )}
                      </Field>

                      {canOrder && (
                        <div className="flex flex-wrap gap-2">
                          {existing && settled ? (
                            <>
                              <Button
                                type="button" className="flex-[1_1_9rem] nav:flex-none"
                                variant={existing.status === "fulfilled" ? "outline" : "dark"}
                                disabled={edited || statusMutation.isPending}
                                onClick={() => statusMutation.mutate({ orderId: existing.id, status: existing.status === "fulfilled" ? "submitted" : "fulfilled" })}
                              >
                                {existing.status === "fulfilled" ? "Not served yet" : "Mark served"}
                              </Button>
                              {/* Saving changes keeps the status: a confirmed order must not slip back to a draft. */}
                              <Button
                                type="button" variant="outline" className="flex-[1_1_9rem] nav:flex-none"
                                disabled={!edited || saveMutation.isPending} pending={saveMutation.isPending}
                                onClick={() => saveMutation.mutate({ papaId: papa.id, status: existing.status as OrderStatus })}
                              >
                                Update order
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                type="button" className="flex-[1_1_9rem] nav:flex-none"
                                disabled={saveMutation.isPending}
                                pending={saveMutation.isPending && saveMutation.variables?.status === "submitted"}
                                onClick={() => saveMutation.mutate({ papaId: papa.id, status: "submitted" })}
                              >
                                Confirm order
                              </Button>
                              <Button
                                type="button" variant="outline" className="flex-[1_1_9rem] nav:flex-none"
                                disabled={saveMutation.isPending}
                                pending={saveMutation.isPending && saveMutation.variables?.status === "draft"}
                                onClick={() => saveMutation.mutate({ papaId: papa.id, status: "draft" })}
                              >
                                Save draft
                              </Button>
                            </>
                          )}
                          {existing && existing.status !== "cancelled" && (
                            <Button
                              type="button" variant="ghost" className="flex-[1_1_9rem] nav:flex-none"
                              disabled={statusMutation.isPending}
                              onClick={() => void cancelOrder(papa, existing.id)}
                            >
                              Cancel order
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </Rows>
        </ListState>

        {schemaReady && confirmed.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl bg-card px-3.5 py-3">
            <p className="min-w-0 flex-1 basis-64 text-body">
              <span className="font-bold">{confirmed.length} confirmed.</span> The vendor is not told by the app: share the list with them.
              {drafts > 0 && ` ${drafts} still in draft, not on the list.`}
              {unlisted > 0 && ` ${unlisted} confirmed for Papas not shown here, so not on the list.`}
            </p>
            <Button type="button" variant="dark" disabled={!papasQuery.data || unlisted === confirmed.length} onClick={() => void shareOrderList()}>Share order list</Button>
          </div>
        )}
      </div>
    </Section>
  )
}
