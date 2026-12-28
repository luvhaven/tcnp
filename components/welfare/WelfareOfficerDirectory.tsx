"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { Rows, Row, SearchField, Section } from "@/components/route/PageParts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { ListState } from "@/components/ui/list-state"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Phone } from "lucide-react"
import { OfficerProfileDialog, type OfficerProfileData } from "@/components/officers/OfficerProfileDialog"
import { useUnitAccess } from "@/hooks/useUnitAccess"

const supabase = createClient()

type WelfareOfficer = {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  photo_url: string | null
  oscar: string | null
  role: string | null
  team: string | null
  birth_month: number | null
  birth_day: number | null
  is_active: boolean
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function initials(name?: string | null) {
  if (!name) return "??"
  const parts = name.trim().split(" ")
  return (parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase()
}

const sentence = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** How many birthdays stand above the directory before "Show all". */
const FIRST_BIRTHDAYS = 3

/** Days until the next occurrence of this month/day, 0-365 (today = 0). */
function daysUntilBirthday(month: number, day: number, today: Date): number {
  const year = today.getFullYear()
  let next = new Date(year, month - 1, day)
  next.setHours(0, 0, 0, 0)
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  if (next < todayMidnight) next = new Date(year + 1, month - 1, day)
  return Math.round((next.getTime() - todayMidnight.getTime()) / 86400000)
}

/**
 * Head-of-Welfare directory: names, work contacts and birthdays (month/day
 * only — never the birth year). Emergency contacts are deliberately excluded. Backed by
 * the `get_welfare_directory_safe` SECURITY DEFINER function, which returns rows
 * only when the caller is Head of Welfare or an admin — the RLS-equivalent
 * gate lives server-side, this page just renders what it's given.
 */
export default function WelfareOfficerDirectory() {
  const [search, setSearch] = useState("")
  const [selectedOfficer, setSelectedOfficer] = useState<OfficerProfileData | null>(null)
  const { canManage } = useUnitAccess('welfare')

  const [allBirthdays, setAllBirthdays] = useState(false)

  const directory = useQuery({
    queryKey: ["welfare-officer-directory"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .rpc("get_welfare_directory_safe")
        .select("id, full_name, email, phone, photo_url, oscar, role, team, birth_month, birth_day, is_active")
      if (error) throw error
      return (data ?? []) as WelfareOfficer[]
    },
  })

  const officers = useMemo(() => directory.data ?? [], [directory.data])
  const today = useMemo(() => new Date(), [])

  const upcomingBirthdays = useMemo(() => {
    return officers
      .filter(o => o.birth_month && o.birth_day)
      .map(o => ({ ...o, daysUntil: daysUntilBirthday(o.birth_month!, o.birth_day!, today) }))
      .filter(o => o.daysUntil <= 30)
      .sort((a, b) => a.daysUntil - b.daysUntil)
  }, [officers, today])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return officers
    return officers.filter(o =>
      (o.full_name ?? "").toLowerCase().includes(q) ||
      (o.email ?? "").toLowerCase().includes(q) ||
      (o.oscar ?? "").toLowerCase().includes(q) ||
      (o.team ?? "").toLowerCase().includes(q)
    )
  }, [officers, search])

  const handleOpenOfficer = (officer: WelfareOfficer) => {
    const profileData: OfficerProfileData = {
      id: officer.id,
      email: officer.email || '',
      full_name: officer.full_name,
      phone: officer.phone,
      oscar: officer.oscar,
      role: officer.role || 'officer',
      unit: null,
      current_title_id: null,
      is_active: officer.is_active,
      activation_status: officer.is_active ? 'active' : 'inactive',
      photo_url: officer.photo_url,
      team: officer.team,
      created_at: new Date().toISOString(),
    }
    setSelectedOfficer(profileData)
  }

  const birthday = (o: WelfareOfficer) => o.birth_month && o.birth_day ? `${o.birth_day} ${MONTH_NAMES[o.birth_month - 1]}` : null
  const face = (o: WelfareOfficer) => (
    <Avatar>
      {o.photo_url ? <AvatarImage src={o.photo_url} /> : <AvatarFallback aria-hidden="true">{initials(o.full_name)}</AvatarFallback>}
    </Avatar>
  )

  return (
    <div className="space-y-6">
      {upcomingBirthdays.length > 0 && (
        <Section
          title="Birthdays in the next 30 days"
          count={upcomingBirthdays.length}
          actions={upcomingBirthdays.length > FIRST_BIRTHDAYS && (
            <Button type="button" variant="outline" size="sm" aria-expanded={allBirthdays} onClick={() => setAllBirthdays(v => !v)}>{allBirthdays ? "Show fewer" : "Show all"}</Button>
          )}
        >
          <Rows>
            {(allBirthdays ? upcomingBirthdays : upcomingBirthdays.slice(0, FIRST_BIRTHDAYS)).map(o => (
              <Row
                key={o.id}
                leading={face(o)}
                title={o.full_name || "Unnamed officer"}
                detail={o.oscar || o.team ? [o.oscar, o.team && sentence(o.team)].filter(Boolean).join(", ") : undefined}
                trailing={<span className="text-row tabular-nums">{birthday(o)}<span className="block text-caption font-normal text-muted-foreground">{o.daysUntil === 0 ? "Today" : o.daysUntil === 1 ? "Tomorrow" : `In ${o.daysUntil} days`}</span></span>}
                onOpen={() => handleOpenOfficer(o)}
              />
            ))}
          </Rows>
        </Section>
      )}

      <Section title="Officers" count={directory.data ? filtered.length : null}>
        <SearchField label="Search officers" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, email, unit or team" className="mb-3" />
        <ListState
          query={directory}
          isEmpty={filtered.length === 0}
          empty={<EmptyState title={search.trim() ? "No officers match that search" : "No officers found"} description={search.trim() ? "Try a name, an email address, a unit or a team." : undefined} />}
          errorTitle="Could not load the officer directory"
        >
          <Rows>
            {filtered.map(o => (
              <Row
                key={o.id}
                leading={face(o)}
                title={o.full_name ?? "Unnamed officer"}
                detail={(
                  <>
                    {[o.oscar, o.team && sentence(o.team), birthday(o) && `birthday ${birthday(o)}`].filter(Boolean).join(", ")}
                    {o.email && <span className="block break-all">{o.email}</span>}
                    {o.phone && <span className="block tabular-nums">{o.phone}</span>}
                  </>
                )}
                trailing={!o.is_active && <Badge variant="secondary">Inactive</Badge>}
                onOpen={() => handleOpenOfficer(o)}
                // Beside the row, not inside it: tapping it dials instead of opening the profile.
                menu={o.phone && (
                  <Button asChild variant="ghost" size="icon">
                    <a href={`tel:${o.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call ${o.full_name || "officer"} on ${o.phone}`}><Phone aria-hidden="true" /></a>
                  </Button>
                )}
              />
            ))}
          </Rows>
        </ListState>
      </Section>

      {/* Full Officer Profile Dialog */}
      <OfficerProfileDialog
        officer={selectedOfficer}
        open={!!selectedOfficer}
        onOpenChange={(open) => {
          if (!open) setSelectedOfficer(null)
        }}
        canManage={canManage}
      />
    </div>
  )
}

