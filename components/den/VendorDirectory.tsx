"use client"

import { useMemo, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Check, MoreHorizontal, Phone } from "lucide-react"
import VendorDetails from "@/components/den/VendorDetails"
import { VENDOR_SERVICE_CATEGORIES, ratingLabel, timesUsed, type VendorSummary } from "@/lib/den-inventory"
import { mustSave } from "@/lib/save-check"
import { FormWindow, Notice, Pair } from "@/components/nests/parts"
import { Row, Rows, Section } from "@/components/route/PageParts"
import { useHoodAction } from "@/components/den/hood-action"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"

// ─── Singleton client ───
const supabase = createClient()

export type Vendor = {
  id: string
  name: string
  contact_name: string | null
  phone: string | null
  email: string | null
  cuisine_note: string | null
  is_active: boolean
  created_by: string | null
  /** Added by the vendors-and-inventory migration; absent before it is applied. */
  service_categories?: string[] | null
  sla_notes?: string | null
}

type Props = {
  /** May add and edit vendors (can_edit_vendors()). */
  canEdit: boolean
  /** May delete a vendor: Command or the Den, Nest or Welfare head. Defaults to canEdit. */
  canDelete?: boolean
  currentUserId?: string | null
  /** May add a rating: a Den member or a vendor editor. */
  canRate?: boolean
  programs?: { id: string; name: string }[]
  selectedProgram?: string
}

const emptyForm = {
  name: "",
  contact_name: "",
  phone: "",
  email: "",
  cuisine_note: "",
  is_active: true,
  service_categories: [] as string[],
  sla_notes: "",
}

