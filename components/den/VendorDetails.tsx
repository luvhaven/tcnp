"use client"

import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { Star, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { DEN_VENDOR_KEY, VENDOR_ENGAGEMENT_STATUS_LABEL, formatMoney, parseAmount, ratingLabel, type VendorEngagementStatus, type VendorSummary } from "@/lib/den-inventory"
import { notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

type VendorLite = { id: string; name: string; contact_name?: string | null; phone?: string | null; email?: string | null; cuisine_note: string | null; service_categories?: string[] | null; sla_notes?: string | null }

type Props = {
  vendor: VendorLite | null
  summary: VendorSummary | null
  /** May edit the price list and usage history (the roles that edit vendors). */
  canEdit: boolean
  /** May add their own rating (a Den member or a vendor editor). */
  canRate: boolean
  currentUserId: string | null
  programs: { id: string; name: string }[]
  selectedProgram: string // 'all' or a program id
  onClose: () => void
}

type PriceItem = { id: string; item: string; unit: string | null; price: number; currency: string; note: string | null }
type Engagement = { id: string; program_id: string | null; service: string; amount: number | null; currency: string; status: VendorEngagementStatus; notes: string | null; created_at: string }
type Rating = { id: string; program_id: string | null; rating: number; comment: string | null; created_by: string; created_at: string; author: { full_name: string | null } | null }

/** One part of the record, with a line above it. */
const PART = "mt-5 border-t border-border pt-4"

export function Stars({ value, onChange, size = "h-4 w-4" }: { value: number; onChange?: (next: number) => void; size?: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" role={onChange ? "radiogroup" : "img"} aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map(star => {
        const filled = star <= Math.round(value)
        const icon = <Star className={cn(size, filled ? "fill-foreground text-foreground" : "text-input")} aria-hidden="true" />
        return onChange ? (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={value === star}
            aria-label={`${star} ${star === 1 ? "star" : "stars"}`}
            onClick={() => onChange(star)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-md hover:bg-muted"
          >
            {icon}
          </button>
        ) : <span key={star}>{icon}</span>
      })}
    </span>
  )
}

/**
 * Everything the Den knows about one vendor beyond the contact card: what they
 * charge, the service level agreed, where they have been used, and how
 * officers rated them. Ratings are open to every officer; prices and spend to
 * the people who work with vendors.
 */
export default function VendorDetails({ vendor, onClose, ...props }: Props) {
  const [dirty, setDirty] = useState(false)
  return (
    <Dialog open={Boolean(vendor)} dirty={dirty} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-2xl">
        {/* A fresh copy per vendor: a price typed for one must never be waiting on the next. */}
        {vendor && <VendorRecord key={vendor.id} vendor={vendor} onDirtyChange={setDirty} {...props} />}
      </DialogContent>
    </Dialog>
  )
}

