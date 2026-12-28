"use client"

import { memo, useCallback, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { NativeSelect } from "@/components/journeys/FormParts"
import { SearchField, Section } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Field } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { PanelNotice, PanelRow } from "@/components/units/panel-parts"
import { ACTIVITY_METRICS, CALL_SIGN_CAP, type ActivityCounts } from "@/lib/officer-activity"
import { cn, normalizeOscarLabel } from "@/lib/utils"
import { notifyError, UserFacingError } from "@/lib/notify"
import { useAwardCategories } from "@/components/recognition/AwardsPanel"

type OfficerActivity = { id: string; full_name: string | null; oscar: string | null; team: string | null; counts: ActivityCounts; score: number }

const LIST = "min-w-0 overflow-hidden rounded-xl bg-card text-card-foreground [--sf:var(--card)]"
/** The three in front stand out by the size of their place and score, not by a colour. */
const front = (rank: number) => rank <= 3

const place = (row: OfficerActivity) => [normalizeOscarLabel(row.oscar), row.team].filter(Boolean).map((v) => String(v)).map((v) => v.charAt(0).toUpperCase() + v.slice(1)).join(", ")

/** Every active officer, twice (a list for phones, a table for wide screens), so it is drawn again only when the ranking changes, not at each letter of a nomination. */
const ActivityList = memo(function ActivityList({ rows, year, canNominate, awardOpen, onNominate }: {
  rows: (OfficerActivity & { rank: number })[]
  year: number
  canNominate: boolean
  /** An award is taking nominations. */
  awardOpen: boolean
  onNominate: (row: OfficerActivity) => void
}) {
  return (
    <>
      {/* Phones: the ranking and Nominate without sideways scrolling; the counts open underneath. */}
      <ol className={rows.length === 0 ? "hidden" : cn(LIST, "md:hidden")} aria-label={`Officers by activity in ${year}`}>
        {rows.map((row) => (
          <PanelRow key={row.id} className="py-2.5">
            <div className="flex items-center gap-3">
              <span className={cn("w-8 shrink-0 text-center tabular-nums", front(row.rank) ? "text-title-lg" : "text-body text-muted-foreground")}>{row.rank}</span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-row">{row.full_name ?? "Officer"}</p>
                {place(row) && <p className="break-words text-caption text-muted-foreground">{place(row)}</p>}
              </div>
              <p className={cn("shrink-0 tabular-nums", front(row.rank) ? "text-title" : "text-row")}><span className="sr-only">Score </span>{row.score}</p>
            </div>
            <div className="flex flex-wrap items-start justify-between gap-x-2 pl-11">
              <details className="min-w-0 flex-[1_1_9rem] text-body">
                <summary className="flex min-h-11 cursor-pointer items-center text-caption font-semibold text-muted-foreground">What makes up the score</summary>
                <dl className="space-y-2 pb-2">
                  {ACTIVITY_METRICS.map((m) => (
                    <div key={m.key} className="flex justify-between gap-3">
                      <dt className="min-w-0">{m.label}<span className="block text-caption text-muted-foreground">{m.hint}</span></dt>
                      <dd className="font-bold tabular-nums">{row.counts[m.key]}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              {canNominate && (
                <Button type="button" variant="outline" className="shrink-0" disabled={!awardOpen} aria-label={`Nominate ${row.full_name ?? "officer"}`} onClick={() => onNominate(row)}>Nominate</Button>
              )}
            </div>
          </PanelRow>
        ))}
      </ol>

      <div className={rows.length === 0 ? "hidden" : cn(LIST, "hidden md:block")}>
        <Table className="min-w-[960px]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-12 text-center">Place</TableHead>
              <TableHead>Officer</TableHead>
              <TableHead className="text-right">Score</TableHead>
              {ACTIVITY_METRICS.map((m) => <TableHead key={m.key} className="text-right" title={m.hint}>{m.label}</TableHead>)}
              {canNominate && <TableHead><span className="sr-only">Nominate</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className={cn("text-center tabular-nums", front(row.rank) ? "text-title" : "text-muted-foreground")}>{row.rank}</TableCell>
                <TableCell>
                  <p className="text-row">{row.full_name ?? "Officer"}</p>
                  {place(row) && <p className="text-caption text-muted-foreground">{place(row)}</p>}
                </TableCell>
                <TableCell className={cn("text-right tabular-nums", front(row.rank) ? "text-title" : "text-row")}>{row.score}</TableCell>
                {ACTIVITY_METRICS.map((m) => <TableCell key={m.key} className="text-right tabular-nums">{row.counts[m.key]}</TableCell>)}
                {canNominate && (
                  <TableCell className="text-right">
                    <Button type="button" size="sm" variant="outline" disabled={!awardOpen} aria-label={`Nominate ${row.full_name ?? "officer"}`} title={!awardOpen ? "Add an award with nominations open first" : undefined} onClick={() => onNominate(row)}>Nominate</Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  )
})

export default function ActivityBoard({ year, canNominate }: { year: number; canNominate: boolean }) {
  const supabase = createClient()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [nominating, setNominating] = useState<OfficerActivity | null>(null)
  const [categoryId, setCategoryId] = useState("")
  const [reason, setReason] = useState("")

  const activity = useQuery({
    queryKey: ["officer-activity", year],
    staleTime: 60_000,
    queryFn: async () => {
      const response = await fetch(`/api/recognition/activity?year=${year}`, { cache: "no-store" })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || "Activity could not be loaded")
      return body as { generatedAt: string; unavailable: string[]; officers: OfficerActivity[] }
    },
  })
  const categories = useAwardCategories(year)
  const open = (categories.data ?? []).filter((c) => c.status === "nominating")

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    const all = (activity.data?.officers ?? []).map((row, index) => ({ ...row, rank: index + 1 }))
    return term ? all.filter((row) => [row.full_name, row.oscar, row.team].some((v) => (v ?? "").toLowerCase().includes(term))) : all
  }, [activity.data, search])

  const nominate = useMutation({
    mutationFn: async () => {
      if (!nominating) return
      if (!categoryId) throw new UserFacingError("Choose the award")
      const { error } = await (supabase as any).from("award_nominees").insert({
        category_id: categoryId,
        user_id: nominating.id,
        reason: reason.trim() || null,
        // The record the nomination was based on, kept as it stood today.
        evidence: { year, score: nominating.score, counts: nominating.counts, generated_at: activity.data?.generatedAt ?? null },
      })
      if (error) {
        if (error.code === "23505") throw new UserFacingError(`${nominating.full_name} is already nominated for that award`)
        throw error
      }
    },
    onSuccess: () => {
      toast.success(`${nominating?.full_name} nominated`)
      setNominating(null); setReason(""); setCategoryId("")
      void queryClient.invalidateQueries({ queryKey: ["award-details"] })
    },
    onError: (error) => notifyError(error, "The nomination could not be saved"),
  })

  const onlyAward = open.length === 1 ? open[0].id : ""
  const startNomination = useCallback((row: OfficerActivity) => { setNominating(row); setCategoryId(onlyAward) }, [onlyAward])

  if (activity.isPending) return <div role="status" className="space-y-2"><span className="sr-only">Loading</span>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-16 w-full rounded-lg" />)}</div>
  if (activity.isError && !activity.data) return <ErrorState title="Activity could not be loaded" description={activity.error.message} onRetry={() => activity.refetch()} retrying={activity.isFetching} />

  const unavailable = activity.data.unavailable

  return (
    <div className="space-y-6">
      {activity.isError && <PanelNotice onRetry={() => { void activity.refetch() }} retrying={activity.isFetching}>The activity could not be refreshed and may be out of date.</PanelNotice>}

      <Section title="Officers by activity" count={search.trim() ? rows.length : activity.data.officers.length}>
        <SearchField label="Search officers" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Officer, Oscar or team" className="mb-3" />
        {canNominate && categories.data && open.length === 0 && <p className="mb-3 px-2 text-caption text-muted-foreground nav:px-0">To nominate an officer, first add an award on the Awards tab.</p>}

        {rows.length === 0 && <EmptyState title={search.trim() ? "No officers match that search" : "No activity recorded yet"} description={search.trim() ? "Try a different name, Oscar or team." : `Nothing has been counted for ${year}.`} />}

        <ActivityList rows={rows} year={year} canNominate={canNominate} awardOpen={open.length > 0} onNominate={startNomination} />
      </Section>

      <Section title="How the score is worked out">
        <div className={cn(LIST, "px-3.5 py-3")}>
          <p className="max-w-prose text-body">Counts come from what officers did in the app in {year}. Each count is multiplied by its weight and added up; call signs count up to {CALL_SIGN_CAP}.</p>
          <dl className="mt-3 grid gap-x-8 sm:grid-cols-2">
            {ACTIVITY_METRICS.map((m) => {
              const missing = unavailable.includes(m.key)
              return (
                <div key={m.key} className="flex items-baseline justify-between gap-3 border-t border-border py-2.5">
                  <dt className="min-w-0 text-body">{m.label}<span className="block text-caption text-muted-foreground">{m.hint}</span>{missing && <span className="block text-caption font-semibold text-warning-text">Could not be read this time and is left at zero</span>}</dt>
                  <dd className="shrink-0 text-row tabular-nums">× {m.weight}</dd>
                </div>
              )
            })}
          </dl>
        </div>
      </Section>

      <Dialog open={Boolean(nominating)} onOpenChange={(value) => { if (!value && !nominate.isPending) { setNominating(null); setReason("") } }} dirty={Boolean(reason.trim())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nominate {nominating?.full_name}</DialogTitle>
            <DialogDescription>Activity score {nominating?.score} for {year}. The counts behind it are saved with the nomination.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <Field id="nominate-award" label="Award" required>
              {(control) => (
                <NativeSelect {...control} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">Choose the award</option>
                  {open.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </NativeSelect>
              )}
            </Field>
            <Field id="nominate-reason" label="Why">
              {(control) => <Textarea {...control} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What the record shows" />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="button" size="lg" pending={nominate.isPending} onClick={() => nominate.mutate()}>Nominate</Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
