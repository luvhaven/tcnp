// Answers for the database functions the app calls, computed from the fixture
// tables where a page depends on them agreeing. An unknown function answers
// null and is logged as a gap.
const ADMIN_ROLES = new Set(['super_admin', 'dev_admin', 'admin', 'captain', 'vice_captain', 'head_of_command', 'head_of_operations', 'command', 'hod', 'hop'])
const BROADCASTS = new Set(['Blue Cocktail', 'Red Cocktail', 'Re-order', 'Broken Arrow', 'Vanguard', 'Arrived'])
const LIVE = new Set(['first_course', 'cocktail', 'chapman', 'dessert', 'broken_arrow', 'in_progress', 'active'])
const minutesFrom = (iso, now = Date.now()) => (Date.parse(iso) - now) / 60_000

/** What an officer may see. The service client (no user) sees everything. */
export function access(T, ctx) {
  if (!ctx.userId) return { service: true, admin: true, superAdmin: true, slugs: new Set(), user: null, level: () => 'head' }
  const user = T.users.find(row => row.id === ctx.userId) ?? null
  const mine = T.unit_memberships.filter(row => row.user_id === ctx.userId && row.status === 'active')
  const slugOf = id => T.units.find(row => row.id === id)?.slug
  const level = slug => mine.find(row => slugOf(row.unit_id) === slug)?.access_level ?? null
  return { service: false, admin: ADMIN_ROLES.has(user?.role) || user?.has_admin_access === true, superAdmin: user?.role === 'super_admin', slugs: new Set(mine.map(row => slugOf(row.unit_id))), user, level }
}

