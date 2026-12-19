'use client'

import { useId, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { officerRoleLabel } from '@/lib/officer-directory'

export type PickableOfficer = {
  id: string
  full_name: string | null
  role: string | null
  oscar: string | null
}

async function loadActiveOfficers(): Promise<PickableOfficer[]> {
  const res = await fetch('/api/officers/list')
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(body?.error || 'Officers could not be loaded')
  return ((body?.officers ?? []) as any[])
    .filter(officer => officer.is_active !== false && officer.activation_status === 'active')
    .map(officer => ({ id: officer.id, full_name: officer.full_name, role: officer.role, oscar: officer.oscar }))
}

/**
 * Search the active officers and tick one or more. Used by the Super Admin
 * to choose who takes part in a test: the test officers in Settings and the
 * recipients of a test availability request.
 */
export function OfficerPicker({
  selected, onToggle, exclude = [], label, disabled = false, showAll = false,
}: {
  selected: string[]
  onToggle: (officer: PickableOfficer) => void
  /** Officers left out of the list, e.g. the Super Admin themself. */
  exclude?: string[]
  label: string
  disabled?: boolean
  /** List every officer in a taller box, instead of the first 30 matches. */
  showAll?: boolean
}) {
  const searchId = useId()
  const [search, setSearch] = useState('')
  const { data: officers = [], isLoading, isError } = useQuery({
    queryKey: ['active-officers-for-picker'],
    queryFn: loadActiveOfficers,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase()
    const hidden = new Set(exclude)
    return officers
      .filter(officer => !hidden.has(officer.id))
      .filter(officer => !term || `${officer.full_name ?? ''} ${officer.oscar ?? ''}`.toLowerCase().includes(term))
      // Ticked officers stay in view while the search narrows the rest.
      .sort((a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id)))
      .slice(0, showAll ? undefined : 30)
  }, [officers, search, exclude, selected, showAll])

  return (
    <div className="space-y-2">
      <label htmlFor={searchId} className="text-sm font-medium">{label}</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input id={searchId} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name" className="pl-9" disabled={disabled} autoComplete="off" />
      </div>
      {showAll && !isLoading && !isError && (
        <p className="text-xs text-muted-foreground" role="status">
          {matches.length} officer{matches.length === 1 ? '' : 's'}{search.trim() ? ' match' + (matches.length === 1 ? 'es' : '') : ''}
        </p>
      )}
      <div className={cn('overflow-y-auto rounded-md border', showAll ? 'max-h-[45vh]' : 'max-h-52')} role="group" aria-label={label}>
        {isLoading && <p className="p-3 text-sm text-muted-foreground">Loading officers…</p>}
        {isError && <p className="p-3 text-sm text-destructive">Officers could not be loaded. Close this and try again.</p>}
        {!isLoading && !isError && matches.length === 0 && <p className="p-3 text-sm text-muted-foreground">No officer matches that name.</p>}
        {matches.map(officer => {
          const ticked = selected.includes(officer.id)
          return (
            <button
              key={officer.id}
              type="button"
              role="checkbox"
              aria-checked={ticked}
              disabled={disabled}
              onClick={() => onToggle(officer)}
              className={cn(
                'flex min-h-[44px] w-full items-center justify-between gap-3 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted/60 disabled:opacity-60',
                ticked && 'bg-primary/5',
              )}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{officer.full_name || 'Unnamed officer'}</span>
                <span className="block truncate text-xs text-muted-foreground">{[officer.oscar, officer.role ? officerRoleLabel(officer.role) : null].filter(Boolean).join(' · ')}</span>
              </span>
              <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded border', ticked ? 'border-primary bg-primary text-primary-foreground' : 'border-input')} aria-hidden>
                {ticked && <Check className="h-3.5 w-3.5" />}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
