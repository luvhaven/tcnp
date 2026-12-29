import { useQuery } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"

export type NestPapa = { id: string; full_name: string; title: string | null; program_id: string | null }

export const nestPapaName = (papa: Pick<NestPapa, "full_name" | "title"> | null | undefined) =>
  [papa?.title, papa?.full_name].filter(Boolean).join(" ")

/**
 * Papa names for the pickers and lists. Read from papas_basic, not papas: the
 * full record opens to the Nest only once a Papa has a stay on file, so the
 * Papa about to be given his first room was missing from the list.
 */
export function useNestPapas(enabled = true) {
  return useQuery({
    queryKey: ["papas-lite"],
    enabled,
    queryFn: async () => {
      const { data, error } = await createClient().from("papas_basic").select("id, full_name, title, program_id").order("full_name")
      if (error) throw error
      return (data ?? []) as NestPapa[]
    },
  })
}