export function createRpcs() {
  const user = (T, id) => T.users.find(row => row.id === id)
  const byNewest = key => (a, b) => Date.parse(b[key]) - Date.parse(a[key])
  const onProgramme = (T, userId, programId) => T.title_assignments.some(row => row.is_active && row.user_id === userId && row.program_id === programId)
  const manages = (who, slug) => who.admin || ['head', 'sub_lead'].includes(who.level(slug))
  const audience = (T, meeting) => T.users.filter(row => row.is_active && (meeting.audience_kind === 'general'
    || (meeting.audience_kind === 'team' && row.team === meeting.audience_value)
    || (meeting.audience_kind === 'oscar' && T.unit_memberships.some(m => m.user_id === row.id && m.unit_id === T.units.find(unit => unit.slug === meeting.audience_value)?.id))))
  const counts = (T, meeting) => {
    const rows = T.meeting_attendance.filter(row => row.meeting_id === meeting.id)
    const of = status => rows.filter(row => row.status === status).length
    const expected = audience(T, meeting).length
    return { expected, present: of('present'), late: of('late'), joined: of('joined'), excused: of('excused'), absent: meeting.status === 'closed' ? Math.max(0, expected - rows.length) : 0 }
  }
  const audienceLabel = (T, meeting) => meeting.audience_kind === 'general' ? 'All officers' : meeting.audience_kind === 'team'
    ? `Team ${meeting.audience_value[0].toUpperCase()}${meeting.audience_value.slice(1)}` : T.units.find(unit => unit.slug === meeting.audience_value)?.name ?? meeting.audience_value

  function health(T, journeyId) {
    const events = T.journey_events.filter(row => row.journey_id === journeyId).sort(byNewest('created_at'))
    const last = events[0], broadcast = last && BROADCASTS.has(last.event_type) ? last : null
    return { journey_id: journeyId, last_report_at: last?.created_at ?? null, last_report_label: last?.event_type ?? null, last_report_by: last ? user(T, last.triggered_by)?.full_name ?? null : null, broadcast_code: broadcast?.event_type ?? null, broadcast_note: broadcast?.description ?? null, broadcast_at: broadcast?.created_at ?? null }
  }
  function emergency(T, journeyId) {
    const incident = T.incidents.find(row => row.journey_id === journeyId && row.type === 'BROKEN ARROW' && row.status !== 'resolved')
    return incident ? { incident_id: incident.id, opened_at: incident.created_at, acknowledged_at: incident.acknowledged_at, acknowledged_by: user(T, incident.acknowledged_by)?.full_name ?? null } : null
  }
  const locations = T => T.user_locations.map(row => {
    const officer = user(T, row.user_id)
    const duty = T.journeys.find(j => LIVE.has(j.status) && j.assigned_duty_officer_id === row.user_id)
    return { user_id: row.user_id, full_name: officer?.full_name, oscar: officer?.oscar, role: officer?.role, latitude: row.latitude, longitude: row.longitude, accuracy: row.accuracy, speed: row.speed, heading: row.heading, battery_level: row.battery_level, updated_at: row.updated_at, age_seconds: Math.round((Date.now() - Date.parse(row.updated_at)) / 1000), journey_id: duty?.id ?? null, journey_status: duty?.status ?? null, papa_name: duty ? T.papas.find(p => p.id === duty.papa_id)?.full_name ?? null : null }
  })
  const unitTeam = (T, slug, programId) => {
    const unit = T.units.find(row => row.slug === slug)
    return T.unit_memberships.filter(row => row.unit_id === unit?.id && row.status === 'active').map(row => {
      const officer = user(T, row.user_id)
      const grant = T.unit_programme_grants.find(g => g.unit_id === unit.id && g.program_id === programId && g.user_id === row.user_id && !g.revoked_at)
      const floor = slug === 'november_den' && T.den_floor_grants.some(g => g.program_id === programId && g.user_id === row.user_id)
      const on = onProgramme(T, row.user_id, programId)
      return { user_id: row.user_id, full_name: officer?.full_name, photo_url: officer?.photo_url ?? null, access_level: row.access_level, on_programme: on, granted: Boolean(grant) || floor, grant_id: grant?.id ?? null, can_work: on && (['head', 'sub_lead'].includes(row.access_level) || Boolean(grant) || floor) }
    }).sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
  }
  const denTasks = (T, programId) => {
    const unit = T.units.find(row => row.slug === 'november_den')
    const projects = T.unit_projects.filter(row => row.unit_id === unit.id && (!programId || row.program_id === programId)).map(row => row.id)
    return T.unit_tasks.filter(row => projects.includes(row.project_id))
  }
  const overdue = row => row.status !== 'done' && row.due_at && minutesFrom(row.due_at) < 0
  const denSummary = (T, id) => {
    const guests = T.papas.filter(row => row.program_id === id && !row.is_deleted), menus = T.program_menus.filter(row => row.program_id === id)
    const tasks = denTasks(T, id), lists = T.den_checklists.filter(row => row.program_id === id).map(row => row.id), items = T.den_checklist_items.filter(row => lists.includes(row.checklist_id))
    const shifts = T.den_shifts.filter(row => row.program_id === id), members = shift => T.den_shift_members.filter(row => row.shift_id === shift.id)
    const plan = T.den_operations.find(row => row.program_id === id)
    return {
      guests: guests.length, guests_profiled: guests.filter(row => row.food_preferences || row.dietary_restrictions).length,
      entourage: T.papa_entourage_members.filter(row => guests.some(g => g.id === row.papa_id)).length,
      team_on_programme: unitTeam(T, 'november_den', id).filter(row => row.on_programme).length, floor_access: T.den_floor_grants.filter(row => row.program_id === id).length,
      pending_additions: T.program_addition_requests.filter(row => row.program_id === id && row.unit_slug === 'november_den' && row.status === 'pending').length,
      locations: T.nests.filter(row => row.program_id === id && row.facility_type === 'den').length || (id === T.programs[0].id ? 2 : 0), menus: menus.length, menus_with_vendor: menus.filter(row => row.vendor_id).length,
      tasks: tasks.length, tasks_done: tasks.filter(row => row.status === 'done').length, tasks_overdue: tasks.filter(overdue).length, checklist_items: items.length, checklist_items_done: items.filter(row => row.done_at).length,
      shifts: shifts.length, shifts_covered: shifts.filter(row => members(row).length >= row.officers_needed).length, shifts_attended: shifts.filter(row => members(row).some(m => m.checked_in_at)).length,
      spend: T.vendor_engagements.filter(row => row.program_id === id).reduce((sum, row) => sum + Number(row.cost ?? row.amount ?? 0), 0),
      plan: plan ? { id: plan.id, status: plan.status, expected_guests: plan.expected_guests, service_notes: plan.service_notes ?? null, budget: plan.budget ?? null, updated_at: plan.updated_at } : null,
    }
  }
  const outstanding = T => T.programs.filter(row => row.status === 'completed' || Date.parse(row.end_date) < Date.now() - 86_400_000).filter(row => !T.den_reports.some(r => r.program_id === row.id && r.status === 'submitted' && r.report_type === 'post_operation'))
    .map(row => ({ program_id: row.id, program_name: row.name, end_date: row.end_date, has_draft: false }))
  const ratings = (rows, value, key = 'rating') => {
    const list = rows.filter(value).map(row => row[key]); return { ratings: list.length, average: list.length ? Number((list.reduce((a, b) => a + b, 0) / list.length).toFixed(1)) : null }
  }
  const slugArg = args => args.unit_slug ?? args.target_slug ?? args.slug ?? args.p_unit_slug
  const programArg = args => args.target_program ?? args.p_program_id ?? args.target_program_id ?? args.program_id

  const yes = () => true
  const nothing = () => null
  const rpcs = {
    // Access
    is_unit_member: (T, args, who) => who.admin || who.slugs.has(slugArg(args)),
    can_manage_unit: (T, args, who) => manages(who, slugArg(args)),
    can_work_unit_programme: (T, args, who) => who.admin || unitTeam(T, slugArg(args), programArg(args)).some(row => row.user_id === who.user?.id && row.can_work),
    is_program_active_officer: (T, args, who) => onProgramme(T, args.target_user ?? who.user?.id, programArg(args)),
    is_programme_head: (T, args, who) => who.admin, is_journey_programme_head: (T, args, who) => who.admin,
    is_tango_programme_lead: (T, args, who) => manages(who, 'tango'), is_tango_programme_member: (T, args, who) => who.admin || who.slugs.has('tango'),
    can_access_chat_room: yes, can_access_chat_message: yes, is_chat_oscar_unit: yes,
    rate_limit_hit: () => ({ allowed: true, remaining: 100, retry_after: 0 }),
    test_scope: () => 'live',
    my_platform_state: (T, args, who) => ({ is_super_admin: who.superAdmin, alerts_muted: false, test_participant: false, officer_notifications_enabled: true, officer_notifications_resume_at: null, test_mode: false }),
    platform_controls_overview: () => ({ officer_notifications_enabled: true, officer_notifications_resume_at: null, officer_notifications_changed_at: null, test_mode: false, participants: [], test_records: { programmes: 0, papas: 0, cheetahs: 0, drivers: 0, venues: 0, journeys: 0, requests: 0 } }),
    get_device_push_config: nothing, location_sharing_is_enabled: () => false,

    // Journeys and tracking
    journey_report_health: (T, args) => (args.p_journey_ids ?? []).map(id => health(T, id)),
    journey_emergency_status: (T, args) => emergency(T, args.p_journey_id),
    ops_monitor_snapshot: T => {
      const rows = T.journeys.filter(row => !row.is_deleted && !['completed', 'cancelled'].includes(row.status) && minutesFrom(row.etd) < 1440)
      return {
        at: new Date().toISOString(), truncated: false,
        journeys: rows.map(row => {
          const papa = T.papas.find(p => p.id === row.papa_id), car = T.cheetahs.find(c => c.id === row.assigned_cheetah_id), lead = user(T, row.assigned_duty_officer_id), h = health(T, row.id)
          return {
            ...Object.fromEntries(['id', 'program_id', 'papa_id', 'assigned_cheetah_id', 'assigned_duty_officer_id', 'status', 'current_call_sign', 'eta', 'etd', 'status_updated_at', 'do_return_destination', 'do_travel_city', 'do_travel_started_at', 'do_travel_arrived_at', 'created_at', 'origin', 'destination'].map(key => [key, row[key] ?? null])),
            papas: papa ? { full_name: papa.full_name, title: papa.title, flight_number: papa.flight_number ?? null, flight_departure_time: papa.flight_departure_time ?? null, flight_arrival_time: papa.flight_arrival_time ?? null } : null,
            cheetahs: car ? { call_sign: car.call_sign, registration_number: car.registration_number } : null, assigned_do: lead ? { full_name: lead.full_name, oscar: lead.oscar } : null,
            duty_officers: T.journey_duty_officers.filter(d => d.journey_id === row.id).map(d => ({ user_id: d.user_id, is_lead: d.is_lead, status: d.status, users: { full_name: user(T, d.user_id)?.full_name, oscar: user(T, d.user_id)?.oscar } })),
            last_report: h.last_report_at ? { at: h.last_report_at, label: h.last_report_label, by: h.last_report_by } : null,
            broadcast: h.broadcast_code ? { code: h.broadcast_code, note: h.broadcast_note, at: h.broadcast_at } : null, emergency: emergency(T, row.id),
          }
        }),
      }
    },
    live_tracking_snapshot: T => ({ at: new Date().toISOString(), locations: locations(T) }),
    get_active_user_locations: T => locations(T),
    acknowledge_journey_emergency: (T, args, who) => {
      const incident = T.incidents.find(row => row.journey_id === args.p_journey_id && row.type === 'BROKEN ARROW')
      if (incident) Object.assign(incident, { acknowledged_at: new Date().toISOString(), acknowledged_by: who.user?.id ?? null })
      return emergency(T, args.p_journey_id)
    },
    report_journey_call_sign: (T, args) => ({ report_id: args.p_report_id, journey_id: args.p_journey_id, applied: true, duplicate: false, received_at: new Date().toISOString() }),
    record_journey_sitrep: (T, args) => ({ report_id: args.p_report_id, journey_id: args.p_journey_id, reported_at: new Date().toISOString(), received_at: new Date().toISOString(), duplicate: false }),
    alpha_arrival_board: (T, args) => T.papas.filter(row => row.program_id === programArg(args) && row.flight_number).map(row => {
      const timeline = T.alpha_arrival_timelines.find(t => t.papa_id === row.id), eta = timeline?.eta_override ?? row.flight_arrival_time ?? null
      const items = timeline ? T.alpha_arrival_timeline_items.filter(i => i.timeline_id === timeline.id) : [], due = item => Date.parse(eta) + item.offset_minutes * 60_000, open = items.filter(i => !i.done_at)
      return { papa_id: row.id, title: row.title, full_name: row.full_name, arrival_city: row.arrival_city ?? 'Lagos', flight_number: row.flight_number, eta, eta_source: eta ? 'papa' : null, timeline_id: timeline?.id ?? null, items_total: items.length, items_done: items.length - open.length, items_overdue: eta ? open.filter(i => due(i) < Date.now()).length : 0, next_due_at: eta && open.length ? new Date(Math.min(...open.map(due))).toISOString() : null }
    }),

    // Chat
    get_unread_chat_rooms: (T, args, who) => {
      const rooms = new Map()
      for (const row of T.chat_messages.filter(m => m.sender_id !== who.user?.id && !m.deleted_at && (!m.team?.startsWith('oscar:') || who.admin || who.slugs.has(m.team.slice(6))) && (!m.team || m.team.includes(':') || m.team === 'music_ministers' || m.team === who.user?.team || who.admin))) {
        if (T.chat_message_reads.some(r => r.message_id === row.id && r.user_id === who.user?.id)) continue
        const key = [row.program_id, row.papa_id, row.team].join('|'), room = rooms.get(key) ?? { program_id: row.program_id, papa_id: row.papa_id, team: row.team, unread: 0, mentions: 0 }
        room.unread++; if (row.mentions?.includes(who.user?.id)) room.mentions++
        rooms.set(key, room)
      }
      return [...rooms.values()]
    },
    get_unread_message_count: (T, args, who) => rpcs.get_unread_chat_rooms(T, args, who).reduce((sum, room) => sum + room.unread, 0),
    get_chat_message_reads: (T, args) => T.chat_message_reads.filter(row => (args.message_ids ?? args.p_message_ids ?? []).includes(row.message_id)).map(({ message_id, user_id }) => ({ message_id, user_id })),

    // Meetings
    my_meetings: (T, args, who) => ({
      meetings: T.meetings.filter(row => who.admin || audience(T, row).some(a => a.id === who.user?.id)).map(row => {
        const mine = T.meeting_attendance.find(a => a.meeting_id === row.id && a.user_id === who.user?.id), canOrganise = who.admin || (row.audience_kind === 'oscar' && manages(who, row.audience_value))
        return { ...Object.fromEntries(['id', 'title', 'audience_kind', 'audience_value', 'mode', 'platform', 'join_url', 'venue', 'starts_at', 'ends_at', 'status', 'notes', 'closed_at'].map(key => [key, row[key]])), audience_label: audienceLabel(T, row), can_organise: canOrganise, expected: audience(T, row).some(a => a.id === who.user?.id), my_attendance: mine ? { status: mine.status, channel: mine.channel, method: mine.method, checked_in_at: mine.checked_in_at } : null, counts: canOrganise ? counts(T, row) : null }
      }),
      organise: { general: who.admin, teams: who.admin ? ['strength', 'swift', 'wisdom'] : [], units: T.units.filter(row => manages(who, row.slug)).map(row => ({ slug: row.slug, name: row.name })) },
    }),
    my_meeting_attendance_summary: (T, args) => ({ days: args.p_days ?? args.days ?? 90, expected: 9, attended: 7, late: 1, excused: 1, unconfirmed: 0 }),
    meeting_register: (T, args) => {
      const row = T.meetings.find(m => m.id === (args.p_meeting_id ?? args.target_meeting ?? args.meeting_id))
      return row ? {
        meeting: { ...row, audience_label: audienceLabel(T, row), can_organise: true }, counts: counts(T, row),
        officers: audience(T, row).map(o => ({ user_id: o.id, full_name: o.full_name, team: o.team, oscar: o.oscar, photo_url: o.photo_url, expected: true, attendance: T.meeting_attendance.find(a => a.meeting_id === row.id && a.user_id === o.id) ?? null })),
      } : null
    },

    // Den and units
    oscar_team: (T, args, who) => unitTeam(T, slugArg(args)).map(({ user_id, full_name, photo_url, access_level }) => ({ user_id, full_name, photo_url, access_level, set_by_leadership: access_level === 'sub_lead', can_change: access_level !== 'head' && user_id !== who.user?.id && (who.admin || (who.level(slugArg(args)) === 'head' && access_level !== 'sub_lead')) })),
    unit_programme_team: (T, args) => unitTeam(T, slugArg(args), programArg(args)),
    den_programme_team: (T, args) => unitTeam(T, 'november_den', programArg(args)).map(({ user_id, full_name, photo_url, access_level, on_programme }) => ({ user_id, full_name, photo_url, access_level, on_programme })),
    den_programme_summary: (T, args) => denSummary(T, programArg(args)),
    den_floor_candidates: (T, args) => unitTeam(T, 'november_den', programArg(args)).map(row => ({ user_id: row.user_id, accepted_availability: T.mission_responses.some(r => r.user_id === row.user_id && r.response === 'yes'), on_officers_list: row.on_programme, pending_approval: T.program_addition_requests.some(r => r.user_id === row.user_id && r.status === 'pending'), granted: row.granted })),
    den_attendance: T => unitTeam(T, 'november_den').map(row => {
      const past = T.den_shift_members.filter(m => m.user_id === row.user_id && minutesFrom(T.den_shifts.find(s => s.id === m.shift_id).starts_at) < 0)
      return { user_id: row.user_id, shifts_past: past.length + 3, attended: past.filter(m => m.checked_in_at).length + 3 }
    }),
    den_guest_profiles: (T, args) => T.papas.filter(row => row.program_id === programArg(args) && !row.is_deleted).map(row => ({ ...Object.fromEntries(['id', 'title', 'full_name', 'organization', 'position', 'profile_photo_url', 'dietary_restrictions', 'food_preferences', 'special_requirements', 'water_temperature', 'arrival_date', 'departure_date'].map(key => [key, row[key] ?? null])), entourage: T.papa_entourage_members.filter(e => e.papa_id === row.id).map(e => ({ id: e.id, full_name: e.full_name, role: e.role ?? e.member_type })), is_first_time: row.is_first_time ?? false, past_invites_count: row.past_invites_count ?? 0, note_count: T.den_guest_notes.filter(n => n.papa_id === row.id).length })),
    den_guest_history: () => [], den_guest_earlier_records: () => [], den_outstanding_reports: outstanding,
    den_programmes_with_setup: T => T.programs.filter(row => T.den_shifts.some(s => s.program_id === row.id)).map(row => ({ program_id: row.id, program_name: row.name, start_date: row.start_date, tasks: denTasks(T, row.id).length, checklists: T.den_checklists.filter(c => c.program_id === row.id).length, shifts: T.den_shifts.filter(s => s.program_id === row.id).length })),
    den_analytics: T => {
      const tasks = denTasks(T), stock = T.den_inventory_items
      return {
        generated_at: new Date().toISOString(),
        operational: { programmes_active: 1, programmes_completed: 1, open_tasks: tasks.filter(row => row.status !== 'done').length, overdue_tasks: tasks.filter(overdue).length, tasks_done: tasks.filter(row => row.status === 'done').length, programmes: T.programs.map(row => ({ id: row.id, name: row.name, start_date: row.start_date, end_date: row.end_date, plan_status: T.den_operations.find(o => o.program_id === row.id)?.status ?? null, summary: denSummary(T, row.id) })) },
        team: { members: unitTeam(T, 'november_den').length, participating: 3, officers: unitTeam(T, 'november_den').map(row => { const mine = tasks.filter(t => t.assigned_to === row.user_id || t.assignee_id === row.user_id); return { user_id: row.user_id, full_name: row.full_name, access_level: row.access_level, tasks_assigned: mine.length, tasks_done: mine.filter(t => t.status === 'done').length, tasks_overdue: mine.filter(overdue).length, shifts: T.den_shift_members.filter(m => m.user_id === row.user_id).length, programmes: 1 } }) },
        inventory: { items: stock.length, out_of_stock: stock.filter(row => row.quantity === 0).length, low_stock: stock.filter(row => row.quantity > 0 && row.quantity <= row.reorder_level).length, reorder: stock.filter(row => row.quantity <= row.reorder_level).map(({ id, name, unit, quantity, reorder_level }) => ({ id, name, unit, quantity, reorder_level })), weekly_usage: [22, 31, 18, 44, 39, 27, 58, 63].map((used, i) => ({ week_start: new Date(Date.now() - (7 - i) * 7 * 86_400_000).toISOString().slice(0, 10), used })), top_used: stock.slice(0, 4).map((row, i) => ({ name: row.name, unit: row.unit, used: 180 - i * 42 })) },
        reporting: { programmes_reported: 1, field_reports: 1, lessons_logged: 2, repository_items: T.den_repository_items.length, outstanding: outstanding(T) },
      }
    },
    vendor_summaries: T => T.vendors.map(row => { const r = ratings(T.vendor_ratings, x => x.vendor_id === row.id); return { vendor_id: row.id, average_rating: r.average, rating_count: r.ratings, engagement_count: T.vendor_engagements.filter(e => e.vendor_id === row.id).length, menu_count: T.program_menus.filter(m => m.vendor_id === row.id).length, last_used: T.programs[0].start_date } }),
    vendor_rating_summary: T => T.vendors.map(row => ({ vendor_id: row.id, ...ratings(T.vendor_feedback, x => x.vendor_id === row.id) })),
    unit_rating_summary: T => T.units.map(row => ({ unit_id: row.id, ...ratings(T.unit_ratings, x => x.unit_id === row.id) })),
    award_results: (T, args) => Object.entries(T.award_votes.filter(row => !args.target_category || row.category_id === args.target_category).reduce((all, row) => ({ ...all, [row.nominee_user_id]: (all[row.nominee_user_id] ?? 0) + 1 }), {})).map(([nominee_user_id, votes]) => ({ nominee_user_id, votes })),
    award_turnout: T => new Set(T.award_votes.map(row => row.voter_id ?? row.voter_user_id)).size,

    // People
    tango_driver_roster: T => T.tango_drivers.map(row => {
      const licence = T.tango_driver_licences.find(l => l.driver_id === row.id), expires = licence?.expires_on ?? licence?.licence_expires_on ?? null, days = expires ? minutesFrom(expires) / 1440 : null
      return { ...Object.fromEntries(['id', 'full_name', 'phone', 'alt_phone', 'partner_id', 'engagement_type', 'status', 'notes', 'updated_at'].map(key => [key, row[key] ?? null])), licence_class: licence?.licence_class ?? 'B', licence_expires_on: expires, licence_state: days == null ? 'missing' : days < 0 ? 'expired' : days < 30 ? 'expiring' : 'valid', licence_verified: Boolean(licence?.verified_at ?? licence?.is_verified) }
    }),
    get_welfare_directory_safe: T => T.users.filter(row => row.is_active).map(row => ({ ...Object.fromEntries(['id', 'full_name', 'email', 'phone', 'photo_url', 'oscar', 'role', 'team', 'is_active'].map(key => [key, row[key]])), birth_day: Number(row.date_of_birth.slice(8, 10)), birth_month: Number(row.date_of_birth.slice(5, 7)) })),
    get_today_birthdays: T => T.users.filter(row => row.is_active && row.date_of_birth?.slice(5) === new Date(Date.now() + 3_600_000).toISOString().slice(5, 10)).map(row => ({ id: row.id, user_id: row.id, full_name: row.full_name, photo_url: row.photo_url, oscar: row.oscar, team: row.team })),
    get_my_training_evaluations: (T, args, who) => T.training_evaluations.filter(row => row.user_id === who.user?.id),
    get_mission_audience_gaps: () => [{ recipients: 30, no_gender: 0 }],
  }
  // Actions a screenshot never needs: accepted, with nothing changed.
  for (const name of ['mark_chat_messages_read', 'mark_chat_room_read', 'record_training_watch', 'upsert_user_location', 'set_location_sharing', 'notify_location_offline', 'claim_notification_push', 'settle_notification_push', 'complete_do_journey', 'start_do_return', 'record_do_travel', 'undo_journey_report', 'replace_journey_duty_officers', 'alpha_start_arrival_timeline', 'alpha_tick_timeline_item', 'assign_title', 'broadcast_training_schedule', 'compliance_acknowledge_inspection', 'decide_signup', 'den_copy_programme_setup', 'den_ensure_programme_project', 'den_record_stock', 'den_set_my_task_status', 'den_shift_attendance', 'den_start_checklist', 'den_tick_checklist_item', 'edit_room_chat_message', 'export_program_data', 'ingest_device_location', 'issue_location_device_token', 'revoke_location_device_tokens', 'revoke_user_sessions', 'send_mission_availability_request', 'add_mission_request_recipients', 'set_officer_notifications', 'set_test_mode', 'submit_training_evaluation_reflection', 'unit_ensure_programme_project', 'unit_set_my_task_status', 'unit_set_programme_grant', 'create_meeting', 'update_meeting', 'cancel_meeting', 'close_meeting', 'check_in_to_meeting', 'record_meeting_join', 'mark_meeting_attendance', 'confirm_meeting_joined']) rpcs[name] ??= nothing
  return rpcs
}
