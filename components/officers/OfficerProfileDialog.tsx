'use client'
import { officerAccountStatus, officerRoleLabel } from '@/lib/officer-directory'

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { computeProfileCompletion } from "@/lib/profile-completion"
import { normalizeOscarLabel } from "@/lib/utils"
import { SECOND_OSCAR_SLUGS, oscarLabel, unitSlugForOscarLabel } from "@/lib/second-oscar"
import { StatusBadge } from "@/components/officers/StatusBadge"
import { ErrorState } from "@/components/ui/error-state"
import { formatLagosDate, formatLagosDateTime } from "@/lib/lagos-date"
import { CompletionRing } from "@/components/profile/CompletionRing"
import {
  User, Mail, Phone, Cake, Award, Calendar,
  Activity, CheckCircle2, Circle,
  Edit, Trash2, UserCheck, UserX, Copy, Sparkles, Compass
} from "lucide-react"

import { toast } from "sonner"
import { notifyError, UserFacingError } from '@/lib/notify'

export type OfficerProfileData = {
  id: string
  email: string
  full_name: string | null
  phone: string | null
  oscar: string | null
  role: string
  unit: string | null
  current_title_id: string | null
  is_active: boolean
  is_online?: boolean
  activation_status: string
  photo_url?: string | null
  team?: string | null
  is_team_head?: boolean | null
  created_at: string
  date_of_birth?: string | null
  gender?: string | null
  address?: string | null
  local_government_area?: string | null
  state?: string | null
  nearest_bus_stop_landmark?: string | null
  city?: string | null
  bio?: string | null
  profile_completed_at?: string | null
  last_seen?: string | null
  updated_at?: string | null
}

interface OfficerProfileDialogProps {
  officer: OfficerProfileData | null
  open: boolean
  onOpenChange: (open: boolean) => void
  canManage?: boolean
  onEdit?: (officer: OfficerProfileData) => void
  onAssignTitle?: (officer: OfficerProfileData) => void
  onToggleActivation?: (officer: OfficerProfileData) => void
  onDelete?: (officer: OfficerProfileData) => void
  onAssignmentUpdated?: (officerId: string, assignment: { oscar: string; team: string | null }) => void
}

type SecondOscar = { slug: string; access_level: string }
const NO_SECOND_OSCAR = "none"

const OSCAR_UNITS = ["Command", "Alpha Oscar", "Compliance Oscar", "November (Den)", "November (Nest)", "Serial Oscar", "Tango Oscar", "Training Oscar", "Victor Oscar", "Welfare Oscar"]
const PROTOCOL_TEAMS = [
  { value: "strength", label: "Team Strength" },
  { value: "wisdom", label: "Team Wisdom" },
  { value: "swift", label: "Team Swift" },
]

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
]