export default function VendorDirectory({ canEdit, canDelete = canEdit, currentUserId, canRate = false, programs = [], selectedProgram = "all" }: Props) {
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Vendor | null>(null)
  const [showRetired, setShowRetired] = useState(false)
  const [form, setForm] = useState(emptyForm)
  // What the form opened with, to tell whether closing it would lose anything.
  const [openedForm, setOpenedForm] = useState(emptyForm)
  const [detailsOf, setDetailsOf] = useState<Vendor | null>(null)

  const vendorsQuery = useQuery({
    queryKey: ["vendors"],
    queryFn: async () => {
      // `vendors` is newer than types/supabase.ts, which is missing ~25 tables
      // from the Sept 2026 migrations — same cast as training/page.tsx:136.
      const { data, error } = await (supabase as any)
        .from("vendors")
        .select("*")
        .order("name")
      if (error) throw error
      return (data ?? []) as Vendor[]
    },
  })

  const vendors = useMemo(() => vendorsQuery.data ?? [], [vendorsQuery.data])
  const notInstalled = ["PGRST205", "42P01"].includes((vendorsQuery.error as { code?: string } | null)?.code ?? "")

  // Ratings and usage per vendor. A failure here (or the function not existing
  // yet) must never take the directory down with it, so it resolves to empty.
  const { data: summaries } = useQuery({
    queryKey: ["vendors", "summaries"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("vendor_summaries")
      if (error) return new Map<string, VendorSummary>()
      return new Map<string, VendorSummary>(((data ?? []) as VendorSummary[]).map(row => [row.vendor_id, row]))
    },
  })
  // Only send the newer columns once the table is known to have them.
  const hasExtendedColumns = vendors.length === 0 || vendors.some(vendor => "service_categories" in vendor)

  const visible = useMemo(
    () => vendors.filter(v => showRetired || v.is_active),
    [vendors, showRetired]
  )
  const retiredCount = useMemo(() => vendors.filter(v => !v.is_active).length, [vendors])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const name = form.name.trim()
      if (!name) throw new UserFacingError("Vendor name is required")
      const payload = {
        name,
        contact_name: form.contact_name.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        cuisine_note: form.cuisine_note.trim() || null,
        is_active: form.is_active,
        updated_at: new Date().toISOString(),
        ...(hasExtendedColumns ? { service_categories: form.service_categories, sla_notes: form.sla_notes.trim() || null } : {}),
      }
      if (editing) {
        await mustSave((supabase as any).from("vendors").update(payload).eq("id", editing.id).select("id"))
      } else {
        const { error } = await (supabase as any)
          .from("vendors")
          .insert({ ...payload, created_by: currentUserId ?? null })
        if (error) throw error
      }
    },
    onSuccess: () => {
      toast.success(editing ? "Vendor updated" : "Vendor added")
      setDialogOpen(false)
      setEditing(null)
      queryClient.invalidateQueries({ queryKey: ["vendors"] })
      // A renamed or retired vendor changes how menu cards read.
      queryClient.invalidateQueries({ queryKey: ["program-menus"] })
    },
    onError: (err: any) => {
      // The case-insensitive unique index is the likeliest failure here, and
      // "duplicate key value violates unique constraint" tells an officer nothing.
      if (err?.code === "23505" || /duplicate key/i.test(err?.message ?? "")) {
        toast.error("A vendor with that name already exists")
      } else {
        notifyError(err, "Failed to save vendor")
      }
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave((supabase as any).from("vendors").delete().eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Vendor removed")
      queryClient.invalidateQueries({ queryKey: ["vendors"] })
      queryClient.invalidateQueries({ queryKey: ["program-menus"] })
    },
    onError: (err: any) => notifyError(err, "Failed to delete vendor"),
  })

  const openCreate = () => {
    setEditing(null)
    setForm(emptyForm)
    setOpenedForm(emptyForm)
    setDialogOpen(true)
  }

  const openEdit = (vendor: Vendor) => {
    setEditing(vendor)
    const values = {
      name: vendor.name,
      contact_name: vendor.contact_name ?? "",
      phone: vendor.phone ?? "",
      email: vendor.email ?? "",
      cuisine_note: vendor.cuisine_note ?? "",
      is_active: vendor.is_active,
      service_categories: vendor.service_categories ?? [],
      sla_notes: vendor.sla_notes ?? "",
    }
    setForm(values)
    setOpenedForm(values)
    setDialogOpen(true)
  }

  useHoodAction(canEdit ? "Add vendor" : null, openCreate)

  return (
    <div className="space-y-4">
      {notInstalled && !vendorsQuery.data ? (
        <Notice>The vendor list is not set up here yet. Menus already published stay available.</Notice>
      ) : (
        <Section
          title="Vendors"
          count={vendorsQuery.data ? visible.length : undefined}
          actions={retiredCount > 0 && (
            <label htmlFor="show-retired-vendors" className="flex min-h-11 cursor-pointer items-center gap-2.5 text-caption">
              Show {retiredCount} retired
              <Switch id="show-retired-vendors" checked={showRetired} onCheckedChange={setShowRetired} />
            </label>
          )}
        >
          <ListState
            query={vendorsQuery}
            isEmpty={visible.length === 0}
            errorTitle="The vendors did not load"
            empty={<EmptyState title={retiredCount > 0 ? "Every vendor is retired" : "No vendors yet"} description="Add the caterers the Den orders from, then pick one when publishing a menu." />}
          >
            <Rows>
              {visible.map(vendor => {
                const summary = summaries?.get(vendor.id)
                const used = timesUsed(summary)
                return (
                  <Row
                    key={vendor.id}
                    title={<>{vendor.name}{!vendor.is_active && <span className="font-normal text-muted-foreground"> (retired)</span>}</>}
                    detail={<>
                      {vendor.cuisine_note && <span className="block">{vendor.cuisine_note}</span>}
                      <span className="block">{[ratingLabel(summary), used > 0 && `used ${used} ${used === 1 ? "time" : "times"}`].filter(Boolean).join(", ")}</span>
                    </>}
                    onOpen={() => setDetailsOf(vendor)}
                    menu={(
                      <>
                        {vendor.phone && (
                          <a href={`tel:${vendor.phone}`} aria-label={`Call ${vendor.name} on ${vendor.phone}`} className="grid h-11 w-11 place-items-center rounded-md hover:bg-muted">
                            <Phone className="h-5 w-5" aria-hidden="true" />
                          </a>
                        )}
                        {(canEdit || canDelete) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button type="button" variant="ghost" size="icon" aria-label={`More for ${vendor.name}`}><MoreHorizontal aria-hidden="true" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {canEdit && <DropdownMenuItem onSelect={() => openEdit(vendor)}>Edit vendor</DropdownMenuItem>}
                              {canDelete && (
                                <DropdownMenuItem
                                  className="text-destructive-text"
                                  onSelect={async () => {
                                    const ok = await confirm({
                                      title: "Delete vendor?",
                                      message: `"${vendor.name}" will be removed. Menus that used it stay, with no vendor set. Retire it instead if you may order from them again.`,
                                      confirmText: "Delete vendor",
                                      variant: "destructive",
                                    })
                                    if (ok) deleteMutation.mutate(vendor.id)
                                  }}
                                >
                                  Delete vendor
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </>
                    )}
                  />
                )
              })}
            </Rows>
          </ListState>
        </Section>
      )}

      <FormWindow
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? "Edit vendor" : "Add a vendor"}
        description="Vendors can be picked when publishing a menu."
        dirty={JSON.stringify(form) !== JSON.stringify(openedForm)}
        onSubmit={() => saveMutation.mutate()}
        pending={saveMutation.isPending}
        submitLabel={editing ? "Save changes" : "Add vendor"}
      >
        <Field id="vendor-name" label="Name" required>{control => <Input {...control} value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Mama Put Kitchen" />}</Field>
        <Field id="vendor-contact" label="Contact person">{control => <Input {...control} value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} />}</Field>
        <Pair>
          <Field id="vendor-phone" label="Phone">{control => <Input {...control} type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="0800 000 0000" />}</Field>
          <Field id="vendor-email" label="Email">{control => <Input {...control} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="orders@vendor.com" />}</Field>
        </Pair>
        <Field id="vendor-cuisine" label="What they supply">{control => <Textarea {...control} rows={2} value={form.cuisine_note} onChange={(e) => setForm({ ...form, cuisine_note: e.target.value })} placeholder="Continental, small chops, drinks" />}</Field>
        <fieldset>
          <legend className="text-row">Service categories</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {VENDOR_SERVICE_CATEGORIES.map(category => {
              const selected = form.service_categories.includes(category)
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setForm({ ...form, service_categories: selected ? form.service_categories.filter(value => value !== category) : [...form.service_categories, category] })}
                  className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-md border-[1.5px] px-3 text-body", selected ? "border-foreground bg-foreground font-semibold text-card" : "border-input hover:bg-muted")}
                >
                  {selected && <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />}
                  {category}
                </button>
              )
            })}
          </div>
        </fieldset>
        <Field id="vendor-sla" label="Service level agreed">{control => <Textarea {...control} rows={3} value={form.sla_notes} onChange={(e) => setForm({ ...form, sla_notes: e.target.value })} placeholder="Delivery time, minimum notice, what happens if an order is late" />}</Field>
        <label htmlFor="vendor-active" className="flex min-h-12 cursor-pointer items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-row">Active</span>
            <span className="block text-caption text-muted-foreground">Retired vendors stay on past menus but cannot be picked.</span>
          </span>
          <Switch id="vendor-active" checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
        </label>
      </FormWindow>

      <VendorDetails
        vendor={detailsOf}
        summary={detailsOf ? summaries?.get(detailsOf.id) ?? null : null}
        canEdit={canEdit}
        canRate={canRate || canEdit}
        currentUserId={currentUserId ?? null}
        programs={programs}
        selectedProgram={selectedProgram}
        onClose={() => setDetailsOf(null)}
      />
    </div>
  )
}