function VendorRecord({ vendor, summary, canEdit, canRate, currentUserId, programs, selectedProgram, onDirtyChange }: Omit<Props, "vendor" | "onClose"> & {
  vendor: VendorLite
  onDirtyChange: (dirty: boolean) => void
}) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const vendorId = vendor.id

  const [price, setPrice] = useState({ item: "", unit: "", price: "" })
  const [usage, setUsage] = useState({ service: "", amount: "", status: "planned" as VendorEngagementStatus })
  const [rating, setRating] = useState({ stars: 0, comment: "" })

  const dirty = [price.item, price.unit, price.price, usage.service, usage.amount, rating.comment].some(value => value.trim()) || rating.stars > 0
  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])

  const programName = (id: string | null) => programs.find(program => program.id === id)?.name ?? null
  const programForNew = selectedProgram === "all" ? null : selectedProgram
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: DEN_VENDOR_KEY })
    queryClient.invalidateQueries({ queryKey: ["vendors", "summaries"] })
  }

  const prices = useQuery({
    queryKey: [...DEN_VENDOR_KEY, "prices", vendorId],
    queryFn: async () => {
      const { data, error } = await db.from("vendor_price_items").select("id, item, unit, price, currency, note").eq("vendor_id", vendorId).order("item")
      if (error) throw error
      return (data ?? []) as PriceItem[]
    },
  })
  const engagements = useQuery({
    queryKey: [...DEN_VENDOR_KEY, "engagements", vendorId],
    queryFn: async () => {
      const { data, error } = await db.from("vendor_engagements").select("id, program_id, service, amount, currency, status, notes, created_at").eq("vendor_id", vendorId).order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as Engagement[]
    },
  })
  const ratings = useQuery({
    queryKey: [...DEN_VENDOR_KEY, "ratings", vendorId],
    queryFn: async () => {
      const { data, error } = await db.from("vendor_ratings")
        .select("id, program_id, rating, comment, created_by, created_at, author:users!vendor_ratings_created_by_fkey(full_name)")
        .eq("vendor_id", vendorId).order("created_at", { ascending: false })
      if (error) throw error
      return (data ?? []) as Rating[]
    },
  })

  const mutate = useMutation({
    mutationFn: async (action: { run: () => PromiseLike<{ error: unknown; data?: unknown }>; done: string; needRow?: boolean; saved?: () => void; undo?: () => void }) => {
      const { error, data } = await action.run()
      if (error) throw error
      if (action.needRow && !(data as unknown[] | null)?.length) throw new UserFacingError("You are not allowed to change this.")
      return action
    },
    // The form empties only once its entry is stored; a failed save keeps it.
    onSuccess: ({ done, saved, undo }) => {
      saved?.()
      refresh()
      toast.success(done, undo && { action: { label: "Undo", onClick: undo } })
    },
    onError: (error: any) => {
      if (error?.code === "23505") toast.error("You have already rated this vendor for that programme")
      else notifyError(error, "Could not save this")
    },
  })

  const addPrice = () => {
    const amount = parseAmount(price.price, { allowZero: true })
    if (!price.item.trim() || amount == null) { toast.error("Enter the item and a price"); return }
    mutate.mutate({
      run: () => db.from("vendor_price_items").insert([{ vendor_id: vendorId, item: price.item.trim(), unit: price.unit.trim() || null, price: amount, updated_by: currentUserId }]),
      done: "Price added",
      saved: () => setPrice({ item: "", unit: "", price: "" }),
    })
  }
  const addUsage = () => {
    const amount = usage.amount.trim() ? parseAmount(usage.amount, { allowZero: true }) : null
    if (!usage.service.trim() || (usage.amount.trim() && amount == null)) { toast.error("Say what they supplied, and check the amount"); return }
    mutate.mutate({
      run: () => db.from("vendor_engagements").insert([{ vendor_id: vendorId, program_id: programForNew, service: usage.service.trim(), amount, status: usage.status, created_by: currentUserId }]),
      done: "Added to this vendor's history",
      saved: () => setUsage({ service: "", amount: "", status: "planned" }),
    })
  }
  const addRating = () => {
    if (rating.stars < 1) { toast.error("Choose a number of stars"); return }
    mutate.mutate({
      run: () => db.from("vendor_ratings").insert([{ vendor_id: vendorId, program_id: programForNew, rating: rating.stars, comment: rating.comment.trim() || null, created_by: currentUserId }]),
      done: "Rating saved",
      saved: () => setRating({ stars: 0, comment: "" }),
    })
  }
  const removeRating = (id: string) =>
    mutate.mutate({ run: () => db.from("vendor_ratings").delete().eq("id", id).select("id"), done: "Rating removed", needRow: true })
  const removePrice = ({ id, ...row }: PriceItem) => mutate.mutate({
    run: () => db.from("vendor_price_items").delete().eq("id", id).select("id"),
    done: `Price for ${row.item} removed`,
    needRow: true,
    undo: () => mutate.mutate({
      run: () => db.from("vendor_price_items").insert([{ ...row, vendor_id: vendorId, updated_by: currentUserId }]),
      done: "Price put back",
    }),
  })

  const categories = vendor.service_categories ?? []

  const statuses = (Object.keys(VENDOR_ENGAGEMENT_STATUS_LABEL) as VendorEngagementStatus[]).map(status => <SelectItem key={status} value={status}>{VENDOR_ENGAGEMENT_STATUS_LABEL[status]}</SelectItem>)
  const forProgramme = programForNew ? programName(programForNew) ?? "this programme" : null

  return (
    <>
      <DialogHeader>
        <DialogTitle>{vendor.name}</DialogTitle>
        <DialogDescription>{[vendor.cuisine_note, ...categories].filter(Boolean).join(", ") || "Nothing recorded about what they supply."}</DialogDescription>
      </DialogHeader>

      <dl className="mt-3 divide-y divide-border">
        {([
          ["Rating", <span key="rating" className="flex flex-wrap items-center gap-x-2 gap-y-1"><Stars value={summary?.average_rating ?? 0} />{ratingLabel(summary)}</span>],
          ["Contact", vendor.contact_name],
          ["Phone", vendor.phone && <a key="phone" href={`tel:${vendor.phone}`} className="-my-2 inline-flex min-h-11 items-center tabular-nums underline underline-offset-4">{vendor.phone}</a>],
          ["Email", vendor.email && <a key="email" href={`mailto:${vendor.email}`} className="-my-2 inline-flex min-h-11 items-center break-all underline underline-offset-4">{vendor.email}</a>],
        ] as [string, React.ReactNode][]).filter(([, value]) => Boolean(value)).map(([name, value]) => (
          <div key={name} className="flex min-h-12 items-center gap-3 py-2">
            <dt className="w-20 shrink-0 text-caption text-muted-foreground">{name}</dt>
            <dd className="min-w-0 flex-1 break-words text-row">{value}</dd>
          </div>
        ))}
      </dl>

      <section className={PART}>
        <h3 className="text-title-sm">Service level agreed</h3>
        <p className="mt-1 whitespace-pre-line break-words text-body">
          {vendor.sla_notes || <span className="text-muted-foreground">Nothing recorded. Edit the vendor to add delivery times, minimum notice and what happens when an order is late.</span>}
        </p>
      </section>

      <section className={PART}>
        <h3 className="text-title-sm">Price list</h3>
        <ListState
          query={prices}
          isEmpty={(prices.data ?? []).length === 0}
          errorTitle="The prices did not load"
          skeleton={<Skeleton className="mt-2 h-12 rounded-lg" />}
          empty={<p className="mt-1 text-body text-muted-foreground">No prices recorded. The Den, vendor editors and leadership can see them.</p>}
        >
          <ul className="divide-y divide-border">
            {(prices.data ?? []).map(row => (
              <li key={row.id} className="flex min-h-12 items-center gap-2 py-1 text-body">
                <span className="min-w-0 flex-1 break-words">{row.item}{row.unit && <span className="text-muted-foreground">, {row.unit}</span>}</span>
                <span className="shrink-0 font-bold tabular-nums">{formatMoney(row.price, row.currency)}</span>
                {canEdit && (
                  <Button type="button" aria-label={`Remove price for ${row.item}`} variant="ghost" size="icon" className="text-destructive-text" disabled={mutate.isPending} onClick={() => removePrice(row)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </ListState>
        {canEdit && (
          <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_7rem_9rem_auto]" onSubmit={(event) => { event.preventDefault(); addPrice() }}>
            <Input aria-label="Item" placeholder="Item, such as Jollof rice" value={price.item} onChange={(event) => setPrice({ ...price, item: event.target.value })} />
            <Input aria-label="Unit" placeholder="per plate" value={price.unit} onChange={(event) => setPrice({ ...price, unit: event.target.value })} />
            <Input aria-label="Price in naira" inputMode="decimal" placeholder="Price (NGN)" value={price.price} onChange={(event) => setPrice({ ...price, price: event.target.value })} />
            <Button type="submit" variant="outline" disabled={mutate.isPending}>Add</Button>
          </form>
        )}
      </section>

      <section className={PART}>
        <h3 className="text-title-sm">Where they have been used</h3>
        <ListState
          query={engagements}
          isEmpty={(engagements.data ?? []).length === 0}
          errorTitle="Where they were used did not load"
          skeleton={<Skeleton className="mt-2 h-12 rounded-lg" />}
          empty={
            <p className="mt-1 text-body text-muted-foreground">
              Nothing recorded{summary?.menu_count ? `, though ${summary.menu_count} ${summary.menu_count === 1 ? "menu names" : "menus name"} this vendor` : ""}. The Den, vendor editors and leadership can see it.
            </p>
          }
        >
          <ul className="divide-y divide-border">
            {(engagements.data ?? []).map(row => (
              <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <span className="min-w-0 flex-1 basis-48 break-words">
                  <span className="block text-row">{row.service}</span>
                  <span className="block text-caption text-muted-foreground">{programName(row.program_id) ?? "No programme"}, {format(new Date(row.created_at), "d MMM yyyy")}</span>
                </span>
                {row.amount != null && <span className="shrink-0 text-row tabular-nums">{formatMoney(row.amount, row.currency)}</span>}
                {canEdit ? (
                  <Select value={row.status} onValueChange={(value) => mutate.mutate({ run: () => db.from("vendor_engagements").update({ status: value }).eq("id", row.id).select("id"), done: "Status updated", needRow: true })}>
                    <SelectTrigger className="h-11 w-36 shrink-0" aria-label={`Status of ${row.service}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{statuses}</SelectContent>
                  </Select>
                ) : <Badge variant="secondary" className="shrink-0">{VENDOR_ENGAGEMENT_STATUS_LABEL[row.status]}</Badge>}
              </li>
            ))}
          </ul>
        </ListState>
        {canEdit && (
          <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_9rem_9rem_auto]" onSubmit={(event) => { event.preventDefault(); addUsage() }}>
            <Input aria-label="What they supplied" placeholder={forProgramme ? `Supplied for ${forProgramme}` : "What they supplied"} value={usage.service} onChange={(event) => setUsage({ ...usage, service: event.target.value })} />
            <Input aria-label="Amount in naira" inputMode="decimal" placeholder="Amount (NGN)" value={usage.amount} onChange={(event) => setUsage({ ...usage, amount: event.target.value })} />
            <Select value={usage.status} onValueChange={(value) => setUsage({ ...usage, status: value as VendorEngagementStatus })}>
              <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>{statuses}</SelectContent>
            </Select>
            <Button type="submit" variant="outline" disabled={mutate.isPending}>Add</Button>
          </form>
        )}
      </section>

      <section className={PART}>
        <h3 className="text-title-sm">Ratings</h3>
        {canRate && (
          <form className="mt-2 space-y-3 rounded-lg bg-muted p-3.5 [--sf:var(--muted)]" onSubmit={(event) => { event.preventDefault(); addRating() }}>
            <div className="flex flex-wrap items-center gap-x-3">
              <span className="text-row">Your rating{forProgramme ? ` for ${forProgramme}` : ""}</span>
              <Stars value={rating.stars} onChange={(stars) => setRating({ ...rating, stars })} size="h-6 w-6" />
            </div>
            <Textarea aria-label="Comment" rows={2} maxLength={500} placeholder="What should the next team know about ordering from them?" value={rating.comment} onChange={(event) => setRating({ ...rating, comment: event.target.value })} />
            <div className="flex justify-end"><Button type="submit" variant="dark" disabled={mutate.isPending || rating.stars < 1}>Save rating</Button></div>
          </form>
        )}
        <ListState
          query={ratings}
          isEmpty={(ratings.data ?? []).length === 0}
          errorTitle="The ratings did not load"
          skeleton={<Skeleton className="mt-2 h-12 rounded-lg" />}
          empty={<p className="mt-2 text-body text-muted-foreground">No ratings yet.</p>}
        >
          <ul className="divide-y divide-border">
            {(ratings.data ?? []).map(row => (
              <li key={row.id} className="flex items-start gap-2 py-3">
                <div className="min-w-0 flex-1 break-words">
                  <Stars value={row.rating} />
                  {row.comment && <p className="mt-1 whitespace-pre-line text-body">{row.comment}</p>}
                  <p className="mt-0.5 text-caption text-muted-foreground">
                    {[row.author?.full_name ?? "An officer", format(new Date(row.created_at), "d MMM yyyy"), programName(row.program_id)].filter(Boolean).join(", ")}
                  </p>
                </div>
                {row.created_by === currentUserId && (
                  <Button type="button" aria-label="Remove your rating" variant="ghost" size="icon" className="-mt-2 text-destructive-text" onClick={() => removeRating(row.id)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </ListState>
      </section>
    </>
  )
}
