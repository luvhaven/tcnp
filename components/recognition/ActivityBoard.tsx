"use client"

import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Award, Search } from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ErrorState } from "@/components/ui/error-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { ACTIVITY_METRICS, CALL_SIGN_CAP, type ActivityCounts } from "@/lib/officer-activity"
import { normalizeOscarLabel } from "@/lib/utils"
import { notifyError, UserFacingError } from "@/lib/notify"
import { useAwardCategories } from "@/components/recognition/AwardsPanel"

type OfficerActivity = { id: string; full_name: string | null; oscar: string | null; team: string | null; counts: ActivityCounts; score: number }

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

  const startNomination = (row: OfficerActivity) => { setNominating(row); setCategoryId(open.length === 1 ? open[0].id : "") }

  if (activity.isPending) return <div className="space-y-2">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
  if (activity.isError) return <ErrorState title="Activity could not be loaded" description={activity.error.message} onRetry={() => activity.refetch()} retrying={activity.isFetching} />

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">How the score is worked out</CardTitle>
          <CardDescription>Counts come from what officers did in the app in {year}. Score = the sum of each count × its weight; call signs count up to {CALL_SIGN_CAP}.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-1.5">
          {ACTIVITY_METRICS.map((m) => (
            <Badge key={m.key} variant="outline" title={m.hint} className={activity.data.unavailable.includes(m.key) ? "line-through opacity-60" : ""}>
              {m.label} × {m.weight}
            </Badge>
          ))}
          {activity.data.unavailable.length > 0 && <p className="w-full text-caption text-muted-foreground">Struck-through counts could not be read this time and are left at zero.</p>}
        </CardContent>
      </Card>

      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search officer, Oscar or team" className="pl-9" aria-label="Search officers" />
      </div>

      {rows.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{search.trim() ? "No officers match that search." : "No activity recorded yet."}</p>}
      {canNominate && categories.data && open.length === 0 && <p className="text-sm text-muted-foreground">To nominate an officer, first add an award on the Awards tab.</p>}

      {/* Phones: the ranking and Nominate without sideways scrolling; the counts open underneath. */}
      <ol className="space-y-2 md:hidden" aria-label={`Officers by activity in ${year}`}>
        {rows.map((row) => (
          <li key={row.id} className="rounded-xl border p-3">
            <div className="flex items-center gap-3">
              <span className="w-7 shrink-0 text-right text-sm tabular-nums text-muted-foreground">{row.rank}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{row.full_name ?? "Officer"}</p>
                <p className="truncate text-caption capitalize text-muted-foreground">{[normalizeOscarLabel(row.oscar), row.team].filter(Boolean).join(" · ")}</p>
              </div>
              <p className="shrink-0 text-lg font-semibold tabular-nums"><span className="sr-only">Score </span>{row.score}</p>
            </div>
            <div className="mt-1 flex items-start justify-between gap-2">
              <details className="min-w-0 flex-1 text-sm">
                <summary className="flex min-h-11 cursor-pointer items-center text-caption font-medium text-muted-foreground">What makes up the score</summary>
                <dl className="space-y-1.5 pb-1">
                  {ACTIVITY_METRICS.map((m) => (
                    <div key={m.key} className="flex justify-between gap-3">
                      <dt className="min-w-0">{m.label}<span className="block text-caption text-muted-foreground">{m.hint}</span></dt>
                      <dd className="font-medium tabular-nums">{row.counts[m.key]}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              {canNominate && (
                <Button type="button" size="sm" variant="outline" className="shrink-0 gap-1.5" disabled={open.length === 0} aria-label={`Nominate ${row.full_name ?? "officer"}`} onClick={() => startNomination(row)}>
                  <Award className="h-4 w-4" aria-hidden="true" />Nominate
                </Button>
              )}
            </div>
          </li>
        ))}
      </ol>

      <div className={rows.length === 0 ? "hidden" : "table-scroll-wrapper hidden rounded-xl border md:block"}>
        <table className="w-full min-w-[960px] text-sm">
          <thead className="bg-muted/50 text-left text-caption text-muted-foreground">
            <tr>
              <th className="p-3">#</th>
              <th className="p-3">Officer</th>
              <th className="p-3 text-right">Score</th>
              {ACTIVITY_METRICS.map((m) => <th key={m.key} className="p-3 text-right" title={m.hint}>{m.label}</th>)}
              {canNominate && <th className="p-3" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t">
                <td className="p-3 tabular-nums text-muted-foreground">{row.rank}</td>
                <td className="p-3">
                  <p className="font-medium">{row.full_name ?? "Officer"}</p>
                  <p className="text-caption capitalize text-muted-foreground">{[normalizeOscarLabel(row.oscar), row.team].filter(Boolean).join(" · ")}</p>
                </td>
                <td className="p-3 text-right font-semibold tabular-nums">{row.score}</td>
                {ACTIVITY_METRICS.map((m) => <td key={m.key} className="p-3 text-right tabular-nums">{row.counts[m.key]}</td>)}
                {canNominate && (
                  <td className="p-3 text-right">
                    <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={open.length === 0} title={open.length === 0 ? "Add an award with nominations open first" : undefined} onClick={() => startNomination(row)}>
                      <Award className="h-4 w-4" aria-hidden="true" />Nominate
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={Boolean(nominating)} onOpenChange={(value) => { if (!value) setNominating(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nominate {nominating?.full_name}</DialogTitle>
            <DialogDescription>Activity score {nominating?.score} for {year}. The counts behind it are saved with the nomination.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="nominate-award">Award</Label>
              <select id="nominate-award" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Choose the award</option>
                {open.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nominate-reason">Why (optional)</Label>
              <Textarea id="nominate-reason" maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What the record shows" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNominating(null)}>Cancel</Button>
              <Button type="button" pending={nominate.isPending} onClick={() => nominate.mutate()}>Nominate</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
