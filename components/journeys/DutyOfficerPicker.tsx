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
    return <p className="rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground">Select a Programme to load eligible officers.</p>
  }
  if (view.state === 'loading') {
    return <p className="animate-pulse text-caption text-muted-foreground" role="status">Loading officers for this Programme…</p>
  }
  if (view.state === 'failed') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-caption text-destructive" role="alert">
        <span>The officers for this Programme could not be loaded.</span>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>Try again</Button>
      </div>
    )
  }
  if (view.state === 'none_eligible') {
    return (
      <p className="rounded-md bg-warning/10 px-3 py-2 text-caption text-warning">
        No officers are working or available for this Programme yet. Send a mission availability request, or assign officers in the Officers page.
      </p>
    )
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          // Enter in a search box must not save the journey.
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
          placeholder="Search officers by name or Oscar unit…"
          aria-label="Search officers by name or Oscar unit"
          autoComplete="off"
          className="pl-9 pr-11 [&::-webkit-search-cancel-button]:hidden"
        />
        {query !== '' && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-0 top-0 flex h-full w-11 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>

      {failed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-caption text-destructive" role="alert">
          <span>The rest of this Programme&apos;s officers could not be loaded.</span>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>Try again</Button>
        </div>
      )}

      {view.matches.length === 0 ? (
        <div className="space-y-2 rounded-md border px-3 py-3 text-sm" role="status">
          <p className="font-medium">No officer matches “{query.trim()}”.</p>
          <p className="text-caption text-muted-foreground">
            Only officers working or available for this Programme can be assigned. To add someone else, send a mission availability request or assign them in the Officers page.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setQuery('')}>
            Clear search and show all {view.total}
          </Button>
        </div>
      ) : (
        <div className="max-h-52 divide-y overflow-y-auto rounded-md border">
          {view.matches.map(officer => {
            const isSelected = selected.includes(officer.id)
            const isLead = leadId === officer.id
            const inputId = `${idPrefix}-${officer.id}`
            return (
              <div key={officer.id} className={cn('flex items-center gap-3 px-3 py-2 transition-colors', isSelected ? 'bg-primary/5' : 'hover:bg-muted/50')}>
                <input
                  type="checkbox"
                  id={inputId}
                  checked={isSelected}
                  onChange={() => onToggle(officer.id)}
                  className="h-5 w-5 shrink-0 rounded border-input"
                />
                <label htmlFor={inputId} className="min-w-0 flex-1 cursor-pointer py-1.5">
                  <span className="text-sm font-medium">{officer.full_name}</span>
                  <span className="ml-2 text-caption text-muted-foreground">{officerUnitLabel(officer)}</span>
                  {officer.is_available_only && (
                    <span className="ml-2 text-caption uppercase tracking-wide text-success">Available</span>
                  )}
                  {officer.off_programme && (
                    <span className="ml-2 text-caption text-warning">On this journey, not on the Programme list</span>
                  )}
                </label>
                {isSelected && selected.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onSetLead(officer.id)}
                    aria-pressed={isLead}
                    aria-label={isLead ? `${officer.full_name} is team lead` : `Make ${officer.full_name} team lead`}
                    className={cn('min-h-11 shrink-0 rounded-full border px-3 text-caption transition-colors sm:min-h-8', isLead
                      ? 'border-primary bg-primary font-bold text-primary-foreground'
                      : 'border-border bg-muted text-foreground hover:border-primary')}
                  >
                    {isLead ? 'Lead' : 'Set Lead'}
                  </button>
                )}
                {isSelected && selected.length === 1 && (
                  <span className="shrink-0 rounded-full bg-primary px-3 py-0.5 text-caption font-bold text-primary-foreground">Lead</span>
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
