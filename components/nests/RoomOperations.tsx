"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  AlertTriangle,
  BedDouble,
  ClipboardCheck,
  Gift,
  ImageIcon,
  LogIn,
  LogOut,
  PackageCheck,
  Plane,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserRoundCheck,
  UsersRound,
  Wrench,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { papaChoices } from "@/lib/papa-reuse"
import { uploadErrorForUser } from "@/lib/headshot-image"
import { LIGHT_PHOTO, PHOTO_CACHE_SECONDS, photoExtension, preparePhotoForUpload } from "@/lib/photo-upload"
import { PHOTO_INPUT_ACCEPT, UPLOAD_RULES, validateUploadFiles } from "@/lib/security/upload-validation"
import { mustSave } from "@/lib/save-check"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import InspectionDialog, { type InspectionOutcome } from "@/components/nests/InspectionDialog"
import NestArrivals from "@/components/nests/NestArrivals"
import {
  currentStay, formatRoomDate as fmtDate, INSPECTION_CHECKS, isOpenInspection, isOpenIssue, lagosInputToIso as toIso,
  orderInspections, orderStays, ROOM_STATUSES, showsOnProgramme, statusLabel,
} from "@/components/nests/room-state"
import { useAddressParam } from "@/components/nests/use-address-param"
import { nestPapaName, useNestPapas, type NestPapa } from "@/components/nests/use-nest-papas"

type RoomOperationsProps = {
  nests: any[]
  selectedProgram: string
  /** False until the page knows which programme to show, so the arrivals are read once. */
  programmeReady?: boolean
}

const ROOM_TABS = ["arrivals", "rooms", "stays", "inspections", "contents", "issues"] as const

const badgeForStatus = (status?: string | null): "success" | "warning" | "destructive" | "secondary" | "outline" => {
  if (["ready", "passed", "resolved", "verified", "closed", "checked_in", "delivered"].includes(status || "")) return "success"
  if (["preparing", "assigned", "planned", "attention", "in_progress", "inspection_due", "reinspection_required"].includes(status || "")) return "warning"
  if (["out_of_service", "failed", "critical", "cancelled"].includes(status || "")) return "destructive"
  return "secondary"
}

function QueryNotice({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="font-medium">{title}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry} className="gap-2"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />Retry</Button>
    </div>
  )
}

const nothing = (text: string) => <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">{text}</p>

