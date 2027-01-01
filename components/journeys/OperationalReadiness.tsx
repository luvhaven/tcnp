"use client"

import { useQuery } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { RouteLink } from "@/components/route/ActionSign"
import { Notice } from "@/components/journeys/FormParts"

/**
 * Operational Readiness — the architecture rule made visible.
 *
 * TCNP registries are owned by their units and created ONLY in their own pages:
 *   Programmes → Command/Admin (Programs)      Papas → Command/Admin (Papas)
 *   Cheetahs → Tango Oscar (Tango)           Theatres → Victor Oscar (Victor)
 *   Eagle Squares → Alpha Oscar (Alpha)      Nests → November Oscar (NOscar)
 *
 * Journeys COMPOSE these records — they never create them inline. When a
 * registry is empty, this panel routes the planner to the owning unit instead
 * of leaving them staring at an empty dropdown.
 */

type ReadinessItem = {
  label: string
  /** null when it could not be counted, which is not the same as empty. */
  count: number | null
  required: boolean
  href: string
  owner: string
}

const REGISTRIES = ["programs", "papas_basic", "cheetahs", "nests", "eagle_squares"] as const
const listed = (items: ReadinessItem[]) => items.map(item => item.label).join(", ").replace(/, ([^,]*)$/, " and $1")

export default function OperationalReadiness() {
  // Counts only: this panel used to need every Nest and Eagle Square row. The
  // key is under "programs" so it refreshes with them.
  const { data: counts } = useQuery({
    queryKey: ["programs", "registry-counts"],
    queryFn: async () => {
      const supabase = createClient() as any
      const answers = await Promise.all(REGISTRIES.map(table => supabase.from(table).select("id", { count: "exact", head: true })))
      return answers.map(({ count, error }): number | null => error ? null : count ?? null)
    },
    staleTime: 5 * 60_000,
  })
  const [programs, papas, cheetahs, nests, eagleSquares] = counts ?? REGISTRIES.map(() => null)
  const items: ReadinessItem[] = [
    { label: "Programmes", count: programs, required: true, href: "/programs", owner: "Command or Admin" },
    { label: "Papas", count: papas, required: true, href: "/papas", owner: "Command or Admin" },
    { label: "Cheetahs", count: cheetahs, required: true, href: "/tango", owner: "Tango Oscar" },
    { label: "Eagle Squares", count: eagleSquares, required: false, href: "/alpha", owner: "Alpha Oscar" },
    { label: "Nests", count: nests, required: false, href: "/nests", owner: "November Oscar" },
  ]

  const missingRequired = items.filter(i => i.required && i.count === 0)
  const missingOptional = items.filter(i => !i.required && i.count === 0)

  // Fully ready → stay out of the way entirely
  if (missingRequired.length === 0 && missingOptional.length === 0) return null

  // What stops a journey first; the optional ones wait until nothing does.
  const blocked = missingRequired.length > 0
  const missing = blocked ? missingRequired : missingOptional
  const links = (
    <span className="flex flex-wrap gap-2">
      {missing.map(item => (
        <Button key={item.label} asChild variant="outline"><RouteLink href={item.href}>Open {item.label}</RouteLink></Button>
      ))}
    </span>
  )
  const owners = missing.map(item => `${item.owner} adds ${item.label}`).join(", ")
  return blocked ? (
    <Notice action={links}><b className="font-bold">A journey needs {listed(missing)} first.</b> {owners}.</Notice>
  ) : (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-card px-3.5 py-2.5 text-body [--sf:var(--card)]">
      <span className="min-w-0 flex-[1_1_14rem]">No {listed(missing)} yet. Journeys can still be planned. <span className="text-muted-foreground">{owners}.</span></span>
      {links}
    </div>
  )
}
