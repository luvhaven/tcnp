"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { motion, AnimatePresence } from "framer-motion"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { ListState } from "@/components/ui/list-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { UtensilsCrossed, Plus, Pencil, Trash2, Star, CalendarDays, Store } from "lucide-react"
import { todayInLagos } from "@/lib/lagos-date"
import { mustSave, NOTHING_SAVED } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"

// ─── Singleton client ───
const supabase = createClient()

export type ProgramMenu = {
  id: string
  program_id: string | null
  menu_date: string
  meal_type: string
  title: string
  items: string[]
  notes: string | null
  is_menu_of_day: boolean
  vendor_id: string | null
  created_by: string | null
  programs?: { name: string } | null
  vendors?: { id: string; name: string; is_active: boolean } | null
}

type VendorOption = { id: string; name: string; is_active: boolean }

// Sentinel for "no vendor" — Radix Select cannot hold an empty string value.
const NO_VENDOR = "none"

const MEAL_TYPES = [
  { value: "breakfast", label: "Breakfast" },
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
  { value: "snacks", label: "Snacks" },
  { value: "all_day", label: "All Day" },
]

type Props = {
  /** May add and edit menus (program_menus insert/update). */
  canEdit: boolean
  /** May delete menus: Command or a unit head only. Defaults to canEdit. */
  canDelete?: boolean
  selectedProgram: string // 'all' or program id
  currentUserId?: string | null
}

