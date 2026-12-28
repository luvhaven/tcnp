'use client'

import { useState } from 'react'
import { Search, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { dutyOfficerPickerView, officerUnitLabel, type PickerOfficer } from '@/lib/duty-officer-picker'

interface DutyOfficerPickerProps {
  /** Keeps the checkbox ids of the create and edit forms apart. */
  idPrefix: string
  programId: string
  loading: boolean
  /** The programme's officers could not be loaded. */
  failed: boolean
  onRetry: () => void
  officers: PickerOfficer[]
  /** Officers already on the journey being edited. */
  assigned?: PickerOfficer[]
  selected: string[]
  leadId: string
  onToggle: (officerId: string) => void
  onSetLead: (officerId: string) => void
}

/**
 * The duty officer list on the journey form. The search lives here, so it
 * starts empty each time the form opens or the programme changes.
 */
export function DutyOfficerPicker({
  idPrefix, programId, loading, failed, onRetry, officers, assigned, selected, leadId, onToggle, onSetLead,
}: DutyOfficerPickerProps) {
  const [query, setQuery] = useState('')
  const view = dutyOfficerPickerView({ programId, loading, failed, officers, assigned, selected, query })

  if (view.state === 'no_programme') {
    return <p className="rounded-lg bg-muted px-3.5 py-2.5 text-body">Choose the programme first. Its officers are listed here.</p>
  }
  if (view.state === 'loading') {
    return <p className="rounded-lg bg-muted px-3.5 py-2.5 text-body" role="status">Loading officers for this programme…</p>
  }
  if (view.state === 'failed') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body" role="alert">
        <span>The officers for this programme could not be loaded.</span>
        <Button type="button" variant="outline" onClick={onRetry}>Try again</Button>
      </div>
    )
  }
  if (view.state === 'none_eligible') {
    return (
      <p className="rounded-lg bg-warning-wash px-3.5 py-2.5 text-body">
        No officers are working or available for this programme yet. Send a mission availability request, or assign officers in the Officers page.
      </p>
    )
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" aria-hidden />
        <Input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          // Enter in a search box must not save the journey.
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
          placeholder="Name or Oscar unit"
          aria-label="Search officers by name or Oscar unit"
          autoComplete="off"
          className="pl-11 pr-11 [&::-webkit-search-cancel-button]:hidden"
        />
        {query !== '' && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-0 top-0 flex h-full w-11 items-center justify-center rounded-r-md focus-visible:outline-offset-[-3px]"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>

      {failed && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body" role="alert">
          <span>The rest of this programme&apos;s officers could not be loaded.</span>
          <Button type="button" variant="outline" onClick={onRetry}>Try again</Button>
        </div>
      )}

      {view.matches.length === 0 ? (
        <div className="space-y-2.5 rounded-lg bg-muted px-3.5 py-3 text-body [--sf:var(--muted)]" role="status">
          <p className="font-bold">No officer matches “{query.trim()}”.</p>
          <p className="text-caption text-muted-foreground">
            Only officers working or available for this programme can be assigned. To add someone else, send a mission availability request or assign them in the Officers page.
          </p>
          <Button type="button" variant="outline" onClick={() => setQuery('')}>
            Clear search and show all {view.total}
          </Button>
        </div>
      ) : (
        <div className="max-h-64 divide-y divide-border overflow-y-auto overscroll-contain rounded-lg border-[1.5px] border-input">
          {view.matches.map(officer => {
            const isSelected = selected.includes(officer.id)
            const isLead = leadId === officer.id
            const inputId = `${idPrefix}-${officer.id}`
            return (
              <div key={officer.id} className={cn('flex min-h-[52px] items-center gap-3 px-3', isSelected ? 'bg-primary-wash' : 'hover:bg-muted/50')}>
                <input
                  type="checkbox"
                  id={inputId}
                  checked={isSelected}
                  onChange={() => onToggle(officer.id)}
                  className="h-5 w-5 shrink-0 accent-foreground"
                />
                <label htmlFor={inputId} className="min-w-0 flex-1 cursor-pointer py-2">
                  <span className="block break-words text-row">{officer.full_name}</span>
                  <span className={cn('block break-words text-caption', isSelected ? 'text-foreground' : 'text-muted-foreground')}>
                    {[officerUnitLabel(officer), officer.is_available_only && 'answered available'].filter(Boolean).join(', ')}
                  </span>
                  {officer.off_programme && (
                    <span className="block text-caption font-semibold text-warning-text">On this journey, not on the programme list</span>
                  )}
                </label>
                {isSelected && selected.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onSetLead(officer.id)}
                    aria-pressed={isLead}
                    aria-label={isLead ? `${officer.full_name} is team lead` : `Make ${officer.full_name} team lead`}
                    className={cn('min-h-11 shrink-0 rounded-md px-3 text-caption font-bold', isLead
                      ? 'bg-foreground text-card'
                      : 'border-[1.5px] border-input bg-card hover:bg-muted')}
                  >
                    {isLead ? 'Lead' : 'Make lead'}
                  </button>
                )}
                {isSelected && selected.length === 1 && (
                  <span className="shrink-0 px-3 text-caption font-bold">Lead</span>
                )}
              </div>
            )
          })}
        </div>
      )}

      {(selected.length > 0 || view.searching) && (
        <p className="text-caption text-muted-foreground" role="status">
          {view.searching && `Showing ${view.matches.length} of ${view.total}. `}
          {selected.length > 0 && `${selected.length} DO${selected.length > 1 ? 's' : ''} selected. ${selected.length > 1 ? 'The team lead is marked Lead.' : 'This officer leads the team.'}`}
          {view.hiddenSelected > 0 && ` ${view.hiddenSelected} selected ${view.hiddenSelected === 1 ? 'officer is' : 'officers are'} not shown by this search.`}
        </p>
      )}
    </div>
  )
}
