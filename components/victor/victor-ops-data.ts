"use client"

import { useCallback, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { notifyError } from "@/lib/notify"

export type Row = Record<string, any>

const db = createClient() as any

/**
 * Prefix of every Victor Operations read. The desk used to download 17 whole
 * tables on opening and again after every save. Now each section reads its own
 * rows, for the chosen venue or programme, when it is first opened, and a save
 * refreshes only the section it changed.
 */
export const VICTOR_OPS_KEY = ["victor", "ops"] as const
export const victorOpsKeys = {
  desk: [...VICTOR_OPS_KEY, "desk"] as const,
  theatres: [...VICTOR_OPS_KEY, "theatres"] as const,
  officers: [...VICTOR_OPS_KEY, "officers"] as const,
  posts: (venueId: string) => [...VICTOR_OPS_KEY, "posts", venueId] as const,
  parties: (venueId: string) => [...VICTOR_OPS_KEY, "parties", venueId] as const,
  papas: (programId: string) => [...VICTOR_OPS_KEY, "papas", programId] as const,
  entourage: (papaId: string) => [...VICTOR_OPS_KEY, "entourage", papaId] as const,
  ministers: [...VICTOR_OPS_KEY, "ministers"] as const,
  accreditations: (programId: string) => [...VICTOR_OPS_KEY, "accreditations", programId] as const,
  assets: (programId: string) => [...VICTOR_OPS_KEY, "assets", programId] as const,
  books: (programId: string) => [...VICTOR_OPS_KEY, "books", programId] as const,
}

const rowsOf = async (request: PromiseLike<{ data: Row[] | null; error: unknown }>): Promise<Row[]> => {
  const { data, error } = await request
  if (error) throw error
  return data ?? []
}

/** The venues and how ready each is: what the desk needs before anything is opened. */
export function useVictorDesk() {
  return useQuery({
    queryKey: victorOpsKeys.desk,
    queryFn: async (): Promise<{ victorUnitId: string | null; venues: Row[]; deployments: Row[] }> => {
      const unit = await db.from("units").select("id,slug").eq("slug", "victor").maybeSingle()
      if (unit.error) throw unit.error
      const victorUnitId = unit.data?.id ?? null
      const [venues, deployments] = await Promise.all([
        rowsOf(db.from("program_venues").select("*").order("starts_at", { ascending: false })),
        victorUnitId ? rowsOf(db.from("unit_deployments").select("*").eq("unit_id", victorUnitId)) : [],
      ])
      return { victorUnitId, venues, deployments }
    },
  })
}

export function useVictorTheatres() {
  return useQuery({
    queryKey: victorOpsKeys.theatres,
    staleTime: 5 * 60_000,
    queryFn: () => rowsOf(db.from("theatres").select("id,name,city").order("name")),
  })
}

/** Active officers, for the pickers and the names on posts and parties. */
export function useVictorOfficers() {
  return useQuery({
    queryKey: victorOpsKeys.officers,
    staleTime: 5 * 60_000,
    queryFn: () => rowsOf(db.from("users").select("id,full_name").eq("is_active", true).order("full_name")),
  })
}

export function useVictorPosts(venueId: string, unitId: string | null) {
  return useQuery({
    queryKey: victorOpsKeys.posts(venueId),
    enabled: Boolean(unitId),
    queryFn: () => rowsOf(db.from("operational_posts").select("*,assignments:operational_post_assignments(*)").eq("program_venue_id", venueId).eq("unit_id", unitId).order("code")),
  })
}

export function useVictorParties(venueId: string) {
  return useQuery({
    queryKey: victorOpsKeys.parties(venueId),
    queryFn: () => rowsOf(db.from("welcome_parties").select("*,members:welcome_party_members(*)").eq("program_venue_id", venueId).order("scheduled_start")),
  })
}

const PAPA_COLUMNS = "id,title,full_name,program_id,is_deleted,mic_preference,has_slides,uses_stage_props,personal_assistants,entourage_count,special_requirements"

/** The Papas on this venue's programme. */
export function useVictorPapas(programId: string) {
  return useQuery({
    queryKey: victorOpsKeys.papas(programId),
    queryFn: async (): Promise<Row[]> => {
      const read = (columns: string) => db.from("papas").select(columns).eq("is_deleted", false).eq("program_id", programId).order("full_name")
      let result = await read(`${PAPA_COLUMNS},is_music_minister,needs_clicker,stage_props_details`)
      // A database without the newer columns still lists its Papas.
      if (result.error && /needs_clicker|stage_props_details|is_music_minister/i.test(result.error.message || "")) result = await read(PAPA_COLUMNS)
      if (result.error) throw result.error
      return (result.data ?? []).map((papa: Row) => ({ ...papa, personal_assistants: Array.isArray(papa.personal_assistants) ? papa.personal_assistants : [] }))
    },
  })
}

export function useVictorEntourage(papaId: string) {
  return useQuery({
    queryKey: victorOpsKeys.entourage(papaId),
    enabled: Boolean(papaId),
    queryFn: () => rowsOf(db.from("papa_entourage_members").select("*").eq("papa_id", papaId).order("full_name")),
  })
}

export function useVictorMinisters() {
  return useQuery({
    queryKey: victorOpsKeys.ministers,
    queryFn: () => rowsOf(db.from("senior_ministers").select("*").order("full_name")),
  })
}

export function useVictorAccreditations(programId: string) {
  return useQuery({
    queryKey: victorOpsKeys.accreditations(programId),
    queryFn: async () => (await rowsOf(db.from("program_senior_ministers").select("*").eq("program_id", programId))).map((record) => ({
      ...record,
      accreditation_status: record.accreditation_status === "declined" ? "revoked" : record.accreditation_status,
      arrival_status: record.arrival_status === "cancelled" ? "no_show" : record.arrival_status,
    }) as Row),
  })
}

export function useVictorAssets(programId: string) {
  return useQuery({
    queryKey: victorOpsKeys.assets(programId),
    queryFn: () => rowsOf(db.from("presentation_assets").select("*").eq("program_id", programId).order("created_at", { ascending: false })),
  })
}

export function useVictorBooks(programId: string) {
  return useQuery({
    queryKey: victorOpsKeys.books(programId),
    queryFn: () => rowsOf(db.from("papa_book_batches").select("*,movements:papa_book_movements(*)").eq("program_id", programId).order("created_at", { ascending: false })),
  })
}

/** Sold, returned, remaining and owed, from a consignment's movements. */
export function bookTotals(batch: Row) {
  const rows: Row[] = batch.movements ?? []
  const copies = (types: string[]) => rows.filter((row) => types.includes(row.movement_type)).reduce((sum, row) => sum + Number(row.quantity || 0), 0)
  const returnedToPapa = copies(["return", "return_to_papa"])
  const sold = Math.max(0, copies(["sale"]))
  const payout = Math.max(0, rows.filter((row) => row.movement_type === "sale").reduce((sum, row) => sum + Number(row.amount ?? (Number(row.quantity || 0) * Number(batch.unit_price || 0))), 0))
  return { sold, returnedToPapa, remaining: Math.max(0, Number(batch.quantity_received || 0) + copies(["adjustment"]) - sold - returnedToPapa), payout }
}

/** The officer holding a post, and anyone else listed on it. */
export function postHolders(assignments: Row[] | null | undefined): { primary: Row | null; others: Row[] } {
  // A half-finished swap can leave two; the newest is the one just chosen.
  const newest = [...(assignments ?? [])].sort((a, b) => String(b.assigned_at ?? "").localeCompare(String(a.assigned_at ?? "")))
  const primary = newest.find((row) => (row.assignment_role ?? "primary") === "primary") ?? null
  return { primary, others: newest.filter((row) => row !== primary) }
}

/** What to say when an end comes before its start, or null. */
export function endBeforeStart(startsAt: string, endsAt: string): string | null {
  if (!startsAt || !endsAt) return null
  return new Date(endsAt).getTime() < new Date(startsAt).getTime() ? "The end must be after the start." : null
}

export type VictorAction = (key: string, success: string, work: () => Promise<void>, refresh?: readonly (readonly unknown[])[]) => Promise<boolean>

/**
 * Runs one save at a time per key. The guard is a ref because a fast second
 * tap arrives before React has redrawn the button as busy: that is how one
 * book sale was recorded twice. Resolves to whether the save went through.
 */
export function useVictorAction(canManage: boolean) {
  const queryClient = useQueryClient()
  const running = useRef(new Set<string>())
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(() => new Set())

  const action = useCallback<VictorAction>(async (key, success, work, refresh = []) => {
    if (!canManage) {
      toast.error("Only the Victor head or an administrator can change this.")
      return false
    }
    if (running.current.has(key)) return false
    running.current.add(key)
    setBusyKeys(new Set(running.current))
    try {
      await work()
      toast.success(success)
      return true
    } catch (error) {
      notifyError(error, "The change could not be saved")
      return false
    } finally {
      // After a failure too: part of the work may have been saved. Waiting for
      // the new figures keeps "Record sale" busy until the stock is right; a
      // refresh that fails keeps the loaded rows and says so above them.
      await Promise.all(refresh.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      running.current.delete(key)
      setBusyKeys(new Set(running.current))
    }
  }, [canManage, queryClient])

  const isBusy = useCallback((key: string) => busyKeys.has(key), [busyKeys])
  return { action, isBusy }
}
