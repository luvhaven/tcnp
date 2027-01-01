"use client"

import { memo, useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'
import { Search } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useCurrentUser } from "@/hooks/useCurrentUser"
import { useUnitAccess } from "@/hooks/useUnitAccess"
import { canManageWelfareOperations } from "@/lib/site-unit-permissions"
import { cn } from "@/lib/utils"
import { formatLagosDate } from "@/lib/lagos-date"
import { mustSave } from "@/lib/save-check"
import { useProgrammes } from "@/lib/use-programmes"
import { useConfirm } from "@/components/providers/ConfirmProvider"
import { together } from "@/components/training/combined-query"
import { defaultCampaign, overlapSentence, upcomingWatches } from "@/components/welfare/welfare-logic"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ListState } from "@/components/ui/list-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TabsContent } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Row, Rows, Section, Segmented } from "@/components/route/PageParts"
import { PanelNotice, PanelRow, TickBox, WarningText } from "@/components/units/panel-parts"

const supabase = createClient()

type Officer = { id: string; full_name: string | null; email: string | null; oscar: string | null }
type Schedule = { id: string; topic: string; session_date: string }
type PrayerCampaign = {
  id: string
  title: string
  kind: string
  program_id: string | null
  training_schedule_id: string | null
  starts_at: string
  ends_at: string
  timezone: string
  status: string
  description: string | null
  created_by: string | null
}
type PrayerSlot = {
  id: string
  campaign_id: string
  label: string
  start_at: string
  end_at: string
  subject_user_id: string | null
  team_name: string | null
  notes: string | null
  status: string
}
type PrayerSlotMember = { slot_id: string; user_id: string; assigned_by: string | null }
type MyWatch = PrayerSlot & { prayer_campaigns: { title: string; timezone: string; status: string } | null }
type WelfareCase = {
  id: string
  case_type: "visit" | "charity" | "member_support" | "emergency"
  title: string
  description: string | null
  target_user_id: string | null
  beneficiary_name: string | null
  event_at: string | null
  status: string
  privacy: string
  assigned_to: string | null
  created_by: string | null
}
type WelfareCelebration = {
  id: string
  celebration_type: "birthday" | "wedding"
  target_user_id: string | null
  celebrant_name: string | null
  event_date: string
  title: string
  message: string | null
  status: string
  published_at: string | null
  created_by: string | null
}

const CASE_TYPES: Record<WelfareCase["case_type"], string> = {
  visit: "Visit",
  charity: "Charity",
  member_support: "Member support",
  emergency: "Emergency",
}

/** The tabs of the Welfare page this file fills. */
export const WELFARE_OPERATION_TABS = ["prayer", "care", "celebrations"] as const

/** "in_progress" as an officer reads it. */
const words = (value: string) => {
  const text = value.replaceAll("_", " ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}
/** Finished work gets the tick; everything else is a plain word. */
function StatusWord({ status }: { status: string }) {
  if (["completed", "resolved", "confirmed", "published"].includes(status)) return <Badge variant="success">{words(status)}</Badge>
  return <Badge variant={["cancelled", "closed"].includes(status) ? "secondary" : "outline"}>{words(status)}</Badge>
}
const WHO_SEES: Record<string, string> = { welfare_only: "Welfare team only", assigned: "Assigned officers only" }

const EMPTY_CAMPAIGN = { title: "", kind: "prayer_chain", program_id: "", training_schedule_id: "", starts_at: "", ends_at: "", description: "" }
const EMPTY_CASE = { case_type: "visit" as WelfareCase["case_type"], title: "", description: "", target_user_id: "", beneficiary_name: "", event_at: "", privacy: "welfare_only", assigned_to: "" }
const EMPTY_CELEBRATION = { celebration_type: "birthday" as WelfareCelebration["celebration_type"], target_user_id: "", celebrant_name: "", event_date: "", title: "", message: "", status: "draft" }
const EMPTY_SLOT = { label: "", team_name: "", subject_user_id: "", notes: "", status: "scheduled" }
const differs = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b)

function formatDateTime(value: string | null, timeZone = "Africa/Lagos") {
  if (!value) return "Not scheduled"
  return new Intl.DateTimeFormat("en-NG", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))
}

function formatWatch(value: string, timeZone = "Africa/Lagos") {
  return new Intl.DateTimeFormat("en-NG", { timeZone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value))
}

function lagosDateTime(value: string) {
  return new Date(`${value.length === 16 ? `${value}:00` : value}+01:00`)
}

const nameOf = (officer: Officer | undefined) => officer?.full_name || officer?.email || "Officer"

/** One care item. There can be 120, each with its own status list, so a row is drawn again only when it changes, not at each letter typed in a form. */
const CareRow = memo(function CareRow({ item, forName, ownerName, canUpdate, saving, onStatus }: {
  item: WelfareCase
  forName: string
  ownerName?: string
  canUpdate: boolean
  saving: boolean
  onStatus: (id: string, status: string) => void
}) {
  return (
    <PanelRow className="flex flex-wrap items-start gap-x-4 gap-y-2.5 py-3">
      <div className="min-w-0 flex-[1_1_15rem]">
        <p className="break-words text-row">{item.title}</p>
        <p className="mt-0.5 break-words text-caption text-muted-foreground">
          {CASE_TYPES[item.case_type] ?? words(item.case_type)} for {forName}{item.event_at && `, ${formatDateTime(item.event_at)}`}
        </p>
        {item.description && <p className="mt-1.5 line-clamp-3 max-w-prose break-words text-body">{item.description}</p>}
        {(ownerName || WHO_SEES[item.privacy]) && <p className="mt-1.5 break-words text-caption text-muted-foreground">{[ownerName && `Coordinated by ${ownerName}`, WHO_SEES[item.privacy] && `Seen by: ${WHO_SEES[item.privacy].toLowerCase()}`].filter(Boolean).join(". ")}</p>}
      </div>
      {canUpdate ? (
        <Select value={item.status} disabled={saving} onValueChange={(status) => onStatus(item.id, status)}>
          <SelectTrigger className="h-11 w-full sm:w-44" aria-label={`Status of ${item.title}`}><SelectValue /></SelectTrigger>
          <SelectContent>{["open", "planned", "in_progress", "resolved", "closed", "cancelled"].map((status) => <SelectItem key={status} value={status}>{words(status)}</SelectItem>)}</SelectContent>
        </Select>
      ) : <StatusWord status={item.status} />}
    </PanelRow>
  )
})

