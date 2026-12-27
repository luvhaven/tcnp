'use client'

import { useId, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { officerRoleLabel } from '@/lib/officer-directory'

export type PickableOfficer = {
  id: string
  full_name: string | null
  role: string | null
  oscar: string | null
  /** Set only when the list includes officers who are not active. */
  status?: 'active' | 'pending' | 'inactive'
}

function officerStatus(officer: any): 'active' | 'pending' | 'inactive' {
  if (officer.activation_status === 'pending') return 'pending'
  return officer.is_active !== false && officer.activation_status === 'active' ? 'active' : 'inactive'
}

async function loadOfficers(everyone: boolean): Promise<PickableOfficer[]> {
  const res = await fetch('/api/officers/list')
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(body?.error || 'Officers could not be loaded')
  return ((body?.officers ?? []) as any[])
    .map(officer => ({ id: officer.id, full_name: officer.full_name, role: officer.role, oscar: officer.oscar, status: officerStatus(officer) }))
    .filter(officer => everyone || officer.status === 'active')
}

/**
 * Search the active officers and tick one or more. Used by the Super Admin
 * to choose who takes part in a test: the test officers in Settings and the
 * recipients of a test availability request.
 */
export function OfficerPicker({
  selected, onToggle, exclude = [], label, disabled = false, showAll = false, everyone = false, marked,
}: {
  selected: string[]
  onToggle: (officer: PickableOfficer) => void
  /** Officers left out of the list, e.g. the Super Admin themself. */
  exclude?: string[]
  label: string
  disabled?: boolean
  /** List every officer in a taller box, instead of the first 30 matches. */
  showAll?: boolean
  /**
   * Also list officers awaiting approval and deactivated officers. A
   * deactivated officer is shown but cannot be ticked.
   */
  everyone?: boolean
  /** Officers shown with a badge instead of a tick box, e.g. already added. Keyed by officer id. */
  marked?: ReadonlyMap<string, string>
}) {
  const searchId = useId()
  const [search, setSearch] = useState('')
  const { data: officers = [], isPending, isError, isFetching, fetchStatus, refetch } = useQuery({
    // The two lists are kept apart so one never serves the other from cache.
    queryKey: everyone ? ['officers-for-picker', 'everyone'] : ['active-officers-for-picker'],
    queryFn: () => loadOfficers(everyone),
    staleTime: 5 * 60_000,
    retry: false,
  })
  // Officers ticked when the list opened come first. The order then stays put:
  // moving each new tick to the top slid someone else under the next tap.
  const [tickedAtOpen] = useState(() => new Set(selected))
  const { matches, total } = useMemo(() => {
    const term = search.trim().toLowerCase()
    const hidden = new Set(exclude)
    const found = officers
      .filter(officer => !hidden.has(officer.id))
      .filter(officer => !term || `${officer.full_name ?? ''} ${officer.oscar ?? ''}`.toLowerCase().includes(term))
      .sort((a, b) => Number(tickedAtOpen.has(b.id)) - Number(tickedAtOpen.has(a.id)))
    const shown = found.slice(0, showAll ? undefined : 30)
    // Someone found by a search and ticked stays in view, below the first 30.
    const tickedBelow = found.slice(shown.length).filter(officer => selected.includes(officer.id))
    return { matches: [...shown, ...tickedBelow], total: found.length }
  }, [officers, search, exclude, selected, showAll, tickedAtOpen])

  return (
    <div className="space-y-2">
      <label htmlFor={searchId} className="text-sm font-medium">{label}</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input id={searchId} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name" className="pl-9" disabled={disabled} autoComplete="off" />
      </div>
      {!isPending && !(isError && officers.length === 0) && (showAll || total > matches.length) && (
        <p className="text-caption text-muted-foreground" role="status">
          {total > matches.length
            ? `Showing ${matches.length} of ${total}. Search by name to find the rest.`
            : `${matches.length} officer${matches.length === 1 ? '' : 's'}${search.trim() ? ' match' + (matches.length === 1 ? 'es' : '') : ''}`}
        </p>
      )}
      <div className={cn('overflow-y-auto rounded-md border', showAll ? 'max-h-[45vh]' : 'max-h-52')} role="group" aria-label={label}>
        {isPending && (
          <p role="status" className="p-3 text-sm text-muted-foreground">
            {fetchStatus === 'paused' ? 'You are offline. Officers will load when you have a connection.' : 'Loading officers…'}
          </p>
        )}
        {isError && officers.length === 0 && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-3">
            <p className="text-sm text-destructive">Officers could not be loaded.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refetch()} pending={isFetching}>Try again</Button>
          </div>
        )}
        {!isPending && !isError && matches.length === 0 && (
          <p className="p-3 text-sm text-muted-foreground">{search.trim() ? 'No officer matches that name.' : 'No officers to show.'}</p>
        )}
        {matches.map(officer => {
          const ticked = selected.includes(officer.id)
          const badge = marked?.get(officer.id) ?? (officer.status === 'inactive' ? 'Deactivated' : null)
          const detail = [officer.oscar, officer.role ? officerRoleLabel(officer.role) : null, officer.status === 'pending' ? 'Awaiting approval' : null].filter(Boolean).join(' · ')
          if (badge) {
            // Listed so the administrator can see them, but there is nothing to tick.
            return (
              <div key={officer.id} className="flex min-h-[44px] w-full items-center justify-between gap-3 border-b bg-muted/30 px-3 py-2 text-sm last:border-b-0">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-muted-foreground">{officer.full_name || 'Unnamed officer'}</span>
                  <span className="block truncate text-caption text-muted-foreground">{detail}</span>
                </span>
                <span className={cn(
                  'shrink-0 rounded-full border px-2 py-0.5 text-caption font-semibold',
                  marked?.has(officer.id)
                    ? 'border-success/30 bg-success/10 text-success'
                    : 'border-border bg-muted text-muted-foreground',
                )}>
                  {badge}
                </span>
              </div>
            )
          }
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
                <span className="block truncate text-caption text-muted-foreground">{detail}</span>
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
