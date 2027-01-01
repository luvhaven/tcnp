"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ListState } from "@/components/ui/list-state"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Plus, Trash2 } from "lucide-react"
import { formatLagosDate, todayInLagos } from "@/lib/lagos-date"
import { mustSave, NOTHING_SAVED } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"
import { Choice, FormWindow, Notice, Pair, RecordRow } from "@/components/nests/parts"
import { Rows, Section } from "@/components/route/PageParts"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"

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

  const mealLabel = (meal: string) => MEAL_TYPES.find(m => m.value === meal)?.label ?? meal

  const menuRow = (menu: ProgramMenu) => (
    <RecordRow
      key={menu.id}
      title={menu.title}
      state={menu.is_menu_of_day ? <Badge variant="info">Menu of the day</Badge> : undefined}
      actions={(canEdit || canDelete) && (
        <>
          {canEdit && <Button type="button" variant="outline" size="sm" aria-label={`Edit menu ${menu.title}`} onClick={() => openEdit(menu)}>Edit</Button>}
          {canDelete && (
            <Button
              type="button" variant="ghost" size="icon" className="text-destructive-text" aria-label={`Delete menu ${menu.title}`}
              onClick={async () => {
                const ok = await confirm({ title: "Delete menu?", message: `"${menu.title}" will be removed for everyone. Orders already taken from it are kept.`, confirmText: "Delete menu", variant: "destructive" })
                if (ok) deleteMutation.mutate(menu.id)
              }}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          )}
        </>
      )}
    >
      <p>
        <span className="font-semibold text-foreground">{mealLabel(menu.meal_type)}{menu.menu_date !== today && `, ${formatLagosDate(menu.menu_date, menu.menu_date)}`}</span>
        {menu.programs?.name && `, ${menu.programs.name}`}
        {menu.vendors?.name && `, from ${menu.vendors.name}${menu.vendors.is_active === false ? " (retired)" : ""}`}
      </p>
      {menu.items.length > 0
        ? <ul className="list-disc space-y-0.5 pl-5 text-body text-foreground">{menu.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
        : <p>No items listed.</p>}
      {menu.notes && <p className="whitespace-pre-line">{menu.notes}</p>}
    </RecordRow>
  )

  return (
    <div className="space-y-4">
      <Section
        title="Menus today"
        count={menusQuery.data ? menuOfDay.length : undefined}
        actions={(
          <>
            {vendors.length > 0 && (
              <Select value={vendorFilter} onValueChange={setVendorFilter}>
                <SelectTrigger className="h-11 w-auto min-w-[10rem] max-w-full" aria-label="Which vendor's menus"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All vendors</SelectItem>
                  <SelectItem value={NO_VENDOR}>No vendor set</SelectItem>
                  {vendors.map(v => <SelectItem key={v.id} value={v.id}>{v.name}{v.is_active ? "" : " (retired)"}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            {canEdit && <Button type="button" variant="outline" onClick={openCreate}><Plus aria-hidden="true" />Add menu</Button>}
          </>
        )}
      >
        <ListState
          query={menusQuery}
          isEmpty={menuOfDay.length === 0}
          errorTitle="The menus did not load"
          empty={<EmptyState title={filtered.length === 0 ? "No menus published" : "No menu for today"} description="Welfare and November (Den) publish the menus here." />}
        >
          <Rows>{menuOfDay.map(menuRow)}</Rows>
        </ListState>
      </Section>

      {upcoming.length > 0 && <Section title="Other days" count={upcoming.length}><Rows>{upcoming.map(menuRow)}</Rows></Section>}

      {vendorsError && !["PGRST200", "PGRST204", "PGRST205", "42703", "42P01"].includes((vendorsError as any)?.code ?? "") && (
        <Notice>The vendors could not be loaded, so menus cannot be filtered by vendor.</Notice>
      )}

      <FormWindow
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? "Edit menu" : "Add a menu"}
        description="The team sees a menu as soon as it is published."
        dirty={JSON.stringify(form) !== JSON.stringify(openedForm)}
        onSubmit={() => saveMutation.mutate()}
        pending={saveMutation.isPending}
        submitLabel={editing ? "Save changes" : "Publish menu"}
      >
        <Field id="menu-title" label="Title" required>{control => <Input {...control} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Day 2, Jollof special" required />}</Field>
        <Pair>
          <Field id="menu-date" label="Date" required>{control => <Input {...control} type="date" value={form.menu_date} onChange={(e) => setForm({ ...form, menu_date: e.target.value })} required />}</Field>
          <Choice id="menu-meal" label="Meal" required value={form.meal_type} onChange={(meal_type) => setForm({ ...form, meal_type })} options={MEAL_TYPES.map(m => ({ value: m.value, label: m.label }))} />
        </Pair>
        <Choice id="menu-programme" label="Programme" value={form.program_id} onChange={(program_id) => setForm({ ...form, program_id })} none="General, for any programme" options={programs.map(p => ({ value: p.id, label: p.name }))} />
        <Choice
          id="menu-vendor" label="Vendor" value={form.vendor_id} onChange={(vendor_id) => setForm({ ...form, vendor_id })} none="No vendor"
          // A retired vendor stays selected on the menu it already supplies,
          // but must not be pickable for a new one.
          options={vendors.filter(v => v.is_active || v.id === form.vendor_id).map(v => ({ value: v.id, label: `${v.name}${v.is_active ? "" : " (retired)"}` }))}
        />
        <Field id="menu-items" label="Items" hint="One on each line." required>{control => <Textarea {...control} rows={5} value={form.itemsText} onChange={(e) => setForm({ ...form, itemsText: e.target.value })} placeholder={"Jollof rice with grilled chicken\nFried plantain\nChapman"} required />}</Field>
        <Field id="menu-notes" label="Notes">{control => <Textarea {...control} rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Allergens, serving times" />}</Field>
        <label htmlFor="menu-of-day" className="flex min-h-12 cursor-pointer items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-row">Menu of the day</span>
            <span className="block text-caption text-muted-foreground">Shown first among the day&apos;s menus.</span>
          </span>
          <Switch id="menu-of-day" checked={form.is_menu_of_day} onCheckedChange={(v) => setForm({ ...form, is_menu_of_day: v })} />
        </label>
      </FormWindow>
    </div>
  )
}