/**
 * Prayer, Care and Celebrations: three tabs of the Welfare page, and above
 * them (and above the menus) the officer's own next prayer watch.
 */
export default function WelfareOperations({ tab, onTabChange }: { tab: string; onTabChange: (tab: string) => void }) {
  const { data: currentUser } = useCurrentUser()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null)
  const [campaignDialogOpen, setCampaignDialogOpen] = useState(false)
  const [slotDialogOpen, setSlotDialogOpen] = useState(false)
  const [caseDialogOpen, setCaseDialogOpen] = useState(false)
  const [celebrationDialogOpen, setCelebrationDialogOpen] = useState(false)
  const [editingSlot, setEditingSlot] = useState<PrayerSlot | null>(null)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [watchSearch, setWatchSearch] = useState("")
  const [caseFilter, setCaseFilter] = useState("all")
  const [celebrationFilter, setCelebrationFilter] = useState("all")
  const [campaignForm, setCampaignForm] = useState(EMPTY_CAMPAIGN)
  const [slotForm, setSlotForm] = useState(EMPTY_SLOT)
  const [openedSlotForm, setOpenedSlotForm] = useState(EMPTY_SLOT)
  const [openedMemberIds, setOpenedMemberIds] = useState<string[]>([])
  const [caseForm, setCaseForm] = useState(EMPTY_CASE)
  const [celebrationForm, setCelebrationForm] = useState(EMPTY_CELEBRATION)

  useEffect(() => {
    const openCelebrations = () => onTabChange("celebrations")
    window.addEventListener("welfare-open-celebrations", openCelebrations)
    return () => window.removeEventListener("welfare-open-celebrations", openCelebrations)
  }, [onTabChange])

  // Prayer campaigns, care items and celebrations are written by
  // can_manage_unit('welfare'): the Welfare head and platform admins.
  const canManage = canManageWelfareOperations(useUnitAccess("welfare"))

  const campaignsQuery = useQuery({
    queryKey: ["welfare-prayer-campaigns"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("prayer_campaigns").select("*").order("starts_at", { ascending: false }).limit(80)
      if (error) throw error
      return (data ?? []) as PrayerCampaign[]
    },
  })
  const campaigns = useMemo(() => campaignsQuery.data ?? [], [campaignsQuery.data])
  const selectedCampaign = campaigns.find((campaign) => campaign.id === selectedCampaignId) ?? defaultCampaign(campaigns, new Date())
  const campaignId = selectedCampaign?.id

  // Watches and prayer teams of the open chain only. Every chain's were read at
  // once, with every watch id in the address: that stops working as chains add up.
  const slotsQuery = useQuery({
    queryKey: ["welfare-prayer-slots", campaignId],
    enabled: Boolean(campaignId),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("prayer_slots").select("*").eq("campaign_id", campaignId).order("start_at", { ascending: true })
      if (error) throw error
      return (data ?? []) as PrayerSlot[]
    },
  })

  const slotMembersQuery = useQuery({
    queryKey: ["welfare-prayer-slot-members", campaignId],
    enabled: Boolean(campaignId),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("prayer_slot_members")
        .select("slot_id, user_id, assigned_by, prayer_slots!inner(campaign_id)")
        .eq("prayer_slots.campaign_id", campaignId)
      if (error) throw error
      return (data ?? []) as PrayerSlotMember[]
    },
  })

  // This officer's own watches still to come, in any chain.
  const myWatchesQuery = useQuery({
    queryKey: ["welfare-prayer-slot-members", "mine", currentUser?.id],
    enabled: Boolean(currentUser?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("prayer_slot_members")
        .select("slot_id, prayer_slots!inner(*, prayer_campaigns(title, timezone, status))")
        .eq("user_id", currentUser!.id)
        .gte("prayer_slots.end_at", new Date().toISOString())
      if (error) throw error
      return ((data ?? []) as { prayer_slots: MyWatch | null }[]).map((row) => row.prayer_slots).filter((slot): slot is MyWatch => Boolean(slot))
    },
  })

  const casesQuery = useQuery({
    queryKey: ["welfare-care-cases", currentUser?.id, canManage],
    enabled: Boolean(currentUser?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("welfare_cases").select("*").order("event_at", { ascending: false, nullsFirst: false }).limit(120)
      if (error) throw error
      return (data ?? []) as WelfareCase[]
    },
  })

  const celebrationsQuery = useQuery({
    queryKey: ["welfare-celebrations", canManage],
    queryFn: async () => {
      let query = (supabase as any).from("welfare_celebrations").select("*").order("event_date", { ascending: false }).limit(120)
      if (!canManage) query = query.eq("status", "published")
      const { data, error } = await query
      if (error) throw error
      return (data ?? []) as WelfareCelebration[]
    },
  })

  const officersQuery = useQuery({
    queryKey: ["active-officers-lite", "welfare-operations"],
    queryFn: async () => {
      const { data, error } = await supabase.from("users").select("id, full_name, email, oscar").eq("is_active", true).order("full_name", { ascending: true })
      if (error) throw error
      return (data ?? []) as Officer[]
    },
  })

  const { programmes } = useProgrammes()

  const schedulesQuery = useQuery({
    queryKey: ["training-schedules-lite", "welfare-operations"],
    enabled: canManage,
    queryFn: async () => {
      const { data, error } = await supabase.from("training_schedules").select("id, topic, session_date").order("session_date", { ascending: false }).limit(80)
      if (error) throw error
      return (data ?? []) as Schedule[]
    },
  })

  const slots = slotsQuery.data ?? []
  const slotMembers = slotMembersQuery.data ?? []
  const cases = casesQuery.data ?? []
  const celebrations = celebrationsQuery.data ?? []
  const officers = useMemo(() => officersQuery.data ?? [], [officersQuery.data])
  const officerById = useMemo(() => new Map(officers.map((officer) => [officer.id, officer])), [officers])
  const myWatches = upcomingWatches((myWatchesQuery.data ?? []).filter((watch) => watch.prayer_campaigns?.status !== "cancelled"), new Date())
  const nextWatch = myWatches[0] ?? null
  const openCases = cases.filter((item) => !["resolved", "closed", "cancelled"].includes(item.status)).length
  const filteredCases = caseFilter === "all" ? cases : cases.filter((item) => item.case_type === caseFilter)
  const filteredCelebrations = celebrationFilter === "all" ? celebrations : celebrations.filter((item) => item.celebration_type === celebrationFilter)

  const invalidatePrayer = () => {
    queryClient.invalidateQueries({ queryKey: ["welfare-prayer-campaigns"] })
    queryClient.invalidateQueries({ queryKey: ["welfare-prayer-slots"] })
    queryClient.invalidateQueries({ queryKey: ["welfare-prayer-slot-members"] })
  }

  const createCampaignMutation = useMutation({
    mutationFn: async () => {
      if (!currentUser?.id) throw new UserFacingError("Your profile is still loading")
      const startsAt = lagosDateTime(campaignForm.starts_at)
      const endsAt = lagosDateTime(campaignForm.ends_at)
      const durationHours = (endsAt.getTime() - startsAt.getTime()) / 3_600_000
      if (durationHours <= 0) throw new UserFacingError("End time must be after start time")
      if (durationHours > 72) throw new UserFacingError("Prayer chains can span up to 72 hours at a time")
      const { data, error } = await (supabase as any).from("prayer_campaigns").insert({
        title: campaignForm.title.trim(),
        kind: campaignForm.kind,
        program_id: campaignForm.program_id || null,
        training_schedule_id: campaignForm.training_schedule_id || null,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        timezone: "Africa/Lagos",
        status: "published",
        description: campaignForm.description.trim() || null,
        created_by: currentUser.id,
      }).select("id").single()
      if (error) throw error

      const watches: Array<Record<string, unknown>> = []
      let cursor = startsAt.getTime()
      let watchNumber = 1
      while (cursor < endsAt.getTime()) {
        const next = Math.min(cursor + 3_600_000, endsAt.getTime())
        watches.push({ campaign_id: data.id, label: `Prayer watch ${watchNumber}`, start_at: new Date(cursor).toISOString(), end_at: new Date(next).toISOString(), status: "scheduled" })
        cursor = next
        watchNumber += 1
      }
      if (watches.length) {
        const { error: slotsError } = await (supabase as any).from("prayer_slots").insert(watches)
        if (slotsError) {
          await (supabase as any).from("prayer_campaigns").delete().eq("id", data.id)
          throw slotsError
        }
      }
      return data.id as string
    },
    onSuccess: (campaignId) => {
      toast.success("Prayer chain created with hourly watches")
      setSelectedCampaignId(campaignId)
      setCampaignDialogOpen(false)
      setCampaignForm(EMPTY_CAMPAIGN)
      invalidatePrayer()
    },
    onError: (error: Error) => notifyError(error, "Could not create prayer chain"),
  })

  /** Which of these officers are already on another watch at the same time. */
  const busyOfficers = async (userIds: string[], slot: PrayerSlot): Promise<string[]> => {
    const { data } = await (supabase as any)
      .from("prayer_slot_members")
      .select("user_id, prayer_slots!inner(start_at, end_at)")
      .in("user_id", userIds)
      .neq("slot_id", slot.id)
      .lt("prayer_slots.start_at", slot.end_at)
      .gt("prayer_slots.end_at", slot.start_at)
    const busy = new Set(((data ?? []) as { user_id: string }[]).map((row) => row.user_id))
    return officers.filter((officer) => busy.has(officer.id)).map((officer) => officer.full_name || officer.email || "An officer")
  }

  const saveSlotMutation = useMutation({
    mutationFn: async () => {
      if (!editingSlot || !currentUser?.id) throw new UserFacingError("Prayer watch is unavailable")
      const existingIds = slotMembers.filter((member) => member.slot_id === editingSlot.id).map((member) => member.user_id)
      const removeIds = existingIds.filter((id) => !selectedMemberIds.includes(id))
      const addIds = selectedMemberIds.filter((id) => !existingIds.includes(id))
      // The step that can be refused goes first, so a refusal leaves the watch as
      // it was. It used to come last, after the details and the removals were saved.
      if (addIds.length) {
        const { error: addError } = await (supabase as any).from("prayer_slot_members").upsert(
          addIds.map((userId) => ({ slot_id: editingSlot.id, user_id: userId, assigned_by: currentUser.id })),
          { onConflict: "slot_id,user_id", ignoreDuplicates: true },
        )
        if (addError) {
          if (/overlapping prayer watch/i.test(addError.message ?? "")) throw new UserFacingError(overlapSentence(await busyOfficers(addIds, editingSlot)))
          throw addError
        }
      }
      await mustSave((supabase as any).from("prayer_slots").update({
        label: slotForm.label.trim(),
        team_name: slotForm.team_name.trim() || null,
        subject_user_id: slotForm.subject_user_id || null,
        notes: slotForm.notes.trim() || null,
        status: slotForm.status,
      }).eq("id", editingSlot.id).select("id"))
      if (removeIds.length) {
        const { error: removeError } = await (supabase as any).from("prayer_slot_members").delete().eq("slot_id", editingSlot.id).in("user_id", removeIds)
        if (removeError) throw removeError
      }
    },
    onSuccess: () => {
      toast.success("Prayer watch updated")
      setSlotDialogOpen(false)
    },
    // Also after a failure: part of it may have been saved.
    onSettled: () => invalidatePrayer(),
    onError: (error: Error) => notifyError(error, "Could not update prayer watch"),
  })

  const createCaseMutation = useMutation({
    mutationFn: async () => {
      if (!currentUser?.id) throw new UserFacingError("Your profile is still loading")
      const { error } = await (supabase as any).from("welfare_cases").insert({
        case_type: caseForm.case_type,
        title: caseForm.title.trim(),
        description: caseForm.description.trim() || null,
        target_user_id: caseForm.target_user_id || null,
        beneficiary_name: caseForm.beneficiary_name.trim() || null,
        event_at: caseForm.event_at ? lagosDateTime(caseForm.event_at).toISOString() : null,
        status: "planned",
        privacy: caseForm.privacy,
        assigned_to: caseForm.assigned_to || null,
        created_by: currentUser.id,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success("Care item created")
      setCaseDialogOpen(false)
      setCaseForm(EMPTY_CASE)
      queryClient.invalidateQueries({ queryKey: ["welfare-care-cases"] })
    },
    onError: (error: Error) => notifyError(error, "Could not create care item"),
  })

  const updateCaseStatusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      await mustSave((supabase as any).from("welfare_cases").update({ status }).eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Care item updated")
      queryClient.invalidateQueries({ queryKey: ["welfare-care-cases"] })
    },
    onError: (error: Error) => notifyError(error, "Could not update care item"),
  })

  const { mutate: saveCaseStatus } = updateCaseStatusMutation
  const changeCaseStatus = useCallback((id: string, status: string) => saveCaseStatus({ id, status }), [saveCaseStatus])

  const createCelebrationMutation = useMutation({
    mutationFn: async () => {
      if (!currentUser?.id) throw new UserFacingError("Your profile is still loading")
      const { error } = await (supabase as any).from("welfare_celebrations").insert({
        celebration_type: celebrationForm.celebration_type,
        target_user_id: celebrationForm.target_user_id || null,
        celebrant_name: celebrationForm.celebrant_name.trim() || null,
        event_date: celebrationForm.event_date,
        title: celebrationForm.title.trim(),
        message: celebrationForm.message.trim() || null,
        status: celebrationForm.status,
        published_at: celebrationForm.status === "published" ? new Date().toISOString() : null,
        created_by: currentUser.id,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success(celebrationForm.status === "published" ? "Celebration published" : "Celebration saved")
      setCelebrationDialogOpen(false)
      setCelebrationForm(EMPTY_CELEBRATION)
      queryClient.invalidateQueries({ queryKey: ["welfare-celebrations"] })
    },
    onError: (error: Error) => notifyError(error, "Could not save celebration"),
  })

  const publishCelebrationMutation = useMutation({
    mutationFn: async (id: string) => {
      await mustSave((supabase as any).from("welfare_celebrations").update({ status: "published", published_at: new Date().toISOString() }).eq("id", id).select("id"))
    },
    onSuccess: () => {
      toast.success("Celebration published for the team")
      queryClient.invalidateQueries({ queryKey: ["welfare-celebrations"] })
    },
    onError: (error: Error) => notifyError(error, "Could not publish celebration"),
  })

  // Publishing sends an announcement to everyone, so both ways to it ask first.
  const confirmPublish = (title: string) => confirm({
    title: "Publish to every officer?",
    message: `"${title}" will be announced to every active officer. It cannot be taken back.`,
    confirmText: "Publish",
  })

  const openWatch = (watch: MyWatch) => {
    onTabChange("prayer")
    setSelectedCampaignId(watch.campaign_id)
    requestAnimationFrame(() => document.getElementById("prayer-campaign-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }))
  }

  const openSlot = (slot: PrayerSlot) => {
    setEditingSlot(slot)
    const form = { label: slot.label, team_name: slot.team_name ?? "", subject_user_id: slot.subject_user_id ?? "", notes: slot.notes ?? "", status: slot.status }
    const members = slotMembers.filter((member) => member.slot_id === slot.id).map((member) => member.user_id)
    setSlotForm(form)
    setOpenedSlotForm(form)
    setSelectedMemberIds(members)
    setOpenedMemberIds(members)
    setWatchSearch("")
    setSlotDialogOpen(true)
  }

  const submitCampaign = (event: FormEvent) => {
    event.preventDefault()
    if (!campaignForm.title.trim() || !campaignForm.starts_at || !campaignForm.ends_at) return toast.error("Add a title, start and end time")
    createCampaignMutation.mutate()
  }

  const submitCase = (event: FormEvent) => {
    event.preventDefault()
    if (!caseForm.title.trim()) return toast.error("Add a care item title")
    if (!caseForm.target_user_id && !caseForm.beneficiary_name.trim()) return toast.error("Choose a member or enter a beneficiary")
    createCaseMutation.mutate()
  }

  const submitCelebration = async (event: FormEvent) => {
    event.preventDefault()
    if (!celebrationForm.title.trim() || !celebrationForm.event_date) return toast.error("Add a title and event date")
    if (!celebrationForm.target_user_id && !celebrationForm.celebrant_name.trim()) return toast.error("Choose a member or enter a celebrant")
    if (celebrationForm.status === "published" && !await confirmPublish(celebrationForm.title.trim())) return
    createCelebrationMutation.mutate()
  }

  const watchSearchQuery = watchSearch.trim().toLowerCase()
  const watchOfficers = watchSearchQuery
    ? officers.filter((officer) => `${officer.full_name ?? ""} ${officer.email ?? ""}`.toLowerCase().includes(watchSearchQuery))
    : officers

  // The officer's own watch comes before the meals and the prayer chains.
  const onWatchTab = tab === "menus" || tab === "prayer"
  const watchFailed = myWatchesQuery.isError && !myWatchesQuery.data
  const nothingHere = !(WELFARE_OPERATION_TABS as readonly string[]).includes(tab) && !(onWatchTab && (nextWatch || watchFailed))

  return (
    <div id="welfare-operations" hidden={nothingHere} className="scroll-mt-24 space-y-6">
      {/* The one thing an officer must not miss: when their own watch is. */}
      {onWatchTab && (nextWatch ? (
        <Section title="Your next prayer watch">
          <Card className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 p-3.5 [--sf:var(--card)]">
            <div className="min-w-0 flex-[1_1_15rem]">
              <p className="break-words text-title">{formatLagosDate(nextWatch.start_at)}</p>
              <p className="break-words text-title-sm tabular-nums">{formatWatch(nextWatch.start_at, nextWatch.prayer_campaigns?.timezone)} to {formatWatch(nextWatch.end_at, nextWatch.prayer_campaigns?.timezone)}</p>
              <p className="mt-1 break-words text-caption text-muted-foreground">{[nextWatch.prayer_campaigns?.title, nextWatch.label, nextWatch.team_name].filter(Boolean).join(", ")}</p>
              {nextWatch.notes && <p className="mt-1.5 whitespace-pre-line break-words text-body">{nextWatch.notes}</p>}
              {myWatches.length > 1 && <p className="mt-1.5 text-caption font-semibold">{myWatches.length - 1} more after this</p>}
            </div>
            <Button variant="dark" className="max-sm:w-full" onClick={() => openWatch(nextWatch)}>Open watch</Button>
          </Card>
        </Section>
      ) : watchFailed ? (
        <PanelNotice onRetry={() => { void myWatchesQuery.refetch() }} retrying={myWatchesQuery.isFetching}>Your prayer watches could not be checked.</PanelNotice>
      ) : null)}

      <TabsContent value="prayer" className="mt-0">
        <Section
          title="Prayer chains"
          count={campaignsQuery.data ? campaigns.length : null}
          actions={canManage && <Button variant="dark" onClick={() => setCampaignDialogOpen(true)}>New prayer chain</Button>}
        >
          <ListState
            query={campaignsQuery}
            isEmpty={campaigns.length === 0}
            empty={<EmptyState title="No prayer chains yet" description={canManage ? "Create a chain and the app prepares its hourly watches." : "Watches you are put on will show here."} />}
            errorTitle="Could not load the prayer chains"
          >
            <div className="min-w-0 lg:grid lg:grid-cols-[19rem_minmax(0,1fr)] lg:items-start lg:gap-4">
              {/* A phone picks the chain from a list; a wide screen has room for all of them. */}
              <div className="mb-3 lg:hidden">
                <Select value={selectedCampaign?.id ?? ""} onValueChange={setSelectedCampaignId}>
                  <SelectTrigger aria-label="Prayer chain"><SelectValue placeholder="Choose a prayer chain" /></SelectTrigger>
                  <SelectContent>{campaigns.map((campaign) => <SelectItem key={campaign.id} value={campaign.id}>{campaign.title}, {formatDateTime(campaign.starts_at, campaign.timezone)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <Rows aria-label="Prayer chains" className="hidden max-h-[70vh] overflow-y-auto lg:block">
                {campaigns.map((campaign) => (
                  <Row
                    key={campaign.id}
                    title={campaign.title}
                    detail={`${formatDateTime(campaign.starts_at, campaign.timezone)}, ${words(campaign.status).toLowerCase()}`}
                    selected={selectedCampaign?.id === campaign.id}
                    onOpen={() => setSelectedCampaignId(campaign.id)}
                  />
                ))}
              </Rows>

              {selectedCampaign && (
                <Card id="prayer-campaign-detail" className="scroll-mt-[calc(var(--strip-h)+1rem)] [--sf:var(--card)]">
                  <div className="border-b border-border px-3.5 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                      <h3 className="min-w-0 break-words text-title-sm">{selectedCampaign.title}</h3>
                      <StatusWord status={selectedCampaign.status} />
                    </div>
                    <p className="mt-1 break-words text-caption text-muted-foreground">{words(selectedCampaign.kind)}, {formatDateTime(selectedCampaign.starts_at, selectedCampaign.timezone)} to {formatDateTime(selectedCampaign.ends_at, selectedCampaign.timezone)}</p>
                    {selectedCampaign.description && <p className="mt-2 max-w-prose whitespace-pre-line break-words text-body">{selectedCampaign.description}</p>}
                    {slotsQuery.data && slotMembersQuery.data && slots.length > 0 && (
                      <p className="mt-2 text-caption font-semibold tabular-nums">{slots.filter((slot) => slotMembers.some((member) => member.slot_id === slot.id)).length} of {slots.length} watches have someone on them</p>
                    )}
                  </div>
                  <ListState
                    query={together(slotsQuery, slotMembersQuery)}
                    isEmpty={slots.length === 0}
                    empty={<EmptyState title="This chain has no watches" />}
                    errorTitle="Could not load the watches"
                    skeleton={<p className="p-6 text-center text-body text-muted-foreground">Loading watches</p>}
                  >
                    <Rows className="rounded-none">
                      {slots.map((slot) => {
                        const members = slotMembers.filter((member) => member.slot_id === slot.id)
                        const mine = members.some((member) => member.user_id === currentUser?.id)
                        return (
                          <PanelRow key={slot.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 py-3", mine && "bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))] [--sf:var(--primary-wash)]")}>
                            <div className="min-w-0 flex-[1_1_12rem]">
                              <p className="break-words text-row tabular-nums">{formatWatch(slot.start_at, selectedCampaign.timezone)} to {formatWatch(slot.end_at, selectedCampaign.timezone)}</p>
                              <p className={cn("break-words text-caption", !mine && "text-muted-foreground")}>{[mine ? "Your watch" : null, slot.label, slot.team_name].filter(Boolean).join(", ")}</p>
                              {members.length === 0
                                ? <WarningText className="mt-1">Nobody on this watch yet</WarningText>
                                : <p className="mt-1 break-words text-body">{members.slice(0, 5).map((member) => nameOf(officerById.get(member.user_id))).join(", ")}{members.length > 5 && ` and ${members.length - 5} more`}</p>}
                            </div>
                            {["completed", "missed", "active"].includes(slot.status) && (slot.status === "missed" ? <Badge variant="warning">Missed</Badge> : <StatusWord status={slot.status} />)}
                            {canManage && <Button type="button" variant="outline" aria-label={`Assign ${slot.label}`} onClick={() => openSlot(slot)}>Assign</Button>}
                          </PanelRow>
                        )
                      })}
                    </Rows>
                  </ListState>
                </Card>
              )}
            </div>
          </ListState>
        </Section>
      </TabsContent>

      <TabsContent value="care" className="mt-0">
        <Section
          title="Care"
          count={casesQuery.data ? filteredCases.length : null}
          actions={canManage && <Button variant="dark" onClick={() => setCaseDialogOpen(true)}>New care item</Button>}
        >
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Select value={caseFilter} onValueChange={setCaseFilter}>
              <SelectTrigger aria-label="Kind of care" className="h-11 w-auto min-w-[11rem]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All care</SelectItem>
                {Object.entries(CASE_TYPES).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
            {casesQuery.data && cases.length > 0 && <p className="text-caption text-muted-foreground">{openCases} still open</p>}
          </div>
          <ListState
            query={casesQuery}
            isEmpty={filteredCases.length === 0}
            empty={<EmptyState title={cases.length === 0 ? "No care items yet" : "No care items of this kind"} description={cases.length === 0 ? "Visits, charity and support for members show here." : undefined} />}
            errorTitle="Could not load care items"
          >
            <Rows>
              {filteredCases.map((item) => {
                const owner = item.assigned_to ? officerById.get(item.assigned_to) : undefined
                return (
                  <CareRow
                    key={item.id}
                    item={item}
                    forName={(item.target_user_id && officerById.get(item.target_user_id)?.full_name) || item.beneficiary_name || "someone not named"}
                    ownerName={owner && nameOf(owner)}
                    canUpdate={canManage || (Boolean(currentUser?.id) && item.assigned_to === currentUser?.id)}
                    saving={updateCaseStatusMutation.isPending}
                    onStatus={changeCaseStatus}
                  />
                )
              })}
            </Rows>
          </ListState>
        </Section>
      </TabsContent>

      <TabsContent value="celebrations" className="mt-0">
        <Section
          title="Celebrations"
          count={celebrationsQuery.data ? filteredCelebrations.length : null}
          actions={canManage && <Button variant="dark" onClick={() => setCelebrationDialogOpen(true)}>New celebration</Button>}
        >
          <Segmented
            className="mb-3"
            label="Kind of celebration"
            value={celebrationFilter}
            onChange={setCelebrationFilter}
            options={[{ value: "all", label: "All" }, { value: "birthday", label: "Birthdays" }, { value: "wedding", label: "Weddings" }]}
          />
          <ListState
            query={celebrationsQuery}
            isEmpty={filteredCelebrations.length === 0}
            empty={<EmptyState title={celebrationFilter === "all" ? "No celebrations yet" : `No ${celebrationFilter}s yet`} description="Birthday posts and wedding announcements show here." />}
            errorTitle="Could not load celebrations"
          >
            <Rows>
              {filteredCelebrations.map((item) => {
                const target = officers.find((officer) => officer.id === item.target_user_id)
                const day = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${item.event_date}T00:00:00Z`))
                return (
                  <PanelRow key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-2.5 py-3.5">
                    <div className="min-w-0 flex-[1_1_15rem]">
                      <p className="break-words text-title-sm">{item.title}</p>
                      <p className="mt-0.5 break-words text-caption text-muted-foreground">{words(item.celebration_type)} of {target?.full_name || item.celebrant_name || "a team member"}, {day}</p>
                      {item.message && <p className="mt-1.5 line-clamp-4 max-w-prose whitespace-pre-line break-words text-body">{item.message}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      {canManage && <StatusWord status={item.status} />}
                      {canManage && item.status !== "published" && (
                        <Button type="button" variant="outline" aria-label={`Publish ${item.title} to the team`} disabled={publishCelebrationMutation.isPending} onClick={async () => { if (await confirmPublish(item.title)) publishCelebrationMutation.mutate(item.id) }}>Publish to team</Button>
                      )}
                    </div>
                  </PanelRow>
                )
              })}
            </Rows>
          </ListState>
        </Section>
      </TabsContent>

      <Dialog open={campaignDialogOpen} dirty={differs(campaignForm, EMPTY_CAMPAIGN)} onOpenChange={(open) => { if (createCampaignMutation.isPending) return; setCampaignDialogOpen(open); if (!open) setCampaignForm(EMPTY_CAMPAIGN) }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Create a prayer chain</DialogTitle>
            <DialogDescription>The app makes one-hour watches from the start to the end time. All times are Lagos time.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCampaign} className="mt-4 space-y-4">
            <Field id="prayer-title" label="Title" required>
              {(control) => <Input {...control} value={campaignForm.title} onChange={(event) => setCampaignForm((current) => ({ ...current, title: event.target.value }))} placeholder="e.g. WOFBEC overnight prayer chain" />}
            </Field>
            <Field id="prayer-kind" label="Kind of prayer">
              {(control) => (
                <Select value={campaignForm.kind} onValueChange={(value) => setCampaignForm((current) => ({ ...current, kind: value }))}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="prayer_chain">Event prayer chain</SelectItem><SelectItem value="event">Event prayer</SelectItem><SelectItem value="training">Training prayer</SelectItem><SelectItem value="daily_member">Daily member prayer</SelectItem></SelectContent>
                </Select>
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="prayer-start" label="Starts" required>
                {(control) => <Input {...control} type="datetime-local" value={campaignForm.starts_at} onChange={(event) => setCampaignForm((current) => ({ ...current, starts_at: event.target.value }))} />}
              </Field>
              <Field id="prayer-end" label="Ends" required>
                {(control) => <Input {...control} type="datetime-local" value={campaignForm.ends_at} onChange={(event) => setCampaignForm((current) => ({ ...current, ends_at: event.target.value }))} />}
              </Field>
              <Field id="prayer-program" label="Programme">
                {(control) => (
                  <Select value={campaignForm.program_id || "none"} onValueChange={(value) => setCampaignForm((current) => ({ ...current, program_id: value === "none" ? "" : value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">No programme</SelectItem>{programmes.map((program) => <SelectItem key={program.id} value={program.id}>{program.name}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="prayer-training" label="Training">
                {(control) => (
                  <Select value={campaignForm.training_schedule_id || "none"} onValueChange={(value) => setCampaignForm((current) => ({ ...current, training_schedule_id: value === "none" ? "" : value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">No training</SelectItem>{(schedulesQuery.data ?? []).map((schedule) => <SelectItem key={schedule.id} value={schedule.id}>{schedule.topic}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Field id="prayer-description" label="Prayer focus">
              {(control) => <Textarea {...control} rows={3} value={campaignForm.description} onChange={(event) => setCampaignForm((current) => ({ ...current, description: event.target.value }))} placeholder="Focus, scripture, guidance or special instructions" />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={createCampaignMutation.isPending}>Create hourly watches</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={slotDialogOpen} dirty={differs(slotForm, openedSlotForm) || differs([...selectedMemberIds].sort(), [...openedMemberIds].sort())} onOpenChange={(open) => { if (!saveSlotMutation.isPending) setSlotDialogOpen(open) }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Assign prayer watch</DialogTitle>
            <DialogDescription>{editingSlot && `${formatWatch(editingSlot.start_at)} to ${formatWatch(editingSlot.end_at)}`}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => { event.preventDefault(); if (!slotForm.label.trim()) return toast.error("Add a watch label"); saveSlotMutation.mutate() }} className="mt-4 space-y-4">
            {/* Who prays is what this form is opened for, so it comes first. */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="watch-team-search">Prayer team</Label>
                <span className="text-caption text-muted-foreground" aria-live="polite">{selectedMemberIds.length} selected</span>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" aria-hidden="true" />
                <Input id="watch-team-search" type="search" value={watchSearch} onChange={(event) => setWatchSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault() }} placeholder="Officer name" aria-label="Search the prayer team list by name" className="pl-11" />
              </div>
              <div className="max-h-56 overflow-y-auto overscroll-contain rounded-lg border-[1.5px] border-input">
                {officersQuery.isError && !officersQuery.data ? (
                  <ErrorState title="Could not load officers" onRetry={() => { void officersQuery.refetch() }} retrying={officersQuery.isFetching} />
                ) : watchOfficers.length === 0 ? (
                  <p className="p-6 text-center text-body text-muted-foreground">{watchSearchQuery ? "No officers match that search." : "No active officers found."}</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {watchOfficers.map((officer) => {
                      const selected = selectedMemberIds.includes(officer.id)
                      return (
                        <li key={officer.id}>
                          <button type="button" aria-pressed={selected} onClick={() => setSelectedMemberIds((current) => selected ? current.filter((id) => id !== officer.id) : [...current, officer.id])} className="flex min-h-[52px] w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/50 active:bg-muted focus-visible:outline-offset-[-3px]">
                            <TickBox ticked={selected} />
                            <span className="min-w-0">
                              <span className="block break-words text-row">{officer.full_name || officer.email}</span>
                              {officer.oscar && <span className="block break-words text-caption text-muted-foreground">{officer.oscar}</span>}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="watch-label" label="Label" required>
                {(control) => <Input {...control} value={slotForm.label} onChange={(event) => setSlotForm((current) => ({ ...current, label: event.target.value }))} />}
              </Field>
              <Field id="watch-team" label="Group name">
                {(control) => <Input {...control} value={slotForm.team_name} onChange={(event) => setSlotForm((current) => ({ ...current, team_name: event.target.value }))} placeholder="e.g. Team A" />}
              </Field>
              <Field id="watch-subject" label="Person being prayed for">
                {(control) => (
                  <Select value={slotForm.subject_user_id || "none"} onValueChange={(value) => setSlotForm((current) => ({ ...current, subject_user_id: value === "none" ? "" : value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">General prayer</SelectItem>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email || "Unnamed officer"}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="watch-status" label="Status">
                {(control) => (
                  <Select value={slotForm.status} onValueChange={(value) => setSlotForm((current) => ({ ...current, status: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>{["scheduled", "reminded", "active", "completed", "missed"].map((status) => <SelectItem key={status} value={status}>{words(status)}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Field id="watch-notes" label="Instructions">
              {(control) => <Textarea {...control} rows={2} value={slotForm.notes} onChange={(event) => setSlotForm((current) => ({ ...current, notes: event.target.value }))} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={saveSlotMutation.isPending}>Save assignment</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={caseDialogOpen} dirty={differs(caseForm, EMPTY_CASE)} onOpenChange={(open) => { if (createCaseMutation.isPending) return; setCaseDialogOpen(open); if (!open) setCaseForm(EMPTY_CASE) }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Create care item</DialogTitle>
            <DialogDescription>Record only the information needed to coordinate support. Emergency contact details are not collected here.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCase} className="mt-4 space-y-4">
            <Field id="case-title" label="Title" required>
              {(control) => <Input {...control} value={caseForm.title} onChange={(event) => setCaseForm((current) => ({ ...current, title: event.target.value }))} placeholder="A concise, respectful description" />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="case-type" label="Kind">
                {(control) => (
                  <Select value={caseForm.case_type} onValueChange={(value: WelfareCase["case_type"]) => setCaseForm((current) => ({ ...current, case_type: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(CASE_TYPES).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="case-privacy" label="Who can see it">
                {(control) => (
                  <Select value={caseForm.privacy} onValueChange={(value) => setCaseForm((current) => ({ ...current, privacy: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="welfare_only">Welfare team only</SelectItem><SelectItem value="assigned">Assigned officers only</SelectItem><SelectItem value="team">Member&apos;s team</SelectItem><SelectItem value="all_members">All members</SelectItem></SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="case-member" label="Member">
                {(control) => (
                  <Select value={caseForm.target_user_id || "none"} onValueChange={(value) => setCaseForm((current) => ({ ...current, target_user_id: value === "none" ? "" : value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">Someone outside the team</SelectItem>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="case-beneficiary" label="Beneficiary name" hint="If not a TCNP member">
                {(control) => <Input {...control} value={caseForm.beneficiary_name} onChange={(event) => setCaseForm((current) => ({ ...current, beneficiary_name: event.target.value }))} />}
              </Field>
              <Field id="case-date" label="Date and time">
                {(control) => <Input {...control} type="datetime-local" value={caseForm.event_at} onChange={(event) => setCaseForm((current) => ({ ...current, event_at: event.target.value }))} />}
              </Field>
              <Field id="case-owner" label="Assigned coordinator">
                {(control) => (
                  <Select value={caseForm.assigned_to || "none"} onValueChange={(value) => setCaseForm((current) => ({ ...current, assigned_to: value === "none" ? "" : value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">Unassigned</SelectItem>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
            </div>
            <Field id="case-description" label="Coordination notes">
              {(control) => <Textarea {...control} rows={3} value={caseForm.description} onChange={(event) => setCaseForm((current) => ({ ...current, description: event.target.value }))} />}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={createCaseMutation.isPending}>Create care item</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={celebrationDialogOpen} dirty={differs(celebrationForm, EMPTY_CELEBRATION)} onOpenChange={(open) => { if (createCelebrationMutation.isPending) return; setCelebrationDialogOpen(open); if (!open) setCelebrationForm(EMPTY_CELEBRATION) }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Prepare a team celebration</DialogTitle>
            <DialogDescription>A birthday post or a wedding announcement for the protocol family.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCelebration} className="mt-4 space-y-4">
            <Field id="celebration-title" label="Post title" required>
              {(control) => <Input {...control} value={celebrationForm.title} onChange={(event) => setCelebrationForm((current) => ({ ...current, title: event.target.value }))} placeholder="e.g. Celebrating Ada today" />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="celebration-type" label="Kind">
                {(control) => (
                  <Select value={celebrationForm.celebration_type} onValueChange={(value: WelfareCelebration["celebration_type"]) => setCelebrationForm((current) => ({ ...current, celebration_type: value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="birthday">Birthday</SelectItem><SelectItem value="wedding">Wedding</SelectItem></SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="celebration-date" label="Date" required>
                {(control) => <Input {...control} type="date" value={celebrationForm.event_date} onChange={(event) => setCelebrationForm((current) => ({ ...current, event_date: event.target.value }))} />}
              </Field>
              <Field id="celebration-member" label="Member">
                {(control) => (
                  <Select value={celebrationForm.target_user_id || "none"} onValueChange={(value) => setCelebrationForm((current) => ({ ...current, target_user_id: value === "none" ? "" : value }))}>
                    <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">Enter name manually</SelectItem>{officers.map((officer) => <SelectItem key={officer.id} value={officer.id}>{officer.full_name || officer.email}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <Field id="celebrant-name" label="Celebrant name" hint="If not chosen as a member">
                {(control) => <Input {...control} value={celebrationForm.celebrant_name} onChange={(event) => setCelebrationForm((current) => ({ ...current, celebrant_name: event.target.value }))} />}
              </Field>
            </div>
            <Field id="celebration-message" label="Message">
              {(control) => <Textarea {...control} rows={4} value={celebrationForm.message} onChange={(event) => setCelebrationForm((current) => ({ ...current, message: event.target.value }))} placeholder="Write a warm message for the whole team" />}
            </Field>
            <Field id="celebration-status" label="When you save">
              {(control) => (
                <Select value={celebrationForm.status} onValueChange={(value) => setCelebrationForm((current) => ({ ...current, status: value }))}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="draft">Save draft</SelectItem><SelectItem value="scheduled">Scheduled</SelectItem><SelectItem value="published">Publish now</SelectItem></SelectContent>
                </Select>
              )}
            </Field>
            <DialogFooter>
              <DialogClose size="lg">Cancel</DialogClose>
              <Button type="submit" size="lg" pending={createCelebrationMutation.isPending}>Save celebration</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