export default function RoomOperations({ nests, selectedProgram, programmeReady = true }: RoomOperationsProps) {
  const supabase = createClient()
  const queryClient = useQueryClient()

  const [roomForm, setRoomForm] = useState({ nest_id: "", room_number: "", name: "", room_type: "suite", floor: "", notes: "" })
  const [stayForm, setStayForm] = useState({ room_id: "", papa_id: "", program_id: "", planned_check_in: "", planned_check_out: "", special_requests: "", guest_names: "" })
  const [inspectionForm, setInspectionForm] = useState({ room_id: "", stay_id: "", assigned_to: "", due_at: "", notes: "" })
  const [itemForm, setItemForm] = useState({ room_id: "", stay_id: "", item_name: "", quantity: 1, category: "gift", notes: "" })
  const [itemPhoto, setItemPhoto] = useState<File | null>(null)
  const [issueForm, setIssueForm] = useState({ room_id: "", stay_id: "", title: "", description: "", severity: "medium", assigned_to: "", next_use_blocked: false })
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({})

  const [inspecting, setInspecting] = useState<string | null>(null)
  // Empties the browser's own file box too, which kept the last photo's name.
  const [photoInputKey, setPhotoInputKey] = useState(0)

  // Unit access is already on the page; asking the database again cost three requests.
  const access = useUnitAccess("november_nest")
  const [tab, selectTab] = useAddressParam("room", ROOM_TABS)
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
  const rooms = roomsQuery.data || []
  const stays = useMemo(() => staysQuery.data ?? [], [staysQuery.data])
  const guests = guestsQuery.data || []
  const inspections = inspectionsQuery.data || []
  const items = itemsQuery.data || []
  const issues = issuesQuery.data || []
  const unresolvedIssues = blockingIssuesQuery.data || []
  const people = peopleQuery.data || []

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

  const resetRoomForm = () => setRoomForm({ nest_id: "", room_number: "", name: "", room_type: "suite", floor: "", notes: "" })
  const resetStayForm = () => setStayForm({ room_id: "", papa_id: "", program_id: selectedProgram === "all" ? "" : selectedProgram, planned_check_in: "", planned_check_out: "", special_requests: "", guest_names: "" })
  const resetInspectionForm = () => setInspectionForm({ room_id: "", stay_id: "", assigned_to: "", due_at: "", notes: "" })
  const resetItemForm = () => { setItemForm({ room_id: "", stay_id: "", item_name: "", quantity: 1, category: "gift", notes: "" }); setItemPhoto(null); setPhotoInputKey((key) => key + 1) }
  const resetIssueForm = () => setIssueForm({ room_id: "", stay_id: "", title: "", description: "", severity: "medium", assigned_to: "", next_use_blocked: false })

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
    onSuccess: () => { toast.success("Room added to Nest"); resetRoomForm(); refresh("nest-rooms") },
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
    onSuccess: () => { toast.success("Room stay and guests assigned"); resetStayForm(); refresh("nest-rooms", "nest-room-stays", "nest-room-guests") },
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
    onSuccess: () => { toast.success("Room inspection assigned"); resetInspectionForm(); refresh("nest-rooms", "nest-room-inspections") },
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
        selectTab("issues")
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
    onSuccess: () => { toast.success("Room contents recorded"); resetItemForm(); refresh("nest-room-items") },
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
    onSuccess: () => { toast.success("Room issue reported"); resetIssueForm(); refresh("nest-rooms", "nest-room-issues", "nest-room-blocking-issues") },
    onError: (error: any) => notifyError(error, "Room issue could not be reported"),
  })

  const resolveIssue = useMutation({
    mutationFn: async (id: string) => {
      const notes = (resolutionDrafts[id] || "").trim()
      if (!notes) throw new UserFacingError("Add resolution notes before closing the issue")
      await mustSave((supabase as any).from("nest_room_issues").update({ status: "resolved", resolved_at: new Date().toISOString(), resolution_notes: notes, next_use_blocked: false }).eq("id", id).select("id"))
    },
    onSuccess: (_, id) => { toast.success("Issue resolved and room history updated"); setResolutionDrafts((current) => ({ ...current, [id]: "" })); refresh("nest-rooms", "nest-room-issues", "nest-room-blocking-issues") },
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

  const roomReadiness = visibleRooms.length
    ? Math.round((visibleRooms.filter((room: any) => room.status === "ready" && !blockedRoomIds.has(room.id)).length / visibleRooms.length) * 100)
    : 0

  return (
    <section className="space-y-4" aria-labelledby="room-operations-title">
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="grid gap-5 p-5 lg:grid-cols-[1fr_auto] lg:items-center">
          <div className="max-w-2xl"><div className="flex items-center gap-2"><BedDouble className="h-4 w-4 text-primary" /><p className="text-xs font-semibold tracking-[0.16em] text-primary">ROOM OPERATIONS</p></div><h2 id="room-operations-title" className="mt-2 text-xl font-semibold tracking-tight">Guest readiness and Nest history</h2><p className="mt-1 text-sm leading-relaxed text-muted-foreground">Prepare rooms, assign shared stays, confirm inspections, photograph gifts and close defects before the next guest arrives.</p></div>
          <div className="flex items-center gap-4 rounded-xl bg-primary/5 px-4 py-3"><div><p className="text-3xl font-semibold tabular-nums">{roomsQuery.data === undefined || blockingIssuesQuery.data === undefined ? "—" : `${roomReadiness}%`}</p><p className="text-xs text-muted-foreground">rooms ready</p></div><div className="h-10 w-px bg-border" /><div className="space-y-1 text-xs"><p><strong>{roomsQuery.data === undefined ? "—" : visibleRooms.length}</strong> rooms tracked</p><p className={openIssues.length ? "text-warning" : "text-muted-foreground"}><strong>{blockingIssuesQuery.data === undefined || roomsQuery.data === undefined ? "—" : openIssues.length}</strong> open issues</p></div></div>
        </div>
      </div>

      <Tabs value={tab} onValueChange={selectTab} className="w-full">
        <TabsList className="h-auto w-full justify-start overflow-x-auto p-1">
          <TabsTrigger value="arrivals" className="gap-2"><Plane className="h-3.5 w-3.5" />Arrivals</TabsTrigger>
          <TabsTrigger value="rooms" className="gap-2"><BedDouble className="h-3.5 w-3.5" />Rooms</TabsTrigger>
          <TabsTrigger value="stays" className="gap-2"><UsersRound className="h-3.5 w-3.5" />Stays</TabsTrigger>
          <TabsTrigger value="inspections" className="gap-2"><ClipboardCheck className="h-3.5 w-3.5" />Inspections</TabsTrigger>
          <TabsTrigger value="contents" className="gap-2"><Gift className="h-3.5 w-3.5" />Contents</TabsTrigger>
          <TabsTrigger value="issues" className="gap-2"><Wrench className="h-3.5 w-3.5" />Issues</TabsTrigger>
        </TabsList>

        <TabsContent value="arrivals" className="space-y-3">
          <ListState
            query={papasQuery}
            isEmpty={arrivals.length === 0}
            errorTitle="Papa arrival details could not be loaded"
            skeleton={<div className="space-y-3" aria-hidden="true">{Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-44 rounded-xl" />)}</div>}
            empty={<div className="rounded-xl border border-dashed py-14 text-center"><Plane className="mx-auto h-8 w-8 text-muted-foreground/40" aria-hidden="true" /><p className="mt-3 text-sm font-medium">No Papa arrivals for this programme</p></div>}
          >
            <NestArrivals papas={arrivals} inHouse={inHouse} roomFor={roomFor} />
          </ListState>
          {roomOnly.length > 0 && <p className="rounded-xl border bg-muted/30 p-3 text-sm">Also booked into a room: {roomOnly.join(", ")}. Their arrival details open to the Nest once a Papa stay is recorded for them.</p>}
        </TabsContent>

        <TabsContent value="rooms" className="space-y-4">
          {canManage && <form onSubmit={(event) => { event.preventDefault(); createRoom.mutate() }} className="grid gap-3 rounded-xl border bg-muted/20 p-4 lg:grid-cols-[1.2fr_.65fr_1fr_.7fr_.7fr_auto] lg:items-end"><div className="space-y-2"><Label htmlFor="room-nest">Nest</Label><Select value={roomForm.nest_id || "none"} onValueChange={(value) => setRoomForm((current) => ({ ...current, nest_id: value === "none" ? "" : value }))}><SelectTrigger id="room-nest"><SelectValue placeholder="Choose Nest" /></SelectTrigger><SelectContent><SelectItem value="none">Choose Nest</SelectItem>{visibleNests.map((nest: any) => <SelectItem key={nest.id} value={nest.id}>{nest.name}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="room-number">Room</Label><Input id="room-number" required value={roomForm.room_number} onChange={(event) => setRoomForm((current) => ({ ...current, room_number: event.target.value }))} placeholder="1204" /></div><div className="space-y-2"><Label htmlFor="room-name">Name</Label><Input id="room-name" value={roomForm.name} onChange={(event) => setRoomForm((current) => ({ ...current, name: event.target.value }))} placeholder="Executive suite" /></div><div className="space-y-2"><Label htmlFor="room-type">Type</Label><Select value={roomForm.room_type} onValueChange={(value) => setRoomForm((current) => ({ ...current, room_type: value }))}><SelectTrigger id="room-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="suite">Suite</SelectItem><SelectItem value="standard">Standard</SelectItem><SelectItem value="apartment">Apartment</SelectItem></SelectContent></Select></div><div className="space-y-2"><Label htmlFor="room-floor">Floor</Label><Input id="room-floor" value={roomForm.floor} onChange={(event) => setRoomForm((current) => ({ ...current, floor: event.target.value }))} /></div><Button type="submit" disabled={createRoom.isPending} className="gap-2"><Plus className="h-4 w-4" />Add room</Button></form>}
          {blockingIssuesQuery.isError && <QueryNotice title="Open room issues could not be checked, so a blocked room may not be marked" onRetry={() => void blockingIssuesQuery.refetch()} />}
          <ListState
            query={roomsQuery}
            isEmpty={visibleRooms.length === 0}
            errorTitle="Could not load rooms"
            skeleton={<div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-hidden="true">{Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-44 rounded-xl" />)}</div>}
            empty={<div className="rounded-xl border border-dashed py-14 text-center"><BedDouble className="mx-auto h-8 w-8 text-muted-foreground/40" aria-hidden="true" /><p className="mt-3 text-sm font-medium">No rooms tracked for this view</p></div>}
          >
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{visibleRooms.map((room: any) => { const roomIssues = openIssues.filter((issue: any) => issue.room_id === room.id); const latestInspection = visibleInspections.filter((inspection: any) => inspection.room_id === room.id).sort((a: any, b: any) => new Date(b.inspected_at || b.due_at || 0).getTime() - new Date(a.inspected_at || a.due_at || 0).getTime())[0]; return <article key={room.id} className={`rounded-xl border p-4 ${blockedRoomIds.has(room.id) ? "border-destructive/35 bg-destructive/5" : "bg-card"}`}><div className="flex items-start justify-between gap-3"><div><p className="text-xs text-muted-foreground">{nestById.get(room.nest_id)?.name || "Nest"}</p><h3 className="mt-0.5 text-lg font-semibold">{room.name || `Room ${room.room_number}`}</h3><p className="text-xs text-muted-foreground">{room.room_type || "Room"}{room.floor ? ` · Floor ${room.floor}` : ""}</p></div><Badge variant={badgeForStatus(blockedRoomIds.has(room.id) ? "out_of_service" : room.status)}>{blockedRoomIds.has(room.id) ? "Blocked" : statusLabel(room.status || "preparing")}</Badge></div><div className="mt-4 grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg bg-muted/40 p-2"><p className="text-muted-foreground">Last inspection</p><p className="mt-1 font-medium">{inspectionsQuery.data === undefined ? (inspectionsQuery.isError ? "Could not check" : "Checking") : latestInspection ? statusLabel(latestInspection.status) : "Not inspected"}</p></div><div className="rounded-lg bg-muted/40 p-2"><p className="text-muted-foreground">Open issues</p><p className="mt-1 font-medium tabular-nums">{blockingIssuesQuery.data === undefined ? "—" : roomIssues.length}</p></div></div>{canManage && <div className="mt-3 space-y-1.5"><Select value={room.status || "preparing"} onValueChange={(status) => updateRoomStatus.mutate({ roomId: room.id, status })}><SelectTrigger className="min-h-11 sm:min-h-9" aria-label={`Status of ${roomTitle(room)}`}><SelectValue /></SelectTrigger><SelectContent>{ROOM_STATUSES.map((status) => <SelectItem key={status} value={status}>{statusLabel(status)}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">Set automatically by check-ins, inspections and issues. A status picked here lasts until the next one.</p></div>}</article> })}</div>
          </ListState>
        </TabsContent>

        <TabsContent value="stays" className="space-y-4">
          {canManage && blockingIssuesQuery.isError && <QueryNotice title="Open room issues could not be checked, so no stay can be assigned yet" onRetry={() => void blockingIssuesQuery.refetch()} />}
          {canManage && namesQuery.isError && <QueryNotice title="The Papas could not be loaded" onRetry={() => void namesQuery.refetch()} />}
          {canManage && <form onSubmit={(event) => { event.preventDefault(); createStay.mutate() }} className="space-y-4 rounded-xl border bg-muted/20 p-4"><div><h3 className="font-semibold">Assign a room stay</h3><p className="mt-1 text-xs text-muted-foreground">The Papa is the primary occupant. Add every guest sharing the room on a separate line.</p></div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><div className="space-y-2"><Label htmlFor="stay-room">Room</Label><Select value={stayForm.room_id || "none"} onValueChange={(value) => setStayForm((current) => ({ ...current, room_id: value === "none" ? "" : value }))}><SelectTrigger id="stay-room"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Choose room</SelectItem>{visibleRooms.filter((room: any) => !blockedRoomIds.has(room.id)).map((room: any) => <SelectItem key={room.id} value={room.id}>{nestById.get(room.nest_id)?.name} · {room.room_number}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="stay-papa">Papa</Label><Select value={stayForm.papa_id || "none"} onValueChange={(value) => setStayForm((current) => ({ ...current, papa_id: value === "none" ? "" : value }))}><SelectTrigger id="stay-papa"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Choose Papa</SelectItem>{stayPapas.map((papa) => <SelectItem key={papa.id} value={papa.id}>{papa.label}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="planned-check-in">Planned check-in</Label><Input id="planned-check-in" type="datetime-local" required value={stayForm.planned_check_in} onChange={(event) => setStayForm((current) => ({ ...current, planned_check_in: event.target.value }))} /></div><div className="space-y-2"><Label htmlFor="planned-check-out">Planned check-out</Label><Input id="planned-check-out" type="datetime-local" required value={stayForm.planned_check_out} onChange={(event) => setStayForm((current) => ({ ...current, planned_check_out: event.target.value }))} /></div></div><div className="grid gap-3 md:grid-cols-2"><div className="space-y-2"><Label htmlFor="shared-guests">Other guests sharing this room</Label><Textarea id="shared-guests" value={stayForm.guest_names} onChange={(event) => setStayForm((current) => ({ ...current, guest_names: event.target.value }))} placeholder="One full name per line" /></div><div className="space-y-2"><Label htmlFor="stay-requests">Special requests</Label><Textarea id="stay-requests" value={stayForm.special_requests} onChange={(event) => setStayForm((current) => ({ ...current, special_requests: event.target.value }))} /></div></div><div className="flex justify-end"><Button type="submit" disabled={createStay.isPending}>{createStay.isPending ? "Assigning…" : "Assign stay"}</Button></div></form>}
          <ListState query={staysQuery} isEmpty={visibleStays.length === 0} errorTitle="Guest stays could not be loaded" empty={nothing("No room stays assigned.")}><div className="space-y-3">{visibleStays.map((stay: any) => { const room = roomById.get(stay.room_id); const papa = papaById.get(stay.papa_id); const stayGuests = guests.filter((guest: any) => guest.stay_id === stay.id).sort((a: any, b: any) => Number(b.is_primary) - Number(a.is_primary)); return <article key={stay.id} className="rounded-xl border p-4"><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{nestPapaName(papa) || "Guest stay"}</h3><Badge variant={badgeForStatus(stay.status)}>{statusLabel(stay.status, "Planned")}</Badge></div><p className="mt-1 text-xs text-muted-foreground">{nestById.get(room?.nest_id)?.name} · Room {room?.room_number}</p></div>{canManage && <div className="flex gap-2">{["planned", "reserved", "preparing", "ready"].includes(stay.status || "planned") && <Button size="sm" variant="outline" className="min-h-11 gap-2 sm:min-h-9" disabled={updateStayStatus.isPending} onClick={() => updateStayStatus.mutate({ stayId: stay.id, status: "checked_in" })}><LogIn className="h-3.5 w-3.5" />Check in</Button>}{stay.status === "checked_in" && <Button size="sm" variant="outline" className="min-h-11 gap-2 sm:min-h-9" disabled={updateStayStatus.isPending} onClick={() => updateStayStatus.mutate({ stayId: stay.id, status: "checked_out" })}><LogOut className="h-3.5 w-3.5" />Check out</Button>}</div>}</div><div className="mt-4 grid gap-3 text-xs sm:grid-cols-3"><div><p className="text-muted-foreground">Planned</p><p className="mt-1 font-medium">{fmtDate(stay.planned_check_in)} — {fmtDate(stay.planned_check_out)}</p></div><div><p className="text-muted-foreground">Actual</p><p className="mt-1 font-medium">{stay.actual_check_in ? fmtDate(stay.actual_check_in) : "Not checked in"}{stay.actual_check_out ? ` — ${fmtDate(stay.actual_check_out)}` : ""}</p></div><div><p className="text-muted-foreground">Occupants</p><p className="mt-1 font-medium">{stayGuests.map((guest: any) => guest.full_name).join(", ") || (guestsQuery.data !== undefined ? "Guest names pending" : guestsQuery.isError ? "Guest names could not be loaded" : "Loading guest names")}</p></div></div></article> })}</div></ListState>
        </TabsContent>

        <TabsContent value="inspections" className="space-y-4">
          {canManage && peopleQuery.isError && <QueryNotice title="The officers could not be loaded" onRetry={() => void peopleQuery.refetch()} />}
          {canManage && <form onSubmit={(event) => { event.preventDefault(); createInspection.mutate() }} className="grid gap-3 rounded-xl border bg-muted/20 p-4 lg:grid-cols-[1fr_1fr_1fr_1fr_auto] lg:items-end"><div className="space-y-2"><Label htmlFor="inspection-room">Room</Label><Select value={inspectionForm.room_id || "none"} onValueChange={(value) => setInspectionForm((current) => ({ ...current, room_id: value === "none" ? "" : value, stay_id: "" }))}><SelectTrigger id="inspection-room"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Choose room</SelectItem>{visibleRooms.map((room: any) => <SelectItem key={room.id} value={room.id}>{nestById.get(room.nest_id)?.name} · {room.room_number}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="inspection-stay">Stay</Label><Select value={inspectionForm.stay_id || "none"} onValueChange={(value) => setInspectionForm((current) => ({ ...current, stay_id: value === "none" ? "" : value }))}><SelectTrigger id="inspection-stay"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">General room inspection</SelectItem>{visibleStays.filter((stay: any) => !inspectionForm.room_id || stay.room_id === inspectionForm.room_id).map((stay: any) => <SelectItem key={stay.id} value={stay.id}>{nestPapaName(papaById.get(stay.papa_id)) || "Guest stay"}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="inspection-officer">Inspector</Label><Select value={inspectionForm.assigned_to || "none"} onValueChange={(value) => setInspectionForm((current) => ({ ...current, assigned_to: value === "none" ? "" : value }))}><SelectTrigger id="inspection-officer"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Choose inspector</SelectItem>{people.map((person: any) => <SelectItem key={person.id} value={person.id}>{person.full_name || "Officer"}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="inspection-due">Due</Label><Input id="inspection-due" type="datetime-local" required value={inspectionForm.due_at} onChange={(event) => setInspectionForm((current) => ({ ...current, due_at: event.target.value }))} /></div><Button type="submit" disabled={createInspection.isPending}>Assign</Button></form>}
          <ListState query={inspectionsQuery} isEmpty={visibleInspections.length === 0} errorTitle="Room inspections could not be loaded" empty={nothing("No room inspections assigned.")}><div className="grid gap-3 lg:grid-cols-2">{visibleInspections.map((inspection: any) => { const room = roomById.get(inspection.room_id); const inspector = personById.get(inspection.assigned_to); const completedBy = personById.get(inspection.inspected_by); const canConfirm = canManage || inspection.assigned_to === userId; const done = !isOpenInspection(inspection); const failed = done && inspection.checklist ? INSPECTION_CHECKS.filter((check) => inspection.checklist[check.key] === false).map((check) => statusLabel(check.key)) : []; return <article key={inspection.id} className="rounded-xl border p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{nestById.get(room?.nest_id)?.name} · Room {room?.room_number}</p><p className="mt-1 text-xs text-muted-foreground">Assigned to {inspector?.full_name || "Nest officer"} · Due {fmtDate(inspection.due_at)}</p></div><Badge variant={badgeForStatus(inspection.status)}>{statusLabel(inspection.status, "Assigned")}</Badge></div>{inspection.inspected_at && <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><UserRoundCheck className="h-3.5 w-3.5" />Confirmed by {completedBy?.full_name || "Nest officer"} at {fmtDate(inspection.inspected_at)}</p>}{/* Older results marked all six without looking and gave no reason, so they name no problem. */}{failed.length > 0 && (inspection.notes || failed.length < INSPECTION_CHECKS.length) && <p className="mt-2 text-sm text-destructive">Problems: {failed.join(", ")}</p>}{inspection.notes && <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{inspection.notes}</p>}{canConfirm && !done && <div className="mt-4 border-t pt-3"><Button type="button" size="sm" className="min-h-11 gap-2 sm:min-h-9" onClick={() => setInspecting(inspection.id)}><ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />Do the inspection</Button></div>}</article> })}</div></ListState>
        </TabsContent>

        <TabsContent value="contents" className="space-y-4">
          {canContribute && <form onSubmit={(event) => { event.preventDefault(); createItem.mutate() }} className="space-y-4 rounded-xl border bg-muted/20 p-4"><div><h3 className="font-semibold">Record room contents or gifts</h3><p className="mt-1 text-xs text-muted-foreground">Photos are stored privately and displayed with time-limited links.</p></div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5"><div className="space-y-2"><Label htmlFor="item-room">Room</Label><Select value={itemForm.room_id || "none"} onValueChange={(value) => setItemForm((current) => ({ ...current, room_id: value === "none" ? "" : value, stay_id: "" }))}><SelectTrigger id="item-room"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Choose room</SelectItem>{visibleRooms.map((room: any) => <SelectItem key={room.id} value={room.id}>{nestById.get(room.nest_id)?.name} · {room.room_number}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="item-name">Item</Label><Input id="item-name" required value={itemForm.item_name} onChange={(event) => setItemForm((current) => ({ ...current, item_name: event.target.value }))} placeholder="Welcome hamper" /></div><div className="space-y-2"><Label htmlFor="item-category">Category</Label><Select value={itemForm.category} onValueChange={(value) => setItemForm((current) => ({ ...current, category: value }))}><SelectTrigger id="item-category"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="gift">Gift</SelectItem><SelectItem value="amenity">Amenity</SelectItem><SelectItem value="food">Food</SelectItem><SelectItem value="welcome_note">Welcome note</SelectItem><SelectItem value="equipment">Equipment</SelectItem></SelectContent></Select></div><div className="space-y-2"><Label htmlFor="item-quantity">Quantity</Label><Input id="item-quantity" type="number" min={1} value={itemForm.quantity} onChange={(event) => setItemForm((current) => ({ ...current, quantity: Math.max(1, Number(event.target.value)) }))} /></div><div className="space-y-2"><Label htmlFor="item-photo">Photo</Label><Input key={photoInputKey} id="item-photo" type="file" accept={PHOTO_INPUT_ACCEPT} onChange={(event) => setItemPhoto(event.target.files?.[0] || null)} /></div></div><div className="flex justify-end"><Button type="submit" disabled={createItem.isPending} className="gap-2"><PackageCheck className="h-4 w-4" />{createItem.isPending ? "Saving…" : "Save contents"}</Button></div></form>}
          <ListState query={itemsQuery} isEmpty={visibleItems.length === 0} errorTitle="Room contents could not be loaded" empty={nothing("No room contents recorded.")}><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{visibleItems.map((item: any) => { const room = roomById.get(item.room_id); return <article key={item.id} className="overflow-hidden rounded-xl border bg-card">{item.photo_url ? <img src={item.photo_url} alt={`${item.item_name} in room ${room?.room_number || ""}`} className="aspect-[16/9] w-full object-cover" /> : <div className="flex aspect-[16/9] items-center justify-center bg-muted/40"><ImageIcon className="h-8 w-8 text-muted-foreground/30" aria-hidden="true" />{item.photo_path && <span className="ml-2 text-xs text-muted-foreground">Photo could not be loaded</span>}</div>}<div className="p-4"><div className="flex items-start justify-between gap-2"><div><h3 className="font-medium">{item.item_name}</h3><p className="mt-1 text-xs text-muted-foreground">Room {room?.room_number} · Qty {item.quantity}</p></div><Badge variant="outline">{statusLabel(item.category)}</Badge></div>{item.notes && <p className="mt-3 text-xs text-muted-foreground">{item.notes}</p>}</div></article> })}</div></ListState>
        </TabsContent>

        <TabsContent value="issues" className="space-y-4">
          {canContribute && peopleQuery.isError && <QueryNotice title="The officers could not be loaded" onRetry={() => void peopleQuery.refetch()} />}
          {canContribute && <form onSubmit={(event) => { event.preventDefault(); createIssue.mutate() }} className="space-y-4 rounded-xl border bg-muted/20 p-4"><div><h3 className="font-semibold">Report a room defect</h3><p className="mt-1 text-xs text-muted-foreground">Block future use when a defect could affect the next guest.</p></div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><div className="space-y-2"><Label htmlFor="issue-room">Room</Label><Select value={issueForm.room_id || "none"} onValueChange={(value) => setIssueForm((current) => ({ ...current, room_id: value === "none" ? "" : value, stay_id: "" }))}><SelectTrigger id="issue-room"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Choose room</SelectItem>{visibleRooms.map((room: any) => <SelectItem key={room.id} value={room.id}>{nestById.get(room.nest_id)?.name} · {room.room_number}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="issue-title">Issue</Label><Input id="issue-title" required value={issueForm.title} onChange={(event) => setIssueForm((current) => ({ ...current, title: event.target.value }))} placeholder="Air conditioning fault" /></div><div className="space-y-2"><Label htmlFor="issue-severity">Severity</Label><Select value={issueForm.severity} onValueChange={(value) => setIssueForm((current) => ({ ...current, severity: value }))}><SelectTrigger id="issue-severity"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="low">Low</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="high">High</SelectItem><SelectItem value="critical">Critical</SelectItem></SelectContent></Select></div><div className="space-y-2"><Label htmlFor="issue-officer">Assign to</Label><Select value={issueForm.assigned_to || "none"} onValueChange={(value) => setIssueForm((current) => ({ ...current, assigned_to: value === "none" ? "" : value }))}><SelectTrigger id="issue-officer"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Unassigned</SelectItem>{people.map((person: any) => <SelectItem key={person.id} value={person.id}>{person.full_name || "Officer"}</SelectItem>)}</SelectContent></Select></div></div><div className="space-y-2"><Label htmlFor="issue-description">Description</Label><Textarea id="issue-description" required value={issueForm.description} onChange={(event) => setIssueForm((current) => ({ ...current, description: event.target.value }))} /></div><label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border bg-background p-3"><div><p className="text-sm font-medium">Block this room from future use</p><p className="text-xs text-muted-foreground">Use for safety, hygiene or comfort defects that must be resolved first.</p></div><Switch checked={issueForm.next_use_blocked} onCheckedChange={(checked) => setIssueForm((current) => ({ ...current, next_use_blocked: checked }))} /></label><div className="flex justify-end"><Button type="submit" disabled={createIssue.isPending} className="gap-2"><ShieldAlert className="h-4 w-4" />Report issue</Button></div></form>}
          <ListState query={issuesQuery} isEmpty={visibleIssues.length === 0} errorTitle="Room issues could not be loaded" empty={nothing("No room issues recorded.")}><div className="space-y-3">{visibleIssues.map((issue: any) => { const room = roomById.get(issue.room_id); const assignee = personById.get(issue.assigned_to); const canResolve = canManage || issue.assigned_to === userId; const open = isOpenIssue(issue); return <article key={issue.id} className={`rounded-xl border p-4 ${issue.next_use_blocked && open ? "border-destructive/35 bg-destructive/5" : ""}`}><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{issue.title}</h3><Badge variant={issue.severity === "critical" ? "destructive" : issue.severity === "high" ? "warning" : "outline"}>{statusLabel(issue.severity)}</Badge>{issue.next_use_blocked && open && <Badge variant="destructive">Next use blocked</Badge>}</div><p className="mt-1 text-xs text-muted-foreground">{nestById.get(room?.nest_id)?.name} · Room {room?.room_number}{assignee?.full_name ? ` · Assigned to ${assignee.full_name}` : ""}</p></div><Badge variant={badgeForStatus(issue.status)}>{statusLabel(issue.status, "Open")}</Badge></div><p className="mt-3 text-sm leading-relaxed">{issue.description}</p>{!open ? <div className="mt-3 rounded-lg bg-success/10 p-3 text-xs"><p className="font-medium text-success">{statusLabel(issue.status)} {fmtDate(issue.resolved_at, "")}</p><p className="mt-1 text-muted-foreground">{issue.resolution_notes}</p></div> : canResolve && <div className="mt-4 flex flex-col gap-2 border-t pt-3 sm:flex-row"><Input value={resolutionDrafts[issue.id] || ""} onChange={(event) => setResolutionDrafts((current) => ({ ...current, [issue.id]: event.target.value }))} placeholder="Describe the repair or resolution" aria-label={`How ${issue.title} was put right`} /><Button type="button" className="shrink-0" disabled={resolveIssue.isPending} onClick={() => resolveIssue.mutate(issue.id)}>Resolve issue</Button></div>}</article> })}</div></ListState>
        </TabsContent>
      </Tabs>

      <InspectionDialog
        inspectionId={inspectionOpen?.id ?? null}
        roomName={roomTitle(roomById.get(inspectionOpen?.room_id))}
        canReportIssue={canContribute}
        saving={completeInspection.isPending}
        onClose={() => setInspecting(null)}
        onSave={(outcome) => completeInspection.mutate({ inspection: inspectionOpen, outcome })}
      />
    </section>
  )
}
