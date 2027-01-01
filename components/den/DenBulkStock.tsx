"use client"

import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { FormWindow } from "@/components/nests/parts"
import { DEN_INVENTORY_KEY, parseStockLines } from "@/lib/den-inventory"
import { friendlyErrorMessage, notifyError, UserFacingError } from "@/lib/notify"
import { createClient } from "@/lib/supabase/client"

/**
 * Load the Den's stock list in one go: one item per line, with its unit,
 * what is on the shelf now and when to warn. Each opening count is recorded
 * as a "received" movement, so the ledger is complete from the first line.
 */
export default function DenBulkStock({ currentUserId, existingNames }: { currentUserId: string | null; existingNames: string[] }) {
  const supabase = createClient()
  const db = supabase as any
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const parsed = parseStockLines(text, existingNames)

  const save = useMutation({
    mutationFn: async () => {
      let added = 0
      for (const row of parsed.rows) {
        const { data: created, error } = await db.from("den_inventory_items")
          .insert([{ name: row.name, unit: row.unit, reorder_level: row.reorderLevel, category: row.category, created_by: currentUserId }])
          .select("id").single()
        if (error) throw new UserFacingError(`${row.name}: ${error.code === "23505" ? "already on the list" : friendlyErrorMessage(error, "could not be added")}`)
        if (row.quantity > 0) {
          const { error: stockError } = await db.rpc("den_record_stock", { target_item: created.id, movement: "receive", amount: row.quantity, movement_note: "Opening stock" })
          if (stockError) throw new UserFacingError(`${row.name} was added, but not its opening stock. ${friendlyErrorMessage(stockError, "Receive it from the list.")}`)
        }
        added += 1
      }
      return added
    },
    onSuccess: (added) => { queryClient.invalidateQueries({ queryKey: DEN_INVENTORY_KEY }); setOpen(false); setText(""); toast.success(`${added} ${added === 1 ? "item" : "items"} added`) },
    // Lines before the failing one were saved; refresh so the list shows them.
    onError: (error) => { queryClient.invalidateQueries({ queryKey: DEN_INVENTORY_KEY }); notifyError(error, "Some items could not be added") },
  })

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>Add several</Button>
      <FormWindow
        open={open}
        onClose={() => setOpen(false)}
        title="Add several stock items"
        description="One item per line: name, unit, how many you have now, and when to warn you. Only the name is required. Write numbers without commas, or paste straight from a spreadsheet."
        dirty={Boolean(text.trim())}
        onSubmit={() => { if (parsed.rows.length) save.mutate() }}
        pending={save.isPending}
        disabled={parsed.rows.length === 0}
        submitLabel={parsed.rows.length ? `Add ${parsed.rows.length} ${parsed.rows.length === 1 ? "item" : "items"}` : "Add items"}
      >
        <Field label="Items" id="den-bulk-stock">
          {control => (
            <Textarea
              {...control}
              rows={8}
              placeholder={"Bottled water 50cl, pcs, 120, 24\nFace towels, pcs, 40, 10\nGlass cups, pcs, 60"}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        <p className="text-caption text-muted-foreground" aria-live="polite">
          {parsed.rows.length ? `${parsed.rows.length} ${parsed.rows.length === 1 ? "item" : "items"} ready to add.` : "Nothing to add yet."}
        </p>
        {parsed.problems.length > 0 && (
          <ul className="space-y-1 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
            {parsed.problems.map(problem => <li key={problem} className="break-words">{problem}</li>)}
          </ul>
        )}
      </FormWindow>
    </>
  )
}
