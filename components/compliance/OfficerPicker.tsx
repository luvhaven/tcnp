"use client"

import { useMemo, useState } from "react"
import { Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"

export type PickerOfficer = { id: string; full_name: string | null; oscar?: string | null }

/**
 * A phone-friendly single-choice officer list: a search box over a scrolling
 * list of 44px rows (a radiogroup), with officers active on the chosen
 * programme marked and listed first by the caller.
 */
export function OfficerPicker({
  id,
  officers,
  value,
  onChange,
  onProgramme,
  disabled = false,
  label = "Officer",
}: {
  id: string
  officers: readonly PickerOfficer[]
  value: string
  onChange: (officerId: string) => void
  onProgramme?: ReadonlySet<string>
  disabled?: boolean
  label?: string
}) {
  const [search, setSearch] = useState("")
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return officers
    return officers.filter((officer) =>
      `${officer.full_name ?? ""} ${officer.oscar ?? ""}`.toLowerCase().includes(needle),
    )
  }, [officers, search])

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" aria-hidden="true" />
        <Input
          id={`${id}-search`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search officers"
          aria-label={`Search ${label.toLowerCase()}s`}
          className="pl-11"
          disabled={disabled}
        />
      </div>
      <div
        role="radiogroup"
        aria-label={label}
        className="max-h-60 overflow-y-auto overscroll-contain rounded-lg border-[1.5px] border-input"
      >
        {visible.length === 0 ? (
          <p className="p-4 text-center text-body text-muted-foreground">No officer matches “{search.trim()}”.</p>
        ) : (
          visible.map((officer) => {
            const selected = officer.id === value
            return (
              <button
                key={officer.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => onChange(officer.id)}
                className={cn(
                  "flex min-h-[52px] w-full items-center gap-3 border-b border-border px-3 py-2 text-left last:border-b-0 focus-visible:outline-offset-[-3px]",
                  selected ? "bg-primary-wash [--sf:var(--primary-wash)]" : "hover:bg-muted/50 active:bg-muted",
                  disabled && "cursor-not-allowed opacity-60",
                )}
              >
                <span aria-hidden="true" className={cn("grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border-[1.5px]", selected ? "border-foreground" : "border-input")}>
                  {selected && <span className="h-3 w-3 rounded-full bg-foreground" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-row">{officer.full_name || "Unnamed officer"}</span>
                  {officer.oscar && <span className="block break-words text-caption text-muted-foreground">{officer.oscar}</span>}
                </span>
                {onProgramme?.has(officer.id) && (
                  <span className="shrink-0 text-caption text-muted-foreground">On programme</span>
                )}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
