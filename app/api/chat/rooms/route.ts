import { NextResponse } from 'next/server'
import { CHAT_PRIVATE_HEADERS, chatError, getChatCaller } from '@/lib/chat-server'
import { getAccessibleTeamChats } from '@/lib/utils'
import { getChatRoomId, isChatProgramOpen, MUSIC_CHAT_LABEL, MUSIC_CHAT_TEAM, type ChatRoomSummary } from '@/lib/chat-access'
import { getProgramChatAssignments } from '@/lib/chat-program-membership'
import { getAutomaticRoomsForUser, getChatRemovals } from '@/lib/chat-auto-membership'
import { getMusicMinisters, getMusicRoomChoices, musicRoomSupported } from '@/lib/chat-music-room'
import { getOscarChatUnits, leadsAnOscar, oscarChatSupported, oscarLeadsSupported } from '@/lib/chat-oscar-rooms'
import { fetchActiveUnitMemberships } from '@/lib/unit-access'

export async function GET() {
  try {
    const caller = await getChatCaller()
    if ('error' in caller) return caller.error
    const { auth, db, profile, canManageMembers } = caller
    const oscarRooms: ChatRoomSummary[] = []
    // An Oscar's Team Lead and Sub-Team Leads are in every room, as admins are,
    // but manage none of them and can be removed from programme and Papa rooms.
    let oscarLead = false

    // Oscar rooms: executives, admins and Oscar leads see every Oscar; officers
    // see the Oscars they are active members of. A failure here hides Oscar
    // rooms, and the rooms an officer is in only as a lead.
    if (await oscarChatSupported(db)) {
      const [{ units, error: unitError }, mine] = await Promise.all([
        getOscarChatUnits(db),
        fetchActiveUnitMemberships(auth, profile.id),
      ])
      if (unitError || (mine.error && !canManageMembers)) console.error('[chat/rooms] Could not load Oscar rooms:', unitError || mine.error)
      else {
        // The officer's own Oscar comes first, then the rest alphabetically.
        const mySlugs = new Set(mine.memberships.map(row => row.slug))
        oscarLead = !canManageMembers && leadsAnOscar(mine.memberships) && await oscarLeadsSupported(db)
        for (const unit of [...units.filter(unit => mySlugs.has(unit.slug)), ...units.filter(unit => !mySlugs.has(unit.slug))]) {
          if (!canManageMembers && !oscarLead && !mySlugs.has(unit.slug)) continue
          oscarRooms.push({ id: unit.team, kind: 'oscar', label: unit.name, programId: null, papaId: null, team: unit.team })
        }
      }
    }

    const rooms: ChatRoomSummary[] = getAccessibleTeamChats(profile.role, profile.team, profile.has_admin_access || oscarLead).map(team => ({
      id: `team:${team.value}`, kind: 'team', label: team.label,
      programId: null, papaId: null, team: team.value,
    }))
    rooms.push(...oscarRooms)
    const everyRoom = canManageMembers || oscarLead

    let memberships: { program_id: string; papa_id: string | null }[] = []
    const assignedProgramIds = new Set<string>()
    let dutyPapaIds = new Set<string>()
    const dutyProgramIds = new Set<string>()
    let removed: { program_id: string; papa_id: string | null }[] = []
    // The Music Ministers rooms an administrator added this officer to, or removed them from.
    const musicRooms = await musicRoomSupported(db)
    let musicChoices = new Map<string, boolean>()
    if (!canManageMembers) {
      const result = await db.from('chat_room_memberships').select('program_id, papa_id').eq('user_id', profile.id)
      if (result.error) return chatError('Chat access is being updated. Please retry shortly.', 503)
      memberships = result.data ?? []
      const assignments = await getProgramChatAssignments(db, { userId: profile.id })
      if (assignments.error) return chatError('Could not load program chat assignments. Please retry.', 503)
      for (const assignment of assignments.data ?? []) if (assignment.program_id) assignedProgramIds.add(assignment.program_id)
      if (musicRooms) musicChoices = await getMusicRoomChoices(db, profile.id)
      const removals = await getChatRemovals(db, { userId: profile.id })
      if (removals.supported) {
        removed = removals.rows
        // DOs join their Papa's room; available DOs join the program room.
        const automatic = await getAutomaticRoomsForUser(db, profile.id)
        dutyPapaIds = automatic.papaIds
        for (const programId of automatic.programIds) assignedProgramIds.add(programId)
        if (dutyPapaIds.size) {
          const { data: dutyPapas, error: dutyPapaError } = await db.from('papas').select('program_id').in('id', [...dutyPapaIds])
          if (dutyPapaError) return chatError('Could not load Papa chats. Please retry.', 500)
          for (const papa of dutyPapas ?? []) if (papa.program_id) dutyProgramIds.add(papa.program_id)
        }
      }
      for (const [programId, allowed] of musicChoices) if (allowed) dutyProgramIds.add(programId)
      if (!oscarLead && memberships.length === 0 && assignedProgramIds.size === 0 && dutyProgramIds.size === 0) return NextResponse.json({ rooms, canManageMembers }, { headers: CHAT_PRIVATE_HEADERS })
    }

    // Optional archive/delete columns vary between deployed schemas. Filter the
    // complete row, then expose only room IDs and labels in this response.
    let programQuery = db.from('programs').select('*').order('created_at', { ascending: false })
    if (!everyRoom) programQuery = programQuery.in('id', [...new Set([...memberships.map(row => row.program_id), ...assignedProgramIds, ...dutyProgramIds])])
    const { data: programRows, error: programError } = await programQuery
    if (programError) return chatError('Could not load program chats. Please retry.', 500)
    const programs = (programRows ?? []).filter(isChatProgramOpen) as { id: string; name: string; status: string }[]
    // The programme that is running stands before those still being planned.
    const running = (program: { status: string | null }) => (program.status ?? '').trim().toLowerCase() === 'active'
    // Of several running, the default programme (set on the Programmes page) stands first.
    // No default, or the read fails: the order is as it was.
    const { data: defaultRow } = await db.from('default_programme').select('program_id').maybeSingle()
    const defaultProgramId = (defaultRow as { program_id?: string | null } | null)?.program_id ?? null
    const rank = (program: { id: string; status: string | null }) => running(program) ? (program.id === defaultProgramId ? 0 : 1) : 2
    programs.sort((a, b) => rank(a) - rank(b))
    const programIds = programs.map(program => program.id)
    const allowedPapaIds = [...memberships.flatMap(row => row.papa_id ? [row.papa_id] : []), ...dutyPapaIds]
    const isRemoved = (programId: string, papaId: string | null) => removed.some(row => row.program_id === programId && row.papa_id === papaId)
    let papas: { id: string; full_name: string; title: string | null; program_id: string; profile_photo_url: string | null }[] = []
    if (programIds.length && (everyRoom || allowedPapaIds.length)) {
      let papaQuery = db.from('papas').select('id, full_name, title, program_id, is_deleted, profile_photo_url').in('program_id', programIds).order('full_name')
      if (!everyRoom) papaQuery = papaQuery.in('id', allowedPapaIds)
      const result = await papaQuery
      if (result.error) return chatError('Could not load Papa chats. Please retry.', 500)
      papas = (result.data ?? []).filter((papa: { is_deleted?: boolean | null }) => papa.is_deleted !== true)
    }
    // A music minister has no room of his own: his programme has one Music
    // Ministers room for them all, joined by the duty officers of any of them.
    const musicMinisters = musicRooms ? await getMusicMinisters(db, programIds) : []
    const musicMinisterIds = new Set(musicMinisters.map(papa => papa.id))
    const inMusicRoom = (programId: string) => musicMinisters.some(papa => papa.program_id === programId
      && (canManageMembers || (musicChoices.get(programId) ?? (oscarLead || dutyPapaIds.has(papa.id)))))
    for (const program of programs) {
      const programMember = oscarLead || assignedProgramIds.has(program.id)
        || memberships.some(row => row.program_id === program.id && row.papa_id === null)
      if (canManageMembers || (programMember && !isRemoved(program.id, null))) {
        const scope = { programId: program.id, papaId: null, team: null }
        rooms.push({ ...scope, id: getChatRoomId(scope), kind: 'program', label: program.name, programName: program.name })
      }
      if (inMusicRoom(program.id)) {
        const scope = { programId: program.id, papaId: null, team: MUSIC_CHAT_TEAM }
        rooms.push({ ...scope, id: getChatRoomId(scope), kind: 'music', label: MUSIC_CHAT_LABEL, programName: program.name })
      }
      for (const papa of papas.filter(row => row.program_id === program.id && !musicMinisterIds.has(row.id))) {
        if (!canManageMembers && (isRemoved(program.id, papa.id)
          || (!oscarLead && !dutyPapaIds.has(papa.id) && !memberships.some(row => row.program_id === program.id && row.papa_id === papa.id)))) continue
        const scope = { programId: program.id, papaId: papa.id, team: null }
        rooms.push({ ...scope, id: getChatRoomId(scope), kind: 'papa', label: [papa.title, papa.full_name].filter(Boolean).join(' '), programName: program.name, photoUrl: papa.profile_photo_url || null })
      }
    }
    return NextResponse.json({ rooms, canManageMembers }, { headers: CHAT_PRIVATE_HEADERS })
  } catch (error) {
    console.error('[chat/rooms] Could not load rooms:', error)
    return chatError('Could not load chats. Please retry.', 500)
  }
}