export function OfficerProfileDialog({
  officer,
  open,
  onOpenChange,
  canManage = false,
  onEdit,
  onAssignTitle,
  onToggleActivation,
  onDelete,
  onAssignmentUpdated
}: OfficerProfileDialogProps) {
  const [assignmentDraft, setAssignmentDraft] = useState({ oscar: "", team: "" })
  // null until the officer's details have loaded: nothing is sent before then.
  const [secondDraft, setSecondDraft] = useState<string | null>(null)
  const [savingAssignment, setSavingAssignment] = useState(false)

  useEffect(() => {
    setAssignmentDraft({ oscar: officer?.oscar || "", team: officer?.team || "" })
  }, [officer?.id, officer?.oscar, officer?.team])

  const saveAssignment = async () => {
    if (!officer || !assignmentDraft.oscar) return
    setSavingAssignment(true)
    try {
      const response = await fetch(`/api/officers/${officer.id}/assignment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          oscar: assignmentDraft.oscar,
          team: assignmentDraft.team || null,
          // Only when it was changed; left out, the second Oscar is not touched.
          ...(secondChanged ? { second_oscar: secondDraft === NO_SECOND_OSCAR ? null : secondDraft } : {}),
        }),
      })
      const result = await response.json().catch(() => ({}))
      // The Oscar and team may have been saved even when the second Oscar was refused.
      if (result.officer) onAssignmentUpdated?.(officer.id, { oscar: result.officer.oscar, team: result.officer.team })
      // Read the second Oscar back as it now stands, saved or refused.
      if (secondChanged) void refetchDetails()
      if (!response.ok) throw new UserFacingError(result.error || "Failed to update officer assignment")
      toast.success("Officer assignment updated")
    } catch (error) {
      notifyError(error, "Failed to update officer assignment")
    } finally {
      setSavingAssignment(false)
    }
  }
  // Query full assignment and operational data when dialog is opened
  const { data: details, isLoading: loadingDetails, isFetching: fetchingDetails, refetch: refetchDetails } = useQuery({
    queryKey: ['officer-details', officer?.id],
    queryFn: async () => {
      if (!officer?.id) return null
      const res = await fetch(`/api/officers/${officer.id}/details`)
      if (!res.ok) throw new UserFacingError('Failed to load officer details')
      return res.json()
    },
    enabled: open && !!officer?.id,
    staleTime: 30 * 1000
  })

  const secondOscars: SecondOscar[] = useMemo(() => (details?.secondOscars ?? []) as SecondOscar[], [details])
  const savedSecond = secondOscars[0]?.slug ?? NO_SECOND_OSCAR
  const detailsLoaded = Boolean(details)
  useEffect(() => {
    setSecondDraft(detailsLoaded && !details?.secondOscarFailed ? savedSecond : null)
  }, [officer?.id, detailsLoaded, details?.secondOscarFailed, savedSecond])
  const secondChanged = secondDraft !== null && secondDraft !== savedSecond
  const firstOscarSlug = unitSlugForOscarLabel(assignmentDraft.oscar)

  const mergedOfficer: OfficerProfileData | null = useMemo(() => {
    if (!officer) return null
    if (details?.officer) {
      return {
        ...officer,
        ...details.officer,
        is_active: officer.is_active,
        is_online: officer.is_online,
        activation_status: officer.activation_status,
        role: officer.role,
      }
    }
    return officer
  }, [officer, details])

  const completion = useMemo(() => {
    if (!mergedOfficer) return { percent: 0, isComplete: false, missing: [], missingRequired: [] }
    return computeProfileCompletion({
      role: mergedOfficer.role,
      full_name: mergedOfficer.full_name,
      photo_url: mergedOfficer.photo_url,
      phone: mergedOfficer.phone,
      oscar: mergedOfficer.oscar,
      team: mergedOfficer.team,
      date_of_birth: mergedOfficer.date_of_birth,
      gender: mergedOfficer.gender,
      local_government_area: mergedOfficer.local_government_area,
      state: mergedOfficer.state,
      nearest_bus_stop_landmark: mergedOfficer.nearest_bus_stop_landmark,
      city: mergedOfficer.city,
      bio: mergedOfficer.bio,
    })
  }, [mergedOfficer])

  if (!mergedOfficer) return null

  const getInitials = (name?: string | null, email?: string | null) => {
    if (name) {
      const parts = name.trim().split(" ")
      return (parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase()
    }
    return (email ?? "??").slice(0, 2).toUpperCase()
  }

  const formatRole = officerRoleLabel

  const getRoleColor = (role: string) => {
    switch (role) {
      case 'dev_admin':
      case 'super_admin':
        return 'bg-primary/8 text-primary border-primary/30'
      case 'admin':
        return 'bg-info/10 text-info border-info/30'
      case 'captain':
      case 'vice_captain':
        return 'bg-success/10 text-success border-success/30'
      case 'command':
      case 'head_of_command':
      case 'head_of_operations':
      case 'hod':
      case 'hop':
        return 'bg-info/10 text-info border-info/30'
      default:
        return 'bg-secondary text-secondary-foreground'
    }
  }

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied`)
    } catch {
      toast.error(`${label} could not be copied. Press and hold it to copy.`)
    }
  }

  // Format birthday (Month + Day only, no year)
  let birthdayFormatted = null
  if (mergedOfficer.date_of_birth) {
    try {
      const raw = mergedOfficer.date_of_birth.trim()
      const parts = raw.split('-')
      if (parts.length === 3) {
        // YYYY-MM-DD
        const m = parseInt(parts[1], 10) - 1
        const d = parseInt(parts[2], 10)
        if (!isNaN(m) && !isNaN(d) && m >= 0 && m < 12 && d > 0 && d <= 31) {
          birthdayFormatted = `${MONTH_NAMES[m]} ${d}`
        }
      } else if (parts.length === 2) {
        // MM-DD
        const m = parseInt(parts[0], 10) - 1
        const d = parseInt(parts[1], 10)
        if (!isNaN(m) && !isNaN(d) && m >= 0 && m < 12 && d > 0 && d <= 31) {
          birthdayFormatted = `${MONTH_NAMES[m]} ${d}`
        }
      }
      if (!birthdayFormatted) {
        const dob = new Date(raw.includes('T') ? raw : raw + 'T00:00:00')
        if (!isNaN(dob.getTime())) {
          birthdayFormatted = `${MONTH_NAMES[dob.getUTCMonth()]} ${dob.getUTCDate()}`
        }
      }
    } catch {
      birthdayFormatted = mergedOfficer.date_of_birth
    }
  }

  const formattedJoinDate = mergedOfficer.created_at ? formatLagosDate(mergedOfficer.created_at) : "—"
  const formattedLastSeen = mergedOfficer.last_seen ? formatLagosDateTime(mergedOfficer.last_seen) : "Never recorded"
  const accountStatus = officerAccountStatus(mergedOfficer)

  const titleAssignments = details?.titleAssignments || []
  const dutyAssignments = details?.dutyAssignments || []
  // "Could not be read" must never be shown as "none".
  const readFailed = (part: "titlesFailed" | "dutiesFailed" | "secondOscarFailed") => !details || Boolean(details[part])
  const retry = <T extends string>(title: T) => (
    <ErrorState className="py-6" title={title} onRetry={() => { void refetchDetails() }} retrying={fetchingDetails} />
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-2xl flex flex-col gap-0 overflow-hidden p-0 sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:rounded-2xl border-primary/20 shadow-2xl">
        {/* The banner and actions scroll too: fixed, they filled most of a phone. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {/* Header Cover Banner */}
        <div className="relative p-6 pr-14 bg-gradient-to-br from-primary/20 via-primary/5 to-background border-b overflow-hidden">
          <div className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-primary/8 blur-2xl pointer-events-none" />
          <div className="absolute left-1/3 -bottom-10 h-32 w-32 rounded-full bg-info/10 blur-xl pointer-events-none" />

          <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="relative shrink-0">
                <Avatar className="h-20 w-20 border-3 border-background shadow-xl ring-2 ring-primary/20">
                  {mergedOfficer.photo_url ? (
                    <AvatarImage src={mergedOfficer.photo_url} full alt={mergedOfficer.full_name || "Officer"} className="object-cover" />
                  ) : (
                    <AvatarFallback className="text-xl font-bold bg-primary/20 text-primary">
                      {getInitials(mergedOfficer.full_name, mergedOfficer.email)}
                    </AvatarFallback>
                  )}
                </Avatar>
                <span
                  title={mergedOfficer.is_online ? "Online right now" : "Currently offline"}
                  className={`absolute bottom-0 right-0 h-4 w-4 rounded-full border-2 border-background ring-1 ring-black/10 ${
                    mergedOfficer.is_online ? "bg-success" : "bg-muted-foreground"
                  }`}
                />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="text-xl font-bold tracking-tight text-foreground">
                    {mergedOfficer.full_name || "Unnamed Officer"}
                  </DialogTitle>
                  <StatusBadge status={accountStatus.toLowerCase()} />
                </div>

                <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <Mail className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 break-all">{mergedOfficer.email}</span>
                </p>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <Badge variant="outline" className={`text-xs uppercase font-semibold tracking-wider ${getRoleColor(mergedOfficer.role)}`}>
                    {formatRole(mergedOfficer.role)}
                  </Badge>

                  {mergedOfficer.oscar && (
                    <Badge variant="secondary" className="text-xs font-medium">
                      {normalizeOscarLabel(mergedOfficer.oscar)}
                    </Badge>
                  )}
                  {secondOscars.map((second) => (
                    <Badge key={second.slug} variant="secondary" className="text-xs font-medium">
                      {oscarLabel(second.slug)}
                    </Badge>
                  ))}

                  {mergedOfficer.team && (
                    <Badge variant="outline" className="text-xs uppercase border-primary/40 text-primary bg-primary/5">
                      {mergedOfficer.is_team_head ? "★ Head of " : ""}{mergedOfficer.team}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            {/* Completion indicator */}
            {detailsLoaded && <div className="hidden sm:flex flex-col items-center justify-center shrink-0 bg-background/90 backdrop-blur-md px-3.5 py-2.5 rounded-xl border border-border/60 shadow-sm min-w-[90px]">
              <CompletionRing percent={completion.percent} size={54} strokeWidth={5} showLabel={false} />
              <span className={`text-xs font-semibold mt-1 ${completion.isComplete ? "text-success" : "text-muted-foreground"}`}>
                {completion.isComplete ? "Complete" : `${completion.percent}% done`}
              </span>
            </div>}
          </div>
        </div>

        {/* Quick Action Bar for Admins & Communication */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-2.5 bg-muted/40 border-b text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {mergedOfficer.phone && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs text-success hover:text-success"
                asChild
              >
                <a href={`tel:${mergedOfficer.phone}`}>
                  <Phone className="h-3.5 w-3.5" />
                  <span>Call ({mergedOfficer.phone})</span>
                </a>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs text-info hover:text-info"
              asChild
            >
              <a href={`mailto:${mergedOfficer.email}`}>
                <Mail className="h-3.5 w-3.5" />
                <span>Send Email</span>
              </a>
            </Button>
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
              {onEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 text-xs"
                  onClick={() => {
                    onOpenChange(false)
                    onEdit(mergedOfficer)
                  }}
                >
                  <Edit className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </Button>
              )}

              {onAssignTitle && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 text-xs text-primary hover:text-primary"
                  onClick={() => {
                    onOpenChange(false)
                    onAssignTitle(mergedOfficer)
                  }}
                >
                  <Award className="h-3.5 w-3.5" />
                  <span>Titles</span>
                </Button>
              )}

              {onToggleActivation && (
                <Button
                  size="sm"
                  variant="outline"
                  className={`h-8 gap-1 text-xs ${
                    accountStatus === "Active" ? "text-warning hover:text-warning" : "text-success hover:text-success"
                  }`}
                  onClick={() => onToggleActivation(mergedOfficer)}
                >
                  {accountStatus === "Active" ? (
                    <>
                      <UserX className="h-3.5 w-3.5" />
                      <span>Deactivate</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Activate</span>
                    </>
                  )}
                </Button>
              )}

              {onDelete && mergedOfficer.role !== 'dev_admin' && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                  onClick={() => {
                    onOpenChange(false)
                    onDelete(mergedOfficer)
                  }}
                  title="Delete officer"
                  aria-label={`Delete ${mergedOfficer.full_name || mergedOfficer.email}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Modal Body / Tabs */}
        <div className="space-y-4 p-4 sm:p-6">
          <Tabs defaultValue="overview" className="w-full">
            <TabsList className="mb-4 grid w-full grid-cols-2 sm:grid-cols-4">
              <TabsTrigger value="overview" className="text-xs">Overview</TabsTrigger>
              <TabsTrigger value="personal" className="text-xs">Personal</TabsTrigger>
              <TabsTrigger value="titles" className="text-xs">Titles & Roles</TabsTrigger>
              <TabsTrigger value="duties" className="text-xs">Duty Operations</TabsTrigger>
            </TabsList>

            {/* TAB 1: OVERVIEW */}
            <TabsContent value="overview" className="space-y-4 mt-0">
              <div className="grid gap-4 sm:grid-cols-2">
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2">
                      <User className="h-4 w-4 text-primary" /> Identity, Oscar & Team
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Full name:</span>
                      <span className="font-medium">{mergedOfficer.full_name || "—"}</span>
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Oscar:</span>
                      {canManage ? (
                        <Select value={assignmentDraft.oscar} onValueChange={(oscar) => setAssignmentDraft((draft) => ({ ...draft, oscar }))}>
                          <SelectTrigger className="h-8 w-44 text-xs" aria-label="Oscar"><SelectValue placeholder="Select Oscar" /></SelectTrigger>
                          <SelectContent>{OSCAR_UNITS.map((unit) => <SelectItem key={unit} value={unit}>{unit}</SelectItem>)}</SelectContent>
                        </Select>
                      ) : <span className="font-medium">{normalizeOscarLabel(mergedOfficer.oscar) || "—"}</span>}
                    </div>
                    <div className="flex justify-between items-center gap-2 py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Second Oscar:</span>
                      {canManage ? (
                        <Select value={secondDraft ?? NO_SECOND_OSCAR} onValueChange={setSecondDraft} disabled={secondDraft === null}>
                          <SelectTrigger className="h-8 w-44 text-xs" aria-label="Second Oscar"><SelectValue placeholder="None" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NO_SECOND_OSCAR}>None</SelectItem>
                            {SECOND_OSCAR_SLUGS.filter((slug) => slug !== firstOscarSlug).map((slug) => <SelectItem key={slug} value={slug}>{oscarLabel(slug)}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : <span className="font-medium">{secondOscars.length > 0 ? secondOscars.map((second) => oscarLabel(second.slug)).join(", ") : "—"}</span>}
                    </div>
                    {canManage && !loadingDetails && readFailed("secondOscarFailed") && (
                      <p role="alert" className="text-xs text-destructive">
                        We couldn&apos;t load the second Oscar, so it can&apos;t be changed yet.{" "}
                        <button type="button" className="font-medium underline" disabled={fetchingDetails} onClick={() => { void refetchDetails() }}>Try again</button>
                      </p>
                    )}
                    {canManage && secondOscars.length > 1 && (
                      <p className="text-xs leading-snug text-muted-foreground">
                        Also in {secondOscars.slice(1).map((second) => oscarLabel(second.slug)).join(", ")}. Saving a second Oscar here replaces these.
                      </p>
                    )}
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Team:</span>
                      {canManage ? (
                        <Select value={assignmentDraft.team || "unassigned"} onValueChange={(team) => setAssignmentDraft((draft) => ({ ...draft, team: team === "unassigned" ? "" : team }))}>
                          <SelectTrigger className="h-8 w-44 text-xs" aria-label="Team"><SelectValue placeholder="Select team" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="unassigned">Unassigned</SelectItem>
                            {PROTOCOL_TEAMS.map((team) => <SelectItem key={team.value} value={team.value}>{team.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : <span className="font-medium capitalize">
                        {mergedOfficer.team ? (
                          <>
                            {mergedOfficer.is_team_head ? "★ " : ""}Team {mergedOfficer.team}
                          </>
                        ) : (
                          "Unassigned"
                        )}
                      </span>}
                    </div>
                    {canManage && (
                      <div className="flex justify-end pt-1">
                        <Button size="sm" onClick={saveAssignment} disabled={savingAssignment || !assignmentDraft.oscar || secondDraft === firstOscarSlug || (!secondChanged && assignmentDraft.oscar === (mergedOfficer.oscar || "") && (assignmentDraft.team || "") === (mergedOfficer.team || ""))}>
                          {savingAssignment ? "Saving…" : "Save assignment"}
                        </Button>
                      </div>
                    )}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-muted-foreground">Account role:</span>
                      <Badge variant="secondary" className="text-xs">
                        {formatRole(mergedOfficer.role)}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2">
                      <Phone className="h-4 w-4 text-primary" /> Contact & Connectivity
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Email:</span>
                      <div className="flex items-center gap-1.5 font-medium">
                        <span className="truncate max-w-[150px] sm:max-w-[180px]">{mergedOfficer.email}</span>
                        <Button aria-label="Copy email"
                          size="icon"
                          variant="ghost"
                          className="h-9 w-9 p-0 text-muted-foreground hover:text-foreground"
                          onClick={() => copyToClipboard(mergedOfficer.email, "Email")}
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Phone:</span>
                      <div className="flex items-center gap-1.5 font-medium">
                        <span>{mergedOfficer.phone || "Not provided"}</span>
                        {mergedOfficer.phone && (
                          <Button aria-label="Copy phone number"
                            size="icon"
                            variant="ghost"
                            className="h-9 w-9 p-0 text-muted-foreground hover:text-foreground"
                            onClick={() => copyToClipboard(mergedOfficer.phone!, "Phone")}
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Last seen online:</span>
                      <span className="font-medium flex items-center gap-1.5">
                        <span className={`h-2 w-2 rounded-full ${mergedOfficer.is_online ? "bg-success" : "bg-muted-foreground"}`} />
                        {formattedLastSeen}
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-1">
                      <span className="text-muted-foreground">Account created:</span>
                      <span className="font-medium">{formattedJoinDate}</span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Birthday and address come with the details, so nothing is counted before them. */}
              {!detailsLoaded ? (loadingDetails
                ? <p role="status" className="py-4 text-center text-xs text-muted-foreground">Loading the rest of this profile…</p>
                : retry("We couldn't load the rest of this profile")
              ) : <Card className="border-border/60">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-warning" /> Profile completion
                    </CardTitle>
                    <Badge
                      variant="outline"
                      className={`text-xs font-semibold ${
                        completion.isComplete
                          ? "bg-success/10 text-success border-success/30"
                          : "bg-warning/10 text-warning border-warning/30"
                      }`}
                    >
                      {completion.percent}% complete
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="pt-2">
                  <div className="grid gap-2 sm:grid-cols-2 text-xs">
                    <div className="flex items-center gap-2">
                      {mergedOfficer.photo_url ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-warning shrink-0" />
                      )}
                      <span>Headshot Photo</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {mergedOfficer.full_name ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-warning shrink-0" />
                      )}
                      <span>Full Name</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {mergedOfficer.phone ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-warning shrink-0" />
                      )}
                      <span>Phone Number</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {mergedOfficer.date_of_birth ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-muted-foreground/50 shrink-0" />
                      )}
                      <span>Birthday</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {mergedOfficer.local_government_area?.trim() && mergedOfficer.state?.trim() && mergedOfficer.nearest_bus_stop_landmark?.trim() ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-muted-foreground/50 shrink-0" />
                      )}
                      <span>Home location</span>
                    </div>
                  </div>
                </CardContent>
              </Card>}
            </TabsContent>

            {/* TAB 2: PERSONAL */}
            <TabsContent value="personal" className="space-y-4 mt-0">
              {!detailsLoaded ? (loadingDetails
                ? <p role="status" className="py-8 text-center text-xs text-muted-foreground">Loading personal details…</p>
                : retry("We couldn't load this officer's personal details")
              ) : <>
              <div className="grid gap-4">
                {/* Personal Information */}
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2">
                      <Cake className="h-4 w-4 text-primary" /> Personal details
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Birthday:</span>
                      <span className="font-medium">{birthdayFormatted || "Not specified"}</span>
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">Gender:</span>
                      <span className="font-medium capitalize">{mergedOfficer.gender || "Not specified"}</span>
                    </div>
                    <div className="flex justify-between items-center py-1 border-b border-border/40">
                      <span className="text-muted-foreground">City:</span>
                      <span className="font-medium">{mergedOfficer.city || "Not specified"}</span>
                    </div>
                    <div className="flex justify-between items-start py-1 border-b border-border/40">
                      <span className="text-muted-foreground shrink-0">Local government area:</span>
                      <span className="font-medium text-right ml-2">{mergedOfficer.local_government_area || "Not specified"}</span>
                    </div>
                    <div className="flex justify-between items-start py-1 border-b border-border/40">
                      <span className="text-muted-foreground shrink-0">State:</span>
                      <span className="font-medium text-right ml-2">{mergedOfficer.state || "Not specified"}</span>
                    </div>
                    <div className="flex justify-between items-start py-1">
                      <span className="text-muted-foreground">Nearest bus stop / landmark:</span>
                      <span className="font-medium text-right ml-2">{mergedOfficer.nearest_bus_stop_landmark || "Not specified"}</span>
                    </div>
                    {mergedOfficer.address && (
                      <div className="flex justify-between items-start py-1 border-t border-border/40">
                        <span className="text-muted-foreground shrink-0">Previous address:</span>
                        <span className="font-medium text-right ml-2">{mergedOfficer.address}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>

              </div>

              {/* Bio */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <User className="h-4 w-4 text-primary" /> About this officer
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs">
                  <p className="text-muted-foreground leading-relaxed italic">
                    {mergedOfficer.bio ? `"${mergedOfficer.bio}"` : "No biography provided yet."}
                  </p>
                </CardContent>
              </Card>
              </>}
            </TabsContent>

            {/* TAB 3: TITLES & PROGRAMME ROLES */}
            <TabsContent value="titles" className="space-y-4 mt-0">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-sm font-semibold flex items-center gap-2">
                        <Award className="h-4 w-4 text-primary" /> Title & programme assignments
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Official titles and programme roles assigned to this officer.
                      </CardDescription>
                    </div>
                    {canManage && onAssignTitle && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-xs"
                        onClick={() => {
                          onOpenChange(false)
                          onAssignTitle(mergedOfficer)
                        }}
                      >
                        <Award className="h-3.5 w-3.5" />
                        <span>Manage Titles</span>
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="text-xs">
                  {loadingDetails ? (
                    <div className="py-8 text-center text-muted-foreground">
                      Loading assignments…
                    </div>
                  ) : readFailed("titlesFailed") ? retry("We couldn't load this officer's titles") : titleAssignments.length === 0 ? (
                    <div className="py-8 text-center border border-dashed rounded-lg">
                      <Award className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                      <p className="font-medium text-foreground">No titles held</p>
                      <p className="text-muted-foreground text-xs mt-0.5">
                        Operating under general call sign: {normalizeOscarLabel(mergedOfficer.oscar) || formatRole(mergedOfficer.role)}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {titleAssignments.map((assignment: any) => (
                        <div
                          key={assignment.id}
                          className="flex items-center justify-between p-3 rounded-lg border bg-card hover:bg-muted/40 transition-colors"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-foreground">
                                {assignment.official_titles?.name || "Assigned Role"}
                              </span>
                              {assignment.official_titles?.is_team_lead && (
                                <Badge variant="secondary" className="text-xs bg-warning/10 text-warning">
                                  Team Lead
                                </Badge>
                              )}
                              {assignment.is_active ? (
                                <Badge variant="outline" className="text-xs bg-success/10 text-success border-success/30">
                                  Active
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-xs text-muted-foreground">
                                  Past
                                </Badge>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <span>Programme: {assignment.programs?.name || "None (general title)"}</span>
                              {assignment.programs?.status && (
                                <Badge variant="outline" className="text-xs capitalize">
                                  {assignment.programs.status}
                                </Badge>
                              )}
                            </div>
                          </div>

                          <div className="text-right text-xs text-muted-foreground">
                            <span>
                              {assignment.assigned_at
                                ? formatLagosDate(assignment.assigned_at)
                                : "—"}
                            </span>
                            {assignment.assigned_by_user?.full_name && (
                              <p className="truncate max-w-[120px]">
                                by {assignment.assigned_by_user.full_name}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* TAB 4: DUTY OPERATIONS */}
            <TabsContent value="duties" className="space-y-4 mt-0">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Compass className="h-4 w-4 text-primary" /> Duty Officer (DO) journeys
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Recent journeys this officer was the duty officer for.
                  </CardDescription>
                </CardHeader>
                <CardContent className="text-xs">
                  {loadingDetails ? (
                    <div className="py-8 text-center text-muted-foreground">
                      Loading journeys…
                    </div>
                  ) : readFailed("dutiesFailed") ? retry("We couldn't load this officer's duties") : dutyAssignments.length === 0 ? (
                    <div className="py-8 text-center border border-dashed rounded-lg">
                      <Activity className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                      <p className="font-medium text-foreground">No recent journeys</p>
                      <p className="text-muted-foreground text-xs mt-0.5">
                        This officer has not been a duty officer on a journey yet.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {dutyAssignments.map((duty: any) => {
                        const journey = duty.journeys
                        return (
                          <div
                            key={duty.id}
                            className="p-3 rounded-lg border bg-card hover:bg-muted/40 transition-colors space-y-2"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-foreground">
                                  {journey?.origin || "Origin"} → {journey?.destination || "Destination"}
                                </span>
                                {duty.is_lead && (
                                  <Badge className="text-xs bg-primary text-primary-foreground">
                                    Lead DO
                                  </Badge>
                                )}
                              </div>
                              <Badge
                                variant="outline"
                                className={`text-xs capitalize ${
                                  duty.status === 'acknowledged'
                                    ? 'bg-success/10 text-success border-success/30'
                                    : 'bg-warning/10 text-warning border-warning/30'
                                }`}
                              >
                                {duty.status || "Pending"}
                              </Badge>
                            </div>

                            <div className="flex flex-wrap items-center justify-between text-xs text-muted-foreground gap-2 pt-1 border-t border-border/30">
                              <div>
                                {journey?.papas?.full_name ? (
                                  <span>Papa: <strong className="text-foreground">{journey.papas.title ? `${journey.papas.title} ` : ''}{journey.papas.full_name}</strong></span>
                                ) : (
                                  <span>Papa: not recorded</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Calendar className="h-3 w-3" />
                                <span>
                                  {journey?.scheduled_departure
                                    ? formatLagosDateTime(journey.scheduled_departure)
                                    : "No departure time"}
                                </span>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