export default function DenMenus({ canEdit, canDelete = canEdit, selectedProgram, currentUserId }: Props) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ProgramMenu | null>(null)
  const blankForm = {
    title: "",
    program_id: selectedProgram !== "all" ? selectedProgram : "",
    menu_date: todayInLagos(),
    meal_type: "lunch",
    itemsText: "",
    notes: "",
    is_menu_of_day: false,
    vendor_id: "",
  }
  const [form, setForm] = useState(blankForm)
  // What the form opened with, to tell whether closing it would lose anything.
  const [openedForm, setOpenedForm] = useState(blankForm)
  const [vendorFilter, setVendorFilter] = useState<string>("all")

  const { programmes: programs } = useProgrammes()

  const { data: vendors = [], error: vendorsError } = useQuery({
    queryKey: ["vendors", "lite"],
    queryFn: async () => {
      // `vendors` postdates types/supabase.ts — same cast as training/page.tsx:136.
      const { data, error } = await (supabase as any)
        .from("vendors")
        .select("id, name, is_active")
        .order("name")
      if (error) throw error
      return (data ?? []) as VendorOption[]
    },
  })

  const menusQuery = useQuery({
    queryKey: ["program-menus"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("program_menus")
        .select("*, programs(name), vendors(id, name, is_active)")
        .order("menu_date", { ascending: false })
        .limit(200)
      if (error) {
        // Keep existing menus readable during a staged rollout where this
        // client is deployed before the vendor migration reaches the database.
        const schemaNotReady = ["PGRST200", "PGRST204", "PGRST205", "42703", "42P01"].includes(error.code ?? "")
        if (!schemaNotReady) throw error
        const legacyResult = await supabase
          .from("program_menus")
          .select("*, programs(name)")
          .order("menu_date", { ascending: false })
          .limit(200)
        if (legacyResult.error) throw legacyResult.error
        return (legacyResult.data ?? []).map((m: any) => ({
          ...m,
          vendor_id: null,
          vendors: null,
          items: Array.isArray(m.items) ? m.items : [],
        })) as ProgramMenu[]
      }
      return (data ?? []).map((m: any) => ({
        ...m,
        items: Array.isArray(m.items) ? m.items : [],
      })) as ProgramMenu[]
    },
  })

  const menus = useMemo(() => menusQuery.data ?? [], [menusQuery.data])

  const today = todayInLagos()
  const filtered = useMemo(
    () => menus.filter(m =>
      // A general menu (no programme) is on offer whichever programme is chosen.
      (selectedProgram === "all" || !m.program_id || m.program_id === selectedProgram) &&
      (vendorFilter === "all" ||
        (vendorFilter === NO_VENDOR ? !m.vendor_id : m.vendor_id === vendorFilter))
    ),
    [menus, selectedProgram, vendorFilter]
  )
  const menuOfDay = useMemo(
    () => filtered.filter(m => m.menu_date === today).sort((a, b) => Number(b.is_menu_of_day) - Number(a.is_menu_of_day)),
    [filtered, today]
  )
  const upcoming = useMemo(() => filtered.filter(m => m.menu_date !== today), [filtered, today])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const items = form.itemsText.split("\n").map(s => s.trim()).filter(Boolean)
      const payload = {
        title: form.title.trim(),
        program_id: form.program_id || null,
        menu_date: form.menu_date,
        meal_type: form.meal_type,
        items,
        notes: form.notes.trim() || null,
        is_menu_of_day: form.is_menu_of_day,
        vendor_id: form.vendor_id || null,
        updated_at: new Date().toISOString(),
      }
      if (!payload.title) throw new UserFacingError("Menu title is required")
      const schemaNotReady = (error: { code?: string } | null) =>
        !!error && ["PGRST200", "PGRST204", "PGRST205", "42703", "42P01"].includes(error.code ?? "")
      if (editing) {
        const { data, error } = await supabase.from("program_menus").update(payload).eq("id", editing.id).select("id")
        if (schemaNotReady(error) && !payload.vendor_id) {
          const { vendor_id: _vendorId, ...legacyPayload } = payload
          await mustSave(supabase.from("program_menus").update(legacyPayload).eq("id", editing.id).select("id"))
        } else if (schemaNotReady(error)) {
          throw new UserFacingError("Vendor assignment is unavailable until the vendor database migration is applied.")
        } else if (error) throw error
        else if (!data?.length) throw new UserFacingError(NOTHING_SAVED)
      } else {
        const insertPayload = { ...payload, created_by: currentUserId ?? null }
        const { error } = await supabase.from("program_menus").insert(insertPayload)
        if (schemaNotReady(error) && !payload.vendor_id) {
          const { vendor_id: _vendorId, ...legacyPayload } = insertPayload
          const legacyResult = await supabase.from("program_menus").insert(legacyPayload)
          if (legacyResult.error) throw legacyResult.error
        } else if (schemaNotReady(error)) {
          throw new UserFacingError("Vendor assignment is unavailable until the vendor database migration is applied.")
        } else if (error) throw error
      }
    },
    onSuccess: () => {
      toast.success(editing ? "Menu updated" : "Menu published")
      setDialogOpen(false)
      setEditing(null)
      queryClient.invalidateQueries({ queryKey: ["program-menus"] })
      // Meal orders sit below on the same screen and keep their own copy.
      queryClient.invalidateQueries({ queryKey: ["papa-meal-order-menus"] })
    },
    onError: (err: any) => notifyError(err, "Failed to save menu"),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave(supabase.from("program_menus").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Menu removed")
      queryClient.invalidateQueries({ queryKey: ["program-menus"] })
      queryClient.invalidateQueries({ queryKey: ["papa-meal-order-menus"] })
    },
    onError: (err: any) => notifyError(err, "Failed to delete menu"),
  })

  const openCreate = () => {
    setEditing(null)
    setForm(blankForm)
    setOpenedForm(blankForm)
    setDialogOpen(true)
  }

  const openEdit = (menu: ProgramMenu) => {
    setEditing(menu)
    const values = {
      title: menu.title,
      program_id: menu.program_id ?? "",
      menu_date: menu.menu_date,
      meal_type: menu.meal_type,
      itemsText: menu.items.join("\n"),
      notes: menu.notes ?? "",
      is_menu_of_day: menu.is_menu_of_day,
      vendor_id: menu.vendor_id ?? "",
    }
    setForm(values)
    setOpenedForm(values)
    setDialogOpen(true)
  }

  const MenuCard = ({ menu, highlight = false }: { menu: ProgramMenu; highlight?: boolean }) => (
    <Card className={`card-hover h-full ${highlight ? "border-primary/40 bg-gradient-to-br from-primary/5 to-transparent" : ""}`}>
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base">
              {menu.is_menu_of_day && <Star className="h-4 w-4 shrink-0 fill-current text-warning" role="img" aria-label="Menu of the day" />}
              <span className="truncate">{menu.title}</span>
            </CardTitle>
            <CardDescription className="mt-1 flex flex-wrap items-center gap-1">
              <Badge variant="secondary" className="text-xs uppercase">{MEAL_TYPES.find(m => m.value === menu.meal_type)?.label ?? menu.meal_type}</Badge>
              {menu.programs?.name && <Badge variant="outline" className="text-xs">{menu.programs.name}</Badge>}
              {menu.vendors?.name && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Store className="h-3 w-3" />{menu.vendors.name}
                  {menu.vendors.is_active === false && " (retired)"}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <CalendarDays className="h-3 w-3" />{menu.menu_date}
              </span>
            </CardDescription>
          </div>
          {(canEdit || canDelete) && (
            <div className="flex shrink-0 gap-1">
              {canEdit && (
                <Button aria-label={`Edit menu ${menu.title}`} variant="ghost" size="icon" className="h-11 w-11 sm:h-8 sm:w-8" onClick={() => openEdit(menu)}><Pencil className="h-3.5 w-3.5" /></Button>
              )}
              {canDelete && (
                <Button aria-label={`Delete menu ${menu.title}`}
                  variant="ghost" size="icon" className="h-11 w-11 text-destructive sm:h-8 sm:w-8"
                  onClick={async () => {
                    const ok = await confirm({ title: "Delete menu?", message: `"${menu.title}" will be removed for everyone. Orders already taken from it are kept.`, confirmText: "Delete menu", variant: "destructive" })
                    if (ok) deleteMutation.mutate(menu.id)
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {menu.items.length > 0 ? (
          <ul className="space-y-1 text-sm">
            {menu.items.map((item, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No items listed.</p>
        )}
        {menu.notes && <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">{menu.notes}</p>}
      </CardContent>
    </Card>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            <UtensilsCrossed className="h-5 w-5 text-primary" /> Den Menus
          </h3>
          <p className="text-sm text-muted-foreground">Menu of the day and the meals planned for each programme, curated with Welfare.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {vendors.length > 0 && (
            <Select value={vendorFilter} onValueChange={setVendorFilter}>
              <SelectTrigger className="h-9 w-[160px] sm:w-[190px]" aria-label="Filter menus by vendor">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All vendors</SelectItem>
                <SelectItem value={NO_VENDOR}>No vendor set</SelectItem>
                {vendors.map(v => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.name}{v.is_active ? "" : " (retired)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {canEdit && (
            <Button size="sm" onClick={openCreate} className="gap-1">
              <Plus className="h-4 w-4" /> Add Menu
            </Button>
          )}
        </div>
      </div>

      <ListState
        query={menusQuery}
        isEmpty={filtered.length === 0}
        errorTitle="We couldn't load the menus"
        skeleton={
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
            {Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton h-44 rounded-xl" />)}
          </div>
        }
        empty={
          <div className="empty-state rounded-xl border">
            <UtensilsCrossed className="h-10 w-10" aria-hidden="true" />
            <p className="font-medium">No menus published</p>
            <p className="text-sm text-muted-foreground">Welfare and November (Den) can publish the menu of the day here.</p>
          </div>
        }
      >
          {menuOfDay.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Today</p>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                <AnimatePresence>
                  {menuOfDay.map(menu => (
                    <motion.div key={menu.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                      <MenuCard menu={menu} highlight={menu.is_menu_of_day} />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </div>
          )}

          {upcoming.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Other days</p>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {upcoming.map(menu => <MenuCard key={menu.id} menu={menu} />)}
              </div>
            </div>
          )}
      </ListState>

      {vendorsError && !["PGRST200", "PGRST204", "PGRST205", "42703", "42P01"].includes((vendorsError as any)?.code ?? "") && (
        <p role="status" className="text-xs text-muted-foreground">Vendor filters are unavailable right now.</p>
      )}

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(form) !== JSON.stringify(openedForm)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Menu" : "Publish Menu"}</DialogTitle>
            <DialogDescription>Officers see published menus instantly on the Den board.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => { e.preventDefault(); saveMutation.mutate() }}
            className="mt-2 space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="menu-title">Title *</Label>
              <Input id="menu-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Day 2 — Jollof Special" required />
            </div>
            <div className="grid grid-cols-2 large-text:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3">
              <div className="space-y-2">
                <Label htmlFor="menu-date">Date *</Label>
                <Input id="menu-date" type="date" value={form.menu_date} onChange={(e) => setForm({ ...form, menu_date: e.target.value })} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="menu-meal">Meal *</Label>
                <Select value={form.meal_type} onValueChange={(v) => setForm({ ...form, meal_type: v })}>
                  <SelectTrigger id="menu-meal"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MEAL_TYPES.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="menu-programme">Programme</Label>
              <Select value={form.program_id || "none"} onValueChange={(v) => setForm({ ...form, program_id: v === "none" ? "" : v })}>
                <SelectTrigger id="menu-programme"><SelectValue placeholder="General (no programme)" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">General (no programme)</SelectItem>
                  {programs.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="menu-vendor">Vendor</Label>
              <Select
                value={form.vendor_id || NO_VENDOR}
                onValueChange={(v) => setForm({ ...form, vendor_id: v === NO_VENDOR ? "" : v })}
              >
                <SelectTrigger id="menu-vendor"><SelectValue placeholder="No vendor" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_VENDOR}>No vendor</SelectItem>
                  {vendors
                    // A retired vendor stays selected on the menu it already supplies,
                    // but must not be pickable for a new one.
                    .filter(v => v.is_active || v.id === form.vendor_id)
                    .map(v => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.name}{v.is_active ? "" : " (retired)"}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="menu-items">Items (one per line) *</Label>
              <Textarea id="menu-items" rows={5} value={form.itemsText} onChange={(e) => setForm({ ...form, itemsText: e.target.value })} placeholder={"Jollof rice with grilled chicken\nFried plantain\nChapman"} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="menu-notes">Notes</Label>
              <Textarea id="menu-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Allergen info, serving times…" />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label htmlFor="menu-of-day">Menu of the Day</Label>
                <p className="text-xs text-muted-foreground">Pins this menu to the top of the Den board.</p>
              </div>
              <Switch id="menu-of-day" checked={form.is_menu_of_day} onCheckedChange={(v) => setForm({ ...form, is_menu_of_day: v })} />
            </div>
            <div className="flex gap-2 pt-1">
              <DialogClose className="flex-1">Cancel</DialogClose>
              <Button type="submit" className="flex-1" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? "Saving…" : editing ? "Save Changes" : "Publish"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
