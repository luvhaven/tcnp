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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { Store, Plus, Pencil, Trash2, Phone, Mail, User, AlertCircle } from "lucide-react"
import VendorDetails, { Stars } from "@/components/den/VendorDetails"
import { VENDOR_SERVICE_CATEGORIES, ratingLabel, timesUsed, type VendorSummary } from "@/lib/den-inventory"
import { mustSave } from "@/lib/save-check"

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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            <Store className="h-5 w-5 text-primary" /> Vendors
          </h3>
          <p className="text-sm text-muted-foreground">
            Who supplies each menu. Retire a vendor instead of deleting it to keep past menus readable.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {retiredCount > 0 && (
            <div className="flex items-center gap-2">
              <Switch id="show-retired-vendors" checked={showRetired} onCheckedChange={setShowRetired} />
              <Label htmlFor="show-retired-vendors" className="text-caption text-muted-foreground">
                Show retired ({retiredCount})
              </Label>
            </div>
          )}
          {canEdit && (
            <Button size="sm" onClick={openCreate} className="gap-1">
              <Plus className="h-4 w-4" /> Add Vendor
            </Button>
          )}
        </div>
      </div>

      {notInstalled && !vendorsQuery.data ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-destructive/30 p-4 text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div>
            <p className="font-medium">Vendor directory is unavailable</p>
            <p className="text-muted-foreground">
              The vendor database migration has not been applied yet. Existing menu data remains available.
            </p>
          </div>
        </div>
      ) : (
        <ListState
          query={vendorsQuery}
          isEmpty={visible.length === 0}
          errorTitle="We couldn't load the vendors"
          skeleton={
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton h-32 rounded-xl" />)}
            </div>
          }
          empty={
            <div className="empty-state rounded-xl border">
              <Store className="h-10 w-10" aria-hidden="true" />
              <p className="font-medium">{retiredCount > 0 ? "Every vendor is retired" : "No vendors yet"}</p>
              <p className="text-sm text-muted-foreground">
                Add the caterers November orders from, then pick one when publishing a menu.
              </p>
            </div>
          }
        >
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <AnimatePresence>
            {visible.map(vendor => (
              <motion.div key={vendor.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <Card className={`card-hover h-full ${vendor.is_active ? "" : "opacity-60"}`}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <CardTitle className="truncate text-base">{vendor.name}</CardTitle>
                        <CardDescription className="mt-1 flex flex-wrap items-center gap-1">
                          {!vendor.is_active && <Badge variant="outline" className="text-caption uppercase">Retired</Badge>}
                          {vendor.cuisine_note && (
                            <span className="text-caption text-muted-foreground">{vendor.cuisine_note}</span>
                          )}
                        </CardDescription>
                      </div>
                      {(canEdit || canDelete) && (
                        <div className="flex shrink-0 gap-1">
                          {canEdit && (
                            <Button variant="ghost" size="icon" className="h-11 w-11 sm:h-8 sm:w-8" aria-label={`Edit ${vendor.name}`} onClick={() => openEdit(vendor)}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              variant="ghost" size="icon" className="h-11 w-11 text-destructive sm:h-8 sm:w-8" aria-label={`Delete ${vendor.name}`}
                              onClick={async () => {
                                const ok = await confirm({
                                  title: "Delete vendor?",
                                  message: `"${vendor.name}" will be removed. Menus that used it stay, with no vendor set. Retire it instead if you may order from them again.`,
                                  confirmText: "Delete vendor",
                                  variant: "destructive",
                                })
                                if (ok) deleteMutation.mutate(vendor.id)
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-1 pt-0 text-sm">
                    {vendor.contact_name && (
                      <p className="flex items-center gap-2 text-muted-foreground">
                        <User className="h-3.5 w-3.5 shrink-0" />{vendor.contact_name}
                      </p>
                    )}
                    {vendor.phone && (
                      <p className="flex items-center gap-2">
                        <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <a href={`tel:${vendor.phone}`} className="hover:underline">{vendor.phone}</a>
                      </p>
                    )}
                    {vendor.email && (
                      <p className="flex items-center gap-2">
                        <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <a href={`mailto:${vendor.email}`} className="truncate hover:underline">{vendor.email}</a>
                      </p>
                    )}
                    {!vendor.contact_name && !vendor.phone && !vendor.email && (
                      <p className="text-muted-foreground">No contact details recorded.</p>
                    )}
                    {(vendor.service_categories ?? []).length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {(vendor.service_categories ?? []).map(category => <Badge key={category} variant="secondary" className="font-normal">{category}</Badge>)}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
                        <Stars value={summaries?.get(vendor.id)?.average_rating ?? 0} size="h-3.5 w-3.5" />
                        <span className="truncate">
                          {ratingLabel(summaries?.get(vendor.id))}
                          {timesUsed(summaries?.get(vendor.id)) > 0 && ` · used ${timesUsed(summaries?.get(vendor.id))}×`}
                        </span>
                      </span>
                      <Button variant="outline" size="sm" className="h-7 shrink-0 text-caption" onClick={() => setDetailsOf(vendor)}>
                        Prices, SLA & ratings
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        </ListState>
      )}

      {/* Create / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen} dirty={JSON.stringify(form) !== JSON.stringify(openedForm)}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Vendor" : "Add Vendor"}</DialogTitle>
            <DialogDescription>Vendors can be picked when publishing a menu.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); saveMutation.mutate() }} className="mt-2 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="vendor-name">Name *</Label>
              <Input
                id="vendor-name" value={form.name} required
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Mama Put Kitchen"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vendor-contact">Contact person</Label>
              <Input
                id="vendor-contact" value={form.contact_name}
                onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
                placeholder="Who November calls"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="vendor-phone">Phone</Label>
                <Input
                  id="vendor-phone" type="tel" value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="0800 000 0000"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="vendor-email">Email</Label>
                <Input
                  id="vendor-email" type="email" value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="orders@vendor.com"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="vendor-cuisine">What they supply</Label>
              <Textarea
                id="vendor-cuisine" rows={2} value={form.cuisine_note}
                onChange={(e) => setForm({ ...form, cuisine_note: e.target.value })}
                placeholder="Continental, small chops, drinks…"
              />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Service categories</legend>
              <div className="flex flex-wrap gap-1.5">
                {VENDOR_SERVICE_CATEGORIES.map(category => {
                  const selected = form.service_categories.includes(category)
                  return (
                    <button
                      key={category}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setForm({ ...form, service_categories: selected ? form.service_categories.filter(value => value !== category) : [...form.service_categories, category] })}
                      className={`rounded-full border px-2.5 py-1 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {category}
                    </button>
                  )
                })}
              </div>
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor="vendor-sla">Service level agreed</Label>
              <Textarea
                id="vendor-sla" rows={3} value={form.sla_notes}
                onChange={(e) => setForm({ ...form, sla_notes: e.target.value })}
                placeholder="Delivery time, minimum notice, what happens if an order is late…"
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label htmlFor="vendor-active">Active</Label>
                <p className="text-caption text-muted-foreground">Retired vendors stay on past menus but cannot be picked.</p>
              </div>
              <Switch id="vendor-active" checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
            </div>
            <div className="flex gap-2 pt-1">
              <DialogClose className="flex-1">Cancel</DialogClose>
              <Button type="submit" className="flex-1" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? "Saving…" : editing ? "Save Changes" : "Add Vendor"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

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
