"use client"
import { useBrowserSnapshot } from "@/hooks/useBrowserSnapshot"

import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { isPlatformAdministrator } from "@/lib/utils"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Rows, Row } from "@/components/route/PageParts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

const supabase = createClient()
const MANAGER_ACCESS = new Set(["head", "head_of_unit", "manager", "admin"])

type BirthdayUser = { id: string; full_name: string | null }

function lagosNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date())
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ""
  const year = value("year")
  const month = value("month")
  const day = value("day")
  return { dateKey: `${year}-${month}-${day}`, hour: Number(value("hour")) }
}

function initials(name: string | null) {
  if (!name) return "TC"
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase()
}

export default function BirthdayReminder() {
  const { data: currentUser } = useCurrentUser()
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [today, setToday] = useState(lagosNow)

  useEffect(() => {
    const timer = window.setInterval(() => setToday(lagosNow()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const welfareAccessQuery = useQuery({
    queryKey: ["birthday-reminder-access", currentUser?.id],
    enabled: Boolean(currentUser?.id && today.hour >= 7),
    queryFn: async () => {
      if (isPlatformAdministrator(currentUser?.role, currentUser?.has_admin_access)) return true
      const { data: unit, error: unitError } = await (supabase as any).from("units").select("id").eq("slug", "welfare").maybeSingle()
      if (unitError) throw unitError
      if (!unit?.id) return false
      const { data, error } = await (supabase as any)
        .from("unit_memberships")
        .select("access_level, status")
        .eq("unit_id", unit.id)
        .eq("user_id", currentUser!.id)
        .eq("status", "active")
        .maybeSingle()
      if (error) throw error
      return Boolean(data && MANAGER_ACCESS.has(data.access_level))
    },
  })

  const birthdaysQuery = useQuery({
    queryKey: ["welfare-birthdays-today", today.dateKey],
    enabled: welfareAccessQuery.data === true && today.hour >= 7,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("get_today_birthdays").select("id, full_name")
      if (error) throw error
      return (data ?? []) as BirthdayUser[]
    },
  })

  const storageKey = currentUser?.id ? `tcnp:welfare-birthday-reminder:${currentUser.id}:${today.dateKey}` : null

  const previouslyShown = useBrowserSnapshot(() => {
    try { return storageKey ? localStorage.getItem(storageKey) === 'shown' : true } catch { return false }
  }, true)
  const open = Boolean(storageKey && storageKey !== dismissedKey && !previouslyShown && birthdaysQuery.isSuccess && birthdaysQuery.data.length > 0)

  const acknowledge = () => {
    if (storageKey) {
      try { window.localStorage.setItem(storageKey, "shown") } catch { /* The reminder can still close when storage is unavailable. */ }
    }
    setDismissedKey(storageKey)
  }

  const openCelebrations = () => {
    acknowledge()
    window.dispatchEvent(new CustomEvent("welfare-open-celebrations"))
    window.setTimeout(() => document.getElementById("welfare-operations")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50)
  }

  const birthdays = birthdaysQuery.data ?? []

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) acknowledge() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>There {birthdays.length === 1 ? "is a birthday" : "are birthdays"} to celebrate today</DialogTitle>
          <DialogDescription>Please prepare and share a warm message with the protocol family.</DialogDescription>
        </DialogHeader>
        <Rows className="mt-4 bg-muted [--sf:var(--muted)]">
          {birthdays.map((person) => (
            <Row
              key={person.id}
              leading={<Avatar><AvatarFallback className="bg-card" aria-hidden="true">{initials(person.full_name)}</AvatarFallback></Avatar>}
              title={person.full_name || "Protocol member"}
              detail="Celebrating today"
            />
          ))}
        </Rows>
        <DialogFooter className="mt-4">
          <Button variant="outline" size="lg" onClick={acknowledge}>Dismiss for today</Button>
          <Button variant="dark" size="lg" onClick={openCelebrations}>Prepare birthday post</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
