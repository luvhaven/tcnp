"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createClient } from "@/lib/supabase/client"
import { Notice, RecordRow, StateBadge, Choice, FormWindow } from "@/components/nests/parts"
import {
  AssignInspectionWindow, BLANK_INSPECTION, BLANK_ISSUE, BLANK_ITEM, BLANK_ROOM, BLANK_STAY, IssueWindow, ItemWindow, RoomWindow, StayWindow,
} from "@/components/nests/RoomForms"
import { HoodTabs } from "@/components/route/HoodTabs"
import { Fact, Facts, Row, Rows, Section, SidePanel, WithSidePanel } from "@/components/route/PageParts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { Field } from "@/components/ui/field"
import { ListState } from "@/components/ui/list-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { papaChoices } from "@/lib/papa-reuse"
import { uploadErrorForUser } from "@/lib/headshot-image"
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS, photoExtension, preparePhotoForUpload } from "@/lib/photo-upload"
import { UPLOAD_RULES, validateUploadFiles } from "@/lib/security/upload-validation"
import { mustSave } from "@/lib/save-check"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import InspectionDialog, { type InspectionOutcome } from "@/components/nests/InspectionDialog"
import NestArrivals from "@/components/nests/NestArrivals"
import {
  currentStay, formatRoomDate as fmtDate, INSPECTION_CHECKS, isLateInspection, isOpenInspection, isOpenIssue, lagosInputToIso as toIso,
  orderInspections, orderStays, ROOM_STATUSES, showsOnProgramme, statusLabel,
} from "@/components/nests/room-state"
import { nestPapaName, useNestPapas, type NestPapa } from "@/components/nests/use-nest-papas"

export const ROOM_TABS = ["arrivals", "rooms", "stays", "inspections", "contents", "issues"] as const
export type RoomTab = (typeof ROOM_TABS)[number]
/** The window that is open: the page's one orange button opens it. */
export type RoomAdding = "room" | "stay" | "inspection" | "item" | "issue" | null

type RoomOperationsProps = {
  nests: any[]
  selectedProgram: string
  /** False until the page knows which programme to show, so the arrivals are read once. */
  programmeReady?: boolean
  /** The page keeps the tab in the address bar; Arrivals has its own place in the hood. */
  tab: RoomTab
  onTab: (tab: RoomTab) => void
  adding: RoomAdding
  onAdding: (next: RoomAdding) => void
}

const INNER_TABS = [
  { value: "rooms", label: "Rooms" }, { value: "stays", label: "Room stays" }, { value: "inspections", label: "Inspections" },
  { value: "contents", label: "Gifts and items" }, { value: "issues", label: "Issues" },
]

const FINISHED_STAY = ["checked_out", "cancelled"]
const MAY_CHECK_IN = ["planned", "reserved", "preparing", "ready"]
const pictures = <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-44 rounded-xl" />)}</div>

