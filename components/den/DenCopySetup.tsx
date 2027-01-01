"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import { DEN_PLAN_KEY } from "@/lib/den-plan"
import { DEN_MY_WORK_KEY, DEN_ROSTER_KEY, DEN_WORK_KEY } from "@/lib/den-work"
import { notifyError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"
import { Choice, FormWindow } from "@/components/nests/parts"

type Source = { program_id: string; program_name: string; start_date: string | null; tasks: number; checklists: number; shifts: number }

type Props = { targetProgram: string; targetName: string | null }

/**
 * Start a programme from the last one instead of a blank page: its tasks,
 * checklists, shifts and service notes come across, moved to the new dates,
 * with nobody assigned — the team is chosen fresh each time.
 */
export default function DenCopySetup({ targetProgram, targetName }: Props) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [source, setSource] = useState("")
  const [parts, setParts] = useState({ tasks: true, checklists: true, shifts: true })

  const sources = useQuery({
    queryKey: ["den", "copy-sources"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await db.rpc("den_programmes_with_setup")
      if (error) throw error
      return ((data ?? []) as Source[]).filter(row => row.program_id !== targetProgram)
    },
  })
  const chosen = (sources.data ?? []).find(row => row.program_id === source) ?? null

  const copy = useMutation({
    mutationFn: async () => {
      const { data, error } = await db.rpc("den_copy_programme_setup", {
        source_program: source, target_program: targetProgram,
        copy_tasks: parts.tasks, copy_checklists: parts.checklists, copy_shifts: parts.shifts,
      })
      if (error) throw error
      return data as { tasks: number; checklists: number; shifts: number; dates_moved: boolean }
    },
    onSuccess: (result) => {
      for (const key of [DEN_PLAN_KEY, DEN_WORK_KEY, DEN_ROSTER_KEY, DEN_MY_WORK_KEY]) queryClient.invalidateQueries({ queryKey: key })
      setOpen(false)
      const pieces = [
        result.tasks && `${result.tasks} ${result.tasks === 1 ? "task" : "tasks"}`,
        result.checklists && `${result.checklists} ${result.checklists === 1 ? "checklist" : "checklists"}`,
        result.shifts && `${result.shifts} ${result.shifts === 1 ? "shift" : "shifts"}`,
      ].filter(Boolean)
      toast.success(pieces.length ? `Copied ${pieces.join(", ")}` : "Plan notes copied")
      if (!result.dates_moved) toast.info("One of the programmes has no start date, so deadlines were left blank and shifts were not copied.")
    },
    onError: (error) => notifyError(error, "Could not copy the set-up"),
  })

  const ready = (sources.data ?? []).length > 0
  return (
    <>
      <Button type="button" variant="outline" onClick={() => { setSource(""); setOpen(true) }}>Copy an earlier plan</Button>

      <FormWindow
        open={open}
        onClose={() => setOpen(false)}
        title="Copy an earlier plan"
        description={`Into ${targetName ?? "this programme"}. Dates move with the programme, tasks arrive unassigned and shifts arrive empty. Anything already here stays.`}
        onSubmit={() => { if (source) copy.mutate() }}
        pending={copy.isPending}
        disabled={!source}
        submitLabel="Copy plan"
      >
        <ListState
          query={sources}
          isEmpty={!ready}
          errorTitle="The earlier programmes did not load"
          skeleton={<Skeleton className="h-24 rounded-lg" />}
          empty={<EmptyState title="Nothing to copy yet" description="Once a programme has tasks, checklists or shifts, it can be copied into the next one." />}
        >
          <Choice
            id="den-copy-source" label="Copy from" value={source} onChange={setSource} placeholder="Choose a programme"
            options={(sources.data ?? []).map(row => ({ value: row.program_id, label: `${row.program_name}${row.start_date ? ` (${format(new Date(`${row.start_date}T00:00:00`), "MMM yyyy")})` : ""}` }))}
          />
          {chosen && (
            <fieldset className="mt-4">
              <legend className="text-row">What to bring across</legend>
              <div className="mt-1 divide-y divide-border">
                {([["tasks", "Tasks", chosen.tasks], ["checklists", "Checklists", chosen.checklists], ["shifts", "Shifts", chosen.shifts]] as const).map(([key, word, count]) => (
                  <label key={key} className="flex min-h-12 cursor-pointer items-center gap-3 text-body">
                    <input
                      type="checkbox"
                      className="h-6 w-6 shrink-0 accent-[hsl(var(--foreground))]"
                      checked={parts[key] && count > 0}
                      disabled={count === 0}
                      onChange={(event) => setParts({ ...parts, [key]: event.target.checked })}
                    />
                    {word}
                    <span className="ml-auto tabular-nums text-muted-foreground">{count}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </ListState>
      </FormWindow>
    </>
  )
}