export default function RoomOperations({ nests, selectedProgram, programmeReady = true, tab, onTab, adding, onAdding }: RoomOperationsProps) {
  const supabase = createClient()
  const queryClient = useQueryClient()

  const [roomForm, setRoomForm] = useState(BLANK_ROOM)
  const [stayForm, setStayForm] = useState(BLANK_STAY)
  const [inspectionForm, setInspectionForm] = useState(BLANK_INSPECTION)
  const [itemForm, setItemForm] = useState(BLANK_ITEM)
  const [itemPhoto, setItemPhoto] = useState<File | null>(null)
  const [issueForm, setIssueForm] = useState(BLANK_ISSUE)
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({})

  const [inspecting, setInspecting] = useState<string | null>(null)
  const [openRoom, setOpenRoom] = useState<string | null>(null)
  const [resolving, setResolving] = useState<string | null>(null)
  // Empties the browser's own file box too, which kept the last photo's name.
  const [photoInputKey, setPhotoInputKey] = useState(0)

  // Unit access is already on the page; asking the database again cost three requests.
  const access = useUnitAccess("november_nest")
  // Each read waits for a tab that shows it.
  const on = (...tabs: (typeof ROOM_TABS)[number][]) => tabs.includes(tab)
  const refresh = useCallback((...keys: string[]) => {
    for (const key of keys) void queryClient.invalidateQueries({ queryKey: [key] })
  }, [queryClient])

  const roomsQuery = useQuery({
    queryKey: ["nest-rooms"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("nest_rooms").select("*").order("room_number")
      if (error) throw error
      return data || []
    },
  })

  const staysQuery = useQuery({
    queryKey: ["nest-room-stays"],
    enabled: on("arrivals", "stays", "inspections"),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("nest_room_stays").select("*").order("planned_check_in", { ascending: false, nullsFirst: true }).limit(300) // newest first: the limit must drop old stays, not the coming ones
      if (error) throw error
      return data || []
    },
  })

  const guestsQuery = useQuery({
    queryKey: ["nest-room-guests"],
    enabled: on("stays"),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("nest_room_guests").select("*").order("created_at", { ascending: false }).limit(600)
      if (error) throw error
      return data || []
    },
  })

  const inspectionsQuery = useQuery({
    queryKey: ["nest-room-inspections"],
    enabled: on("rooms", "inspections"),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("nest_room_inspections").select("*").order("due_at", { ascending: false, nullsFirst: true }).limit(300)
      if (error) throw error
      return data || []
    },
  })

  const itemsQuery = useQuery({
    queryKey: ["nest-room-items"],
    enabled: on("contents"),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("nest_room_items").select("*").order("created_at", { ascending: false }).limit(400)
      if (error) throw error
      const rows = data || []
      const paths = rows.filter((item: any) => item.photo_path).map((item: any) => item.photo_path as string)
      if (paths.length === 0) return rows
      // One request for every photo link. Without the links the items still show.
      const signed = await supabase.storage.from("nest-room-media").createSignedUrls(paths, 60 * 60)
      const urls = new Map((signed.data ?? []).map((link) => [link.path, link.signedUrl]))
      return rows.map((item: any) => ({ ...item, photo_url: (item.photo_path && urls.get(item.photo_path)) || null }))
    },
  })

  const issuesQuery = useQuery({
    queryKey: ["nest-room-issues"],
    enabled: on("issues"),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("nest_room_issues").select("*").order("created_at", { ascending: false }).limit(400)
      if (error) throw error
      return data || []
    },
  })

  // Safety decisions and the open count must not depend on the paginated
  // issue-history view. This read stays small: only what is still open.
  const blockingIssuesQuery = useQuery({
    queryKey: ["nest-room-blocking-issues"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("nest_room_issues")
        .select("id,room_id,status,next_use_blocked")
        .not("status", "in", "(resolved,verified,closed)")
      if (error) throw error
      return data || []
    },
  })

  const peopleQuery = useQuery({
    queryKey: ["nest-operations-people"],
    enabled: on("inspections", "issues"),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("users").select("id,full_name,role,oscar").eq("is_active", true).order("full_name").limit(500)
      if (error) throw error
      return data || []
    },
  })

  const papasQuery = useQuery({
    queryKey: ["nest-papa-arrivals", selectedProgram],
    enabled: programmeReady && on("arrivals"),
    queryFn: async () => {
      let query = (supabase as any)
        .from("papas")
        .select("id,program_id,title,full_name,arrival_date,departure_date,arrival_city,arrival_country,flight_number,airline,flight_provider,flight_arrival_time,flight_departure_time,dietary_restrictions,food_preferences,special_requirements,entourage_count,entourage_size,flight_itineraries(id,status,flight_legs(*))")
        .or("is_deleted.is.null,is_deleted.eq.false")
        // Latest first: past the limit it is the oldest arrivals that drop out.
        .order("arrival_date", { ascending: false, nullsFirst: true })
        .limit(180)
      if (selectedProgram !== "all") query = query.eq("program_id", selectedProgram)
      const { data, error } = await query
      if (error) throw error

      return data || []
    },
  })
  const namesQuery = useNestPapas(on("arrivals", "stays", "inspections"))

  useEffect(() => {
    // The database moves the room's own status with each of these, so the rooms are read again too.
    const changed = () => refresh("nest-rooms", "nest-room-stays", "nest-room-inspections", "nest-room-items", "nest-room-issues", "nest-room-blocking-issues")
    const channel = supabase
      .channel("nest-room-operations-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "nest_room_stays" }, changed)
      .on("postgres_changes", { event: "*", schema: "public", table: "nest_room_inspections" }, changed)
      .on("postgres_changes", { event: "*", schema: "public", table: "nest_room_items" }, changed)
      .on("postgres_changes", { event: "*", schema: "public", table: "nest_room_issues" }, changed)
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [refresh, supabase])

  const userId = access.currentUser?.id ?? null
  const canManage = access.canManage
  const canContribute = canManage || access.isMember
  const rooms = useMemo(() => roomsQuery.data ?? [], [roomsQuery.data])
  const stays = useMemo(() => staysQuery.data ?? [], [staysQuery.data])
  const guests = guestsQuery.data || []
  const inspections = inspectionsQuery.data || []
  const items = itemsQuery.data || []
  const issues = issuesQuery.data || []
  const unresolvedIssues = blockingIssuesQuery.data || []
  const people = useMemo(() => peopleQuery.data ?? [], [peopleQuery.data])

  const visibleNests = nests.filter((nest: any) => showsOnProgramme(nest, selectedProgram))
  const visibleNestIds = useMemo(() => new Set(visibleNests.map((nest: any) => nest.id)), [visibleNests])
  const visibleRooms = rooms.filter((room: any) => visibleNestIds.has(room.nest_id))
  const visibleRoomIds = useMemo(() => new Set(visibleRooms.map((room: any) => room.id)), [visibleRooms])
  const visibleStays: any[] = orderStays(stays.filter((stay: any) => visibleRoomIds.has(stay.room_id) && showsOnProgramme(stay, selectedProgram)))
  const visibleInspections: any[] = orderInspections(inspections.filter((inspection: any) => visibleRoomIds.has(inspection.room_id)))
  const visibleItems = items.filter((item: any) => visibleRoomIds.has(item.room_id))
  const visibleIssues = issues.filter((issue: any) => visibleRoomIds.has(issue.room_id))
  const openIssues = unresolvedIssues.filter((issue: any) => visibleRoomIds.has(issue.room_id))
  const blockedRoomIds = new Set(unresolvedIssues.filter((issue: any) => issue.next_use_blocked).map((issue: any) => issue.room_id))

  const nestById = useMemo(() => new Map<string, any>(nests.map((nest: any) => [nest.id, nest] as [string, any])), [nests])
  const roomById = useMemo(() => new Map<string, any>(rooms.map((room: any) => [room.id, room] as [string, any])), [rooms])
  const papaById = useMemo(() => new Map<string, NestPapa>((namesQuery.data ?? []).map((papa) => [papa.id, papa] as [string, NestPapa])), [namesQuery.data])
  const inHouse = useMemo(() => new Set<string>(stays.filter((stay: any) => stay.status === "checked_in" && stay.papa_id).map((stay: any) => stay.papa_id as string)), [stays])
  const personById = useMemo(() => new Map<string, any>(people.map((person: any) => [person.id, person] as [string, any])), [people])

  const resetRoomForm = () => setRoomForm(BLANK_ROOM)
  const resetStayForm = () => setStayForm({ ...BLANK_STAY, program_id: selectedProgram === "all" ? "" : selectedProgram })
  const resetInspectionForm = () => setInspectionForm(BLANK_INSPECTION)
  const resetItemForm = () => { setItemForm(BLANK_ITEM); setItemPhoto(null); setPhotoInputKey((key) => key + 1) }
  const resetIssueForm = () => setIssueForm(BLANK_ISSUE)

  const createRoom = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before adding a room")
      if (!roomForm.nest_id || !roomForm.room_number.trim()) throw new UserFacingError("Choose a Nest and enter the room number")
      const { error } = await (supabase as any).from("nest_rooms").insert({
        nest_id: roomForm.nest_id,
        room_number: roomForm.room_number.trim(),
        name: roomForm.name.trim() || null,
        room_type: roomForm.room_type,
        floor: roomForm.floor.trim() || null,
        status: "preparing",
        notes: roomForm.notes.trim() || null,
        created_by: userId,
      })
      if (error) throw error
    },
    onSuccess: () => { toast.success("Room added to Nest"); onAdding(null); resetRoomForm(); refresh("nest-rooms") },
    onError: (error: any) => notifyError(error, "Room could not be added"),
  })

  const updateRoomStatus = useMutation({
    mutationFn: async ({ roomId, status }: { roomId: string; status: string }) => {
      await mustSave((supabase as any).from("nest_rooms").update({ status }).eq("id", roomId).select("id"))
    },
    onSuccess: () => { toast.success("Room status updated"); refresh("nest-rooms") },
    onError: (error: any) => notifyError(error, "Room status could not be updated"),
  })

  const createStay = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before assigning a room")
      if (!stayForm.room_id || !stayForm.papa_id || !stayForm.planned_check_in || !stayForm.planned_check_out) throw new UserFacingError("Room, Papa and planned dates are required")
      const plannedIn = toIso(stayForm.planned_check_in)
      const plannedOut = toIso(stayForm.planned_check_out)
      if (!plannedIn || !plannedOut) throw new UserFacingError("Enter both planned dates and times")
      if (plannedOut <= plannedIn) throw new UserFacingError("Check-out must be after check-in")
      // Without the open issues, a room closed for safety would look free.
      if (blockingIssuesQuery.data === undefined || blockingIssuesQuery.isError) throw new UserFacingError("The room's open issues could not be checked. Retry, then assign the stay.")
      const room = roomById.get(stayForm.room_id)
      if (room?.status === "out_of_service" || blockedRoomIds.has(stayForm.room_id)) {
        throw new UserFacingError("Resolve the room's blocking issue before assigning another stay")
      }
      // The database refuses two active stays in one room on the same dates, but
      // cannot say who is there. The stays on screen can, so look at them first.
      if (staysQuery.data === undefined) throw new UserFacingError("The existing stays have not loaded, so a double booking could not be ruled out. Try again in a moment.")
      const newStart = new Date(plannedIn).getTime()
      const newEnd = new Date(plannedOut).getTime()
      const clash = stays.find((stay: any) => {
        if (stay.room_id !== stayForm.room_id || stay.status === "cancelled") return false
        const start = new Date(stay.actual_check_in || stay.planned_check_in).getTime()
        // A guest who has already left frees the room from their actual check-out.
        const endValue = stay.status === "checked_out" && stay.actual_check_out ? stay.actual_check_out : stay.planned_check_out
        const end = new Date(endValue).getTime()
        if (Number.isNaN(start) || Number.isNaN(end)) return false
        return start < newEnd && newStart < end
      })
      if (clash) {
        const clashPapa = papaById.get(clash.papa_id)
        const who = nestPapaName(clashPapa) || "another guest"
        const endValue = clash.status === "checked_out" && clash.actual_check_out ? clash.actual_check_out : clash.planned_check_out
        throw new UserFacingError(
          `Room ${room?.room_number ?? ""} is already booked for ${who} from ${fmtDate(clash.actual_check_in || clash.planned_check_in)} to ${fmtDate(endValue)}. Choose other dates or another room.`
        )
      }
      const programId = stayForm.program_id || nestById.get(room?.nest_id)?.program_id || papaById.get(stayForm.papa_id)?.program_id
      const { data: stay, error } = await (supabase as any).from("nest_room_stays").insert({
        room_id: stayForm.room_id,
        papa_id: stayForm.papa_id,
        program_id: programId || null,
        planned_check_in: plannedIn,
        planned_check_out: plannedOut,
        status: "planned",
        special_requests: stayForm.special_requests.trim() || null,
        assigned_by: userId,
      }).select("id").single()
      if (error) throw error

      const papa = papaById.get(stayForm.papa_id)
      const additionalGuests = stayForm.guest_names.split(/[\n,]/).map((name) => name.trim()).filter(Boolean)
      const guestRows = [
        { stay_id: stay.id, full_name: nestPapaName(papa) || "Papa", relationship: "primary guest", is_primary: true },
        ...additionalGuests.map((name) => ({ stay_id: stay.id, full_name: name, relationship: "entourage", is_primary: false })),
      ]
      const guestResult = await (supabase as any).from("nest_room_guests").insert(guestRows)
      if (guestResult.error) {
        await (supabase as any).from("nest_room_stays").delete().eq("id", stay.id)
        throw guestResult.error
      }
    },
    onSuccess: () => { toast.success("Room stay and guests assigned"); onAdding(null); resetStayForm(); refresh("nest-rooms", "nest-room-stays", "nest-room-guests") },
    onError: (error: any) => notifyError(error, "Room stay could not be created"),
  })

  const updateStayStatus = useMutation({
    mutationFn: async ({ stayId, status }: { stayId: string; status: "checked_in" | "checked_out" }) => {
      const update = status === "checked_in" ? { status, actual_check_in: new Date().toISOString() } : { status, actual_check_out: new Date().toISOString() }
      await mustSave((supabase as any).from("nest_room_stays").update(update).eq("id", stayId).select("id"))
    },
    onSuccess: (_, variables) => { toast.success(variables.status === "checked_in" ? "Guest checked in" : "Guest checked out"); refresh("nest-rooms", "nest-room-stays") },
    onError: (error: any) => notifyError(error, "Stay could not be updated"),
  })

  const createInspection = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before assigning an inspection")
      if (!inspectionForm.room_id || !inspectionForm.assigned_to || !inspectionForm.due_at) throw new UserFacingError("Room, inspector and due time are required")
      const { error } = await (supabase as any).from("nest_room_inspections").insert({
        room_id: inspectionForm.room_id,
        stay_id: inspectionForm.stay_id || null,
        assigned_to: inspectionForm.assigned_to,
        due_at: toIso(inspectionForm.due_at),
        status: "assigned",
        notes: inspectionForm.notes.trim() || null,
      })
      if (error) throw error
    },
    onSuccess: () => { toast.success("Room inspection assigned"); onAdding(null); resetInspectionForm(); refresh("nest-rooms", "nest-room-inspections") },
    onError: (error: any) => notifyError(error, "Inspection could not be assigned"),
  })

  const completeInspection = useMutation({
    mutationFn: async ({ inspection, outcome }: { inspection: any; outcome: InspectionOutcome }) => {
      if (!userId) throw new UserFacingError("Sign in again before confirming the inspection")
      await mustSave((supabase as any).from("nest_room_inspections").update({
        inspected_by: userId,
        inspected_at: new Date().toISOString(),
        status: outcome.status,
        checklist: outcome.checklist,
        // What the assigner wrote stays above what the inspector found.
        notes: [inspection.notes, outcome.note].filter(Boolean).join("\n") || null,
      }).eq("id", inspection.id).select("id"))
    },
    onSuccess: (_, { inspection, outcome }) => {
      toast.success(outcome.status === "passed" ? "Room inspection confirmed" : "Room flagged for attention")
      setInspecting(null)
      refresh("nest-rooms", "nest-room-inspections")
      if (outcome.reportIssue) {
        setIssueForm({ room_id: inspection.room_id, stay_id: inspection.stay_id || "", title: outcome.failed.join(", "), description: outcome.note, severity: "medium", assigned_to: "", next_use_blocked: false })
        onTab("issues")
        onAdding("issue")
      }
    },
    onError: (error: any) => notifyError(error, "Inspection could not be completed"),
  })

  const createItem = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before adding room contents")
      if (!itemForm.room_id || !itemForm.item_name.trim()) throw new UserFacingError("Room and item name are required")
      let photoPath: string | null = null
      if (itemPhoto) {
        // nest-room-media accepts only jpeg/png/webp up to 10 MB. Shrink
        // phone photos (HEIC, 12 MB shots) to a WebP or JPEG before uploading.
        const photo = await preparePhotoForUpload(itemPhoto, { maxSide: 1600, maxBytes: UPLOAD_RULES.roomPhoto.maxBytes, ...LIGHT_PHOTO })
        const invalid = validateUploadFiles([photo], UPLOAD_RULES.roomPhoto)
        if (invalid) throw new UserFacingError(invalid)
        photoPath = `${itemForm.room_id}/${crypto.randomUUID()}.${photoExtension(photo)}`
        const upload = await supabase.storage.from("nest-room-media").upload(photoPath, photo, { contentType: photo.type, cacheControl: PHOTO_CACHE_SECONDS, upsert: false })
        if (upload.error) throw uploadErrorForUser(upload.error)
      }
      const { error } = await (supabase as any).from("nest_room_items").insert({
        room_id: itemForm.room_id,
        stay_id: itemForm.stay_id || null,
        item_name: itemForm.item_name.trim(),
        quantity: itemForm.quantity,
        category: itemForm.category,
        photo_path: photoPath,
        status: "placed",
        notes: itemForm.notes.trim() || null,
        created_by: userId,
      })
      if (error) {
        if (photoPath) await supabase.storage.from("nest-room-media").remove([photoPath])
        throw error
      }
    },
    onSuccess: () => { toast.success("Room contents recorded"); onAdding(null); resetItemForm(); refresh("nest-room-items") },
    onError: (error: any) => notifyError(error, "Room contents could not be saved"),
  })

  const createIssue = useMutation({
    mutationFn: async () => {
      if (!userId) throw new UserFacingError("Sign in again before reporting an issue")
      if (!issueForm.room_id || !issueForm.title.trim() || !issueForm.description.trim()) throw new UserFacingError("Room, title and description are required")
      const { error } = await (supabase as any).from("nest_room_issues").insert({
        room_id: issueForm.room_id,
        stay_id: issueForm.stay_id || null,
        title: issueForm.title.trim(),
        description: issueForm.description.trim(),
        severity: issueForm.severity,
        status: "open",
        reported_by: userId,
        assigned_to: issueForm.assigned_to || null,
        next_use_blocked: issueForm.next_use_blocked,
      })
      if (error) throw error
    },
    onSuccess: () => { toast.success("Room issue reported"); onAdding(null); resetIssueForm(); refresh("nest-rooms", "nest-room-issues", "nest-room-blocking-issues") },
    onError: (error: any) => notifyError(error, "Room issue could not be reported"),
  })

  const resolveIssue = useMutation({
    mutationFn: async (id: string) => {
      const notes = (resolutionDrafts[id] || "").trim()
      if (!notes) throw new UserFacingError("Add resolution notes before closing the issue")
      await mustSave((supabase as any).from("nest_room_issues").update({ status: "resolved", resolved_at: new Date().toISOString(), resolution_notes: notes, next_use_blocked: false }).eq("id", id).select("id"))
    },
    onSuccess: (_, id) => { toast.success("Issue resolved and room history updated"); setResolving(null); setResolutionDrafts((current) => ({ ...current, [id]: "" })); refresh("nest-rooms", "nest-room-issues", "nest-room-blocking-issues") },
    onError: (error: any) => notifyError(error, "Issue could not be resolved"),
  })

  const roomFor = (papaId: string) => {
    // Rooms and stays are open to the Nest only; anyone else would read "No room" for everybody.
    if (!canContribute) return null
    if (staysQuery.data === undefined || roomsQuery.data === undefined) {
      return { text: staysQuery.isError || roomsQuery.isError ? "Room could not be checked" : "Checking the room" }
    }
    const stay: any = currentStay(stays, papaId)
    if (!stay) return { text: "No room assigned" }
    const room = roomById.get(stay.room_id)
    if (!room) return { text: "Room assigned" }
    return { text: `${nestById.get(room.nest_id)?.name ?? "Hotel"}, room ${room.room_number}`, status: blockedRoomIds.has(room.id) ? "out_of_service" : room.status }
  }
  // The full record opens only once a Papa has a Papa stay or a Nest journey,
  // so a guest with nothing but a room would be missing here without a word.
  const arrivals: any[] = papasQuery.data ?? []
  const arrivalIds = new Set(arrivals.map((papa: any) => papa.id))
  const roomOnly = papasQuery.data === undefined ? [] : Array.from(new Set(
    visibleStays.filter((stay: any) => stay.papa_id && !arrivalIds.has(stay.papa_id) && currentStay(stays, stay.papa_id)?.id === stay.id)
      .map((stay: any) => nestPapaName(papaById.get(stay.papa_id))).filter(Boolean),
  ))
  // A Papa used again has a record on each programme: offer the one on the programme this room is for.
  const stayPapas = papaChoices((namesQuery.data ?? []).filter((papa) => selectedProgram === "all" || papa.program_id === selectedProgram), {
    programId: selectedProgram !== "all" ? selectedProgram : nestById.get(roomById.get(stayForm.room_id)?.nest_id)?.program_id,
    selectedId: stayForm.papa_id,
  })
  const roomTitle = (room: any) => `${nestById.get(room?.nest_id)?.name ?? "Hotel"}, room ${room?.room_number ?? ""}`.trim()
  const inspectionOpen: any = inspecting ? inspections.find((inspection: any) => inspection.id === inspecting) : null

  const roomPicks = (list: any[]) => list.map((room: any) => ({ value: room.id as string, label: roomTitle(room) }))
  const personPicks = people.map((person: any) => ({ value: person.id as string, label: (person.full_name || "Officer") as string }))
  const stayName = (stay: any) => nestPapaName(papaById.get(stay.papa_id)) || "Guest stay"
  const readyRooms = visibleRooms.filter((room: any) => room.status === "ready" && !blockedRoomIds.has(room.id)).length
  const issuesNow = (count: number) => `${count} open ${count === 1 ? "issue" : "issues"}`
  const roomOpen: any = openRoom ? visibleRooms.find((room: any) => room.id === openRoom) : null
  const resolvingIssue: any = resolving ? issues.find((issue: any) => issue.id === resolving) : null

  const lastInspection = (roomId: string) => {
    if (inspectionsQuery.data === undefined) return inspectionsQuery.isError ? "Could not be checked" : "Checking"
    const latest: any = visibleInspections.filter((inspection: any) => inspection.room_id === roomId)
      .sort((a: any, b: any) => new Date(b.inspected_at || b.due_at || 0).getTime() - new Date(a.inspected_at || a.due_at || 0).getTime())[0]
    return latest ? statusLabel(latest.status, "Assigned") : "Not inspected"
  }
  const roomIssues = (roomId: string) => openIssues.filter((issue: any) => issue.room_id === roomId).length
  const reportOn = (roomId: string) => { setOpenRoom(null); setIssueForm({ ...BLANK_ISSUE, room_id: roomId }); onTab("issues"); onAdding("issue") }

  const stayGroups = [
    { title: "In the house", stays: visibleStays.filter((stay) => stay.status === "checked_in") },
    { title: "Coming", stays: visibleStays.filter((stay) => stay.status !== "checked_in" && !FINISHED_STAY.includes(stay.status)) },
    { title: "Finished", stays: visibleStays.filter((stay) => FINISHED_STAY.includes(stay.status)) },
  ]

  const stayRow = (stay: any) => {
    const names = guests.filter((guest: any) => guest.stay_id === stay.id).sort((a: any, b: any) => Number(b.is_primary) - Number(a.is_primary)).map((guest: any) => guest.full_name).join(", ")
    return (
      <RecordRow
        key={stay.id}
        title={stayName(stay)}
        state={stay.status && stay.status !== "planned" ? <StateBadge status={stay.status}>{statusLabel(stay.status)}</StateBadge> : undefined}
        actions={canManage && (
          <>
            {MAY_CHECK_IN.includes(stay.status || "planned") && <Button type="button" size="sm" variant="outline" disabled={updateStayStatus.isPending} pending={updateStayStatus.isPending && updateStayStatus.variables?.stayId === stay.id} onClick={() => updateStayStatus.mutate({ stayId: stay.id, status: "checked_in" })}>Check in</Button>}
            {stay.status === "checked_in" && <Button type="button" size="sm" variant="outline" disabled={updateStayStatus.isPending} pending={updateStayStatus.isPending && updateStayStatus.variables?.stayId === stay.id} onClick={() => updateStayStatus.mutate({ stayId: stay.id, status: "checked_out" })}>Check out</Button>}
          </>
        )}
      >
        <p className="font-semibold text-foreground">{roomTitle(roomById.get(stay.room_id))}</p>
        <p className="tabular-nums">Planned {fmtDate(stay.planned_check_in)} to {fmtDate(stay.planned_check_out)}</p>
        {(stay.actual_check_in || stay.actual_check_out) && (
          <p className="tabular-nums">
            {stay.actual_check_in && `Checked in ${fmtDate(stay.actual_check_in)}`}
            {stay.actual_check_in && stay.actual_check_out && ", "}
            {stay.actual_check_out && `${stay.actual_check_in ? "out" : "Checked out"} ${fmtDate(stay.actual_check_out)}`}
          </p>
        )}
        <p>In the room: {names || (guestsQuery.data !== undefined ? "names not given yet" : guestsQuery.isError ? "names could not be loaded" : "loading names")}</p>
      </RecordRow>
    )
  }

  const inspectionRow = (inspection: any) => {
    const inspector = personById.get(inspection.assigned_to)
    const completedBy = personById.get(inspection.inspected_by)
    const mine = inspection.assigned_to === userId
    const done = !isOpenInspection(inspection)
    const failed = done && inspection.checklist ? INSPECTION_CHECKS.filter((check) => inspection.checklist[check.key] === false).map((check) => statusLabel(check.key)) : []
    return (
      <RecordRow
        key={inspection.id}
        title={roomTitle(roomById.get(inspection.room_id))}
        state={done ? <StateBadge status={inspection.status}>{statusLabel(inspection.status)}</StateBadge> : isLateInspection(inspection) ? <Badge variant="warning">Overdue</Badge> : undefined}
        actions={!done && (canManage || mine) && <Button type="button" size="sm" variant={mine ? "dark" : "outline"} onClick={() => setInspecting(inspection.id)}>Do the inspection</Button>}
      >
        <p>{mine ? "Assigned to you" : `Assigned to ${inspector?.full_name || "a Nest officer"}`}, due {fmtDate(inspection.due_at, "at no set time")}</p>
        {inspection.inspected_at && <p>Confirmed by {completedBy?.full_name || "a Nest officer"}, {fmtDate(inspection.inspected_at)}</p>}
        {/* Older results marked all six without looking and gave no reason, so they name no problem. */}
        {failed.length > 0 && (inspection.notes || failed.length < INSPECTION_CHECKS.length) && <p className="font-semibold text-warning-text">Problems: {failed.join(", ")}</p>}
        {inspection.notes && <p className="whitespace-pre-line">{inspection.notes}</p>}
      </RecordRow>
    )
  }

  const issueRow = (issue: any) => {
    const assignee = personById.get(issue.assigned_to)
    const open = isOpenIssue(issue)
    const serious = issue.severity === "critical" || issue.severity === "high"
    return (
      <RecordRow
        key={issue.id}
        title={issue.title}
        state={open
          ? <>
              {issue.next_use_blocked && <Badge variant="warning">Room closed</Badge>}
              <Badge variant={serious ? "warning" : "secondary"}>{statusLabel(issue.severity)}</Badge>
              {issue.status && issue.status !== "open" && <StateBadge status={issue.status}>{statusLabel(issue.status)}</StateBadge>}
            </>
          : <StateBadge status={issue.status}>{statusLabel(issue.status)}</StateBadge>}
        actions={open && (canManage || issue.assigned_to === userId) && <Button type="button" size="sm" variant="outline" onClick={() => setResolving(issue.id)}>Mark as put right</Button>}
      >
        <p className="font-semibold text-foreground">{roomTitle(roomById.get(issue.room_id))}{assignee?.full_name && <span className="font-normal text-muted-foreground">, with {assignee.full_name}</span>}</p>
        <p className="whitespace-pre-line text-body text-foreground">{issue.description}</p>
        {!open && <p className="whitespace-pre-line">{[issue.resolved_at && fmtDate(issue.resolved_at, ""), issue.resolution_notes].filter(Boolean).join(": ")}</p>}
      </RecordRow>
    )
  }

  const doInspections = visibleInspections.filter(isOpenInspection)
  const doneInspections = visibleInspections.filter((inspection) => !isOpenInspection(inspection))
  const openList = visibleIssues.filter(isOpenIssue)
  const closedList = visibleIssues.filter((issue: any) => !isOpenIssue(issue))
  const hotels = visibleNests.map((nest: any) => ({ nest, rooms: visibleRooms.filter((room: any) => room.nest_id === nest.id) })).filter((group: any) => group.rooms.length > 0)

  const roomPanel = roomOpen && (
    <SidePanel
      title={`Room ${roomOpen.room_number}`}
      detail={nestById.get(roomOpen.nest_id)?.name || "Hotel"}
      onClose={() => setOpenRoom(null)}
      actions={canContribute && <Button type="button" variant="outline" onClick={() => reportOn(roomOpen.id)}>Report an issue</Button>}
    >
      {canManage && (
        <Choice
          label="State"
          value={roomOpen.status || "preparing"}
          onChange={(status) => updateRoomStatus.mutate({ roomId: roomOpen.id, status })}
          disabled={updateRoomStatus.isPending}
          options={ROOM_STATUSES.map((status) => ({ value: status, label: statusLabel(status) }))}
          hint="Check-ins, inspections and issues set this by themselves. What you pick here lasts until the next one."
        />
      )}
      <Facts className={canManage ? "mt-3" : undefined}>
        {(!canManage || blockedRoomIds.has(roomOpen.id)) && <Fact name={canManage ? "Now" : "State"}>{blockedRoomIds.has(roomOpen.id) ? <span className="text-warning-text">Closed by an open issue</span> : statusLabel(roomOpen.status || "preparing")}</Fact>}
        <Fact name="Room" detail={roomOpen.floor ? `Floor ${roomOpen.floor}` : undefined}>{roomOpen.name || statusLabel(roomOpen.room_type, "Room")}</Fact>
        <Fact name="Last inspection">{lastInspection(roomOpen.id)}</Fact>
        <Fact name="Open issues">{blockingIssuesQuery.data === undefined ? "Not known" : roomIssues(roomOpen.id) || "None"}</Fact>
        {roomOpen.notes && <Fact name="Notes"><span className="whitespace-pre-line font-normal">{roomOpen.notes}</span></Fact>}
      </Facts>
    </SidePanel>
  )

  const readiness = visibleRooms.length > 0 && (
    <p className="flex flex-wrap items-center gap-x-1.5 px-2 text-body text-muted-foreground nav:px-0">
      <span className="tabular-nums">{blockingIssuesQuery.data === undefined ? `${visibleRooms.length} rooms.` : `${readyRooms} of ${visibleRooms.length} ${visibleRooms.length === 1 ? "room" : "rooms"} ready.`}</span>
      {openIssues.length > 0 && tab !== "issues" && (
        <button type="button" className="hit-area relative inline-flex min-h-11 items-center font-semibold text-warning-text underline underline-offset-4" onClick={() => onTab("issues")}>{issuesNow(openIssues.length)}</button>
      )}
    </p>
  )

  return (
    <div className="space-y-4">
      {tab === "arrivals" ? (
        <div className="space-y-4">
          {readiness}
          <ListState
            query={papasQuery}
            isEmpty={arrivals.length === 0}
            errorTitle="The arrivals did not load"
            skeleton={<div className="space-y-3" aria-hidden="true">{Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-36 rounded-xl" />)}</div>}
            empty={<EmptyState title="No arrivals for this programme" description="Papas appear here once their stay or their journey to the Nest is planned." />}
          >
            <NestArrivals papas={arrivals} inHouse={inHouse} roomFor={roomFor} />
          </ListState>
          {roomOnly.length > 0 && <p className="rounded-xl bg-card px-3.5 py-3.5 text-body">Also booked into a room: {roomOnly.join(", ")}. <span className="text-muted-foreground">Their arrival details open to the Nest once a Papa stay is recorded for them.</span></p>}
        </div>
      ) : (
        <Tabs value={tab} onValueChange={(next) => onTab(next as RoomTab)}>
          <HoodTabs flush label="Rooms" items={INNER_TABS.map((item) => item.value === "issues" && blockingIssuesQuery.data !== undefined && roomsQuery.data !== undefined ? { ...item, count: openIssues.length } : item)} />

          <TabsContent value="rooms" className="space-y-4">
            {blockingIssuesQuery.isError && <Notice retrying={blockingIssuesQuery.isFetching} onRetry={() => void blockingIssuesQuery.refetch()}>Open room issues could not be checked, so a closed room may not be marked.</Notice>}
            <ListState
              query={roomsQuery}
              isEmpty={visibleRooms.length === 0}
              errorTitle="The rooms did not load"
              empty={<EmptyState title="No rooms here yet" description={canManage ? "Add the rooms of each hotel, then inspect them before the guests come." : "The Nest head adds the rooms of each hotel."} />}
            >
              <WithSidePanel panel={roomPanel || undefined}>
                <div className="space-y-5">
                  {readiness}
                  {hotels.map(({ nest, rooms: hotelRooms }: any) => (
                    <Section key={nest.id} title={nest.name} count={hotelRooms.length}>
                      <Rows>
                        {hotelRooms.map((room: any) => {
                          const blocked = blockedRoomIds.has(room.id)
                          const count = roomIssues(room.id)
                          return (
                            <Row
                              key={room.id}
                              title={`Room ${room.room_number}`}
                              detail={<>
                                {[room.name, statusLabel(room.room_type, "Room"), room.floor && `floor ${room.floor}`].filter(Boolean).join(", ")}
                                {count > 0 && <span className="block font-semibold text-warning-text">{issuesNow(count)}</span>}
                              </>}
                              trailing={<StateBadge status={blocked ? "out_of_service" : room.status}>{blocked ? "Closed" : statusLabel(room.status || "preparing")}</StateBadge>}
                              selected={openRoom === room.id}
                              onOpen={() => setOpenRoom(room.id)}
                            />
                          )
                        })}
                      </Rows>
                    </Section>
                  ))}
                </div>
              </WithSidePanel>
            </ListState>
          </TabsContent>

          <TabsContent value="stays" className="space-y-4">
            {canManage && blockingIssuesQuery.isError && <Notice retrying={blockingIssuesQuery.isFetching} onRetry={() => void blockingIssuesQuery.refetch()}>Open room issues could not be checked, so no room can be assigned yet.</Notice>}
            {canManage && namesQuery.isError && <Notice retrying={namesQuery.isFetching} onRetry={() => void namesQuery.refetch()}>The Papas could not be loaded.</Notice>}
            <ListState query={staysQuery} isEmpty={visibleStays.length === 0} errorTitle="The room stays did not load" empty={<EmptyState title="No rooms assigned yet" description={canManage ? "Assign a room to a Papa and everyone who shares it." : "The Nest head assigns the rooms."} />}>
              <div className="space-y-5">
                {stayGroups.filter((group) => group.stays.length > 0).map((group) => (
                  <Section key={group.title} title={group.title} count={group.stays.length}><Rows>{group.stays.map(stayRow)}</Rows></Section>
                ))}
              </div>
            </ListState>
          </TabsContent>

          <TabsContent value="inspections" className="space-y-4">
            {canManage && peopleQuery.isError && <Notice retrying={peopleQuery.isFetching} onRetry={() => void peopleQuery.refetch()}>The officers could not be loaded.</Notice>}
            <ListState query={inspectionsQuery} isEmpty={visibleInspections.length === 0} errorTitle="The inspections did not load" empty={<EmptyState title="No inspections yet" description={canManage ? "Assign one to an officer before a guest moves in." : "Inspections given to you appear here."} />}>
              <div className="space-y-5">
                {doInspections.length > 0 && <Section title="To do" count={doInspections.length}><Rows>{doInspections.map(inspectionRow)}</Rows></Section>}
                {doneInspections.length > 0 && <Section title="Done" count={doneInspections.length}><Rows>{doneInspections.map(inspectionRow)}</Rows></Section>}
              </div>
            </ListState>
          </TabsContent>

          <TabsContent value="contents">
            <ListState query={itemsQuery} isEmpty={visibleItems.length === 0} errorTitle="The gifts and items did not load" skeleton={pictures} empty={<EmptyState title="No gifts or items yet" description={canContribute ? "Record what is placed in each room, with a photo." : "What is placed in each room appears here."} />}>
              <ul className="grid grid-cols-1 items-start gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
                {visibleItems.map((item: any) => {
                  const room = roomById.get(item.room_id)
                  return (
                    <li key={item.id} className="min-w-0">
                      <Card>
                        {item.photo_url
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={item.photo_url} alt={`${item.item_name} in room ${room?.room_number || ""}`} loading="lazy" className="aspect-[4/3] w-full object-cover" />
                          : item.photo_path ? <p className="bg-muted px-3.5 py-3 text-caption text-muted-foreground">The photo did not load</p> : null}
                        <div className="p-3.5">
                          <h3 className="break-words text-row">{item.item_name}{Number(item.quantity) > 1 && <span className="tabular-nums"> x {item.quantity}</span>}</h3>
                          <p className="mt-0.5 break-words text-caption text-muted-foreground">{roomTitle(room)}</p>
                          <p className="text-caption text-muted-foreground">{statusLabel(item.category)}</p>
                          {item.notes && <p className="mt-1.5 whitespace-pre-line break-words text-caption">{item.notes}</p>}
                        </div>
                      </Card>
                    </li>
                  )
                })}
              </ul>
            </ListState>
          </TabsContent>

          <TabsContent value="issues" className="space-y-4">
            {canContribute && peopleQuery.isError && <Notice retrying={peopleQuery.isFetching} onRetry={() => void peopleQuery.refetch()}>The officers could not be loaded.</Notice>}
            <ListState query={issuesQuery} isEmpty={visibleIssues.length === 0} errorTitle="The room issues did not load" empty={<EmptyState road="finished" title="No room issues" description="Report a fault as soon as it is seen, so the next guest does not meet it." />}>
              <div className="space-y-5">
                {openList.length > 0 && <Section title="Open" count={openList.length}><Rows>{openList.map(issueRow)}</Rows></Section>}
                {closedList.length > 0 && <Section title="Put right" count={closedList.length}><Rows>{closedList.map(issueRow)}</Rows></Section>}
              </div>
            </ListState>
          </TabsContent>
        </Tabs>
      )}

      <RoomWindow open={adding === "room"} onClose={() => { onAdding(null); resetRoomForm() }} values={roomForm} set={(change) => setRoomForm((current) => ({ ...current, ...change }))} onSubmit={() => createRoom.mutate()} pending={createRoom.isPending} nests={visibleNests.map((nest: any) => ({ value: nest.id, label: nest.name }))} />
      <StayWindow
        open={adding === "stay"} onClose={() => { onAdding(null); resetStayForm() }} values={stayForm} set={(change) => setStayForm((current) => ({ ...current, ...change }))} onSubmit={() => createStay.mutate()} pending={createStay.isPending}
        rooms={roomPicks(visibleRooms.filter((room: any) => !blockedRoomIds.has(room.id)))} papas={stayPapas.map((papa) => ({ value: papa.id, label: papa.label }))}
        notice={blockingIssuesQuery.isError && <Notice retrying={blockingIssuesQuery.isFetching} onRetry={() => void blockingIssuesQuery.refetch()}>Open room issues could not be checked, so no room can be assigned yet.</Notice>}
      />
      <AssignInspectionWindow
        open={adding === "inspection"} onClose={() => { onAdding(null); resetInspectionForm() }} values={inspectionForm} set={(change) => setInspectionForm((current) => ({ ...current, ...change }))} onSubmit={() => createInspection.mutate()} pending={createInspection.isPending}
        rooms={roomPicks(visibleRooms)} people={personPicks}
        stays={visibleStays.filter((stay: any) => !inspectionForm.room_id || stay.room_id === inspectionForm.room_id).map((stay: any) => ({ value: stay.id, label: stayName(stay) }))}
      />
      <ItemWindow open={adding === "item"} onClose={() => { onAdding(null); resetItemForm() }} values={itemForm} set={(change) => setItemForm((current) => ({ ...current, ...change }))} onSubmit={() => createItem.mutate()} pending={createItem.isPending} rooms={roomPicks(visibleRooms)} photo={itemPhoto} onPhoto={setItemPhoto} photoInputKey={photoInputKey} />
      <IssueWindow open={adding === "issue"} onClose={() => { onAdding(null); resetIssueForm() }} values={issueForm} set={(change) => setIssueForm((current) => ({ ...current, ...change }))} onSubmit={() => createIssue.mutate()} pending={createIssue.isPending} rooms={roomPicks(visibleRooms)} people={personPicks} />

      <FormWindow
        open={Boolean(resolvingIssue)}
        onClose={() => setResolving(null)}
        title={`${resolvingIssue?.title ?? "Issue"}: put right`}
        description={resolvingIssue?.next_use_blocked ? "This also opens the room again." : undefined}
        submitLabel="Mark as put right"
        pending={resolveIssue.isPending}
        onSubmit={() => { if (resolvingIssue) resolveIssue.mutate(resolvingIssue.id) }}
      >
        {/* What is typed is kept for each issue, so closing this loses nothing. */}
        <Field label="What was done" required>
          {(control) => <Textarea {...control} rows={3} required value={resolutionDrafts[resolving ?? ""] || ""} onChange={(event) => { const { value } = event.target; if (resolving) setResolutionDrafts((current) => ({ ...current, [resolving]: value })) }} />}
        </Field>
      </FormWindow>

      <InspectionDialog
        inspectionId={inspectionOpen?.id ?? null}
        roomName={roomTitle(roomById.get(inspectionOpen?.room_id))}
        canReportIssue={canContribute}
        saving={completeInspection.isPending}
        onClose={() => setInspecting(null)}
        onSave={(outcome) => completeInspection.mutate({ inspection: inspectionOpen, outcome })}
      />
    </div>
  )
}
