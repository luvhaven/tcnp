'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isConnected, subscribeConnection } from '@/lib/connection'
import { createClient } from '@/lib/supabase/client'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { uniqueTopic } from '@/lib/realtime/topic'
import { listenForChatFeed } from '@/lib/realtime/chat-feed'
import { listenForChatInserts } from '@/lib/realtime/chat-inserts'
import { chatCursorFilter, chatIds, compareChatMessages, conversationKey, matchesConversation, refreshedHistory, roomSearchParams, withReaction, type ConversationScope } from '@/lib/chat-conversation'
import { getChatRoomId, type ChatRoomMember, type ChatRoomMembersResponse } from '@/lib/chat-access'
import { announceChatRoomRead, chatUnreadRoomsSettled, restoreChatUnread } from '@/hooks/useChatUnreadRooms'
import { CHAT_PAGE_SIZE as PAGE_SIZE, SELECT_MESSAGE, chatHistoryKey, holdChatHistory, inChatRoom, normalizeMessage, readNewestMessages, type WireMessage } from '@/lib/chat-history'
import { chatPinsKey, type ChatPin } from '@/lib/chat-pins'
import type { ChatDocument } from '@/lib/chat-documents'
import type { Reaction } from '@/components/chat/MessageBubble'

type ReactionRow = { message_id: string; user_id: string; emoji: string }
type RoomReactions = Record<string, Reaction[]>
export type OutgoingChatMessage = {
  id: string; content: string; mentions: string[]; isPrivate: boolean; replyId: string | null
  /** Already uploaded (lib/chat-photos). */
  photo?: { path: string; width: number; height: number }
  /** Already uploaded and checked (lib/chat-documents). */
  documents?: ChatDocument[]
}
export class ChatRoomError extends Error {
  constructor(message: string, public status: number) { super(message); this.name = 'ChatRoomError' }
}

/** A message that got no answer by now is checked for, and offered for another try. */
const SEND_WITHIN_MS = 20_000
const MEMBERS_WITHIN_MS = 15_000

export async function getChatRoomMembers(scope: ConversationScope, signal?: AbortSignal): Promise<ChatRoomMembersResponse> {
  const limit = AbortSignal.timeout(MEMBERS_WITHIN_MS)
  const response = await fetch(`/api/chat/room-members?${roomSearchParams(scope)}`, { signal: signal ? AbortSignal.any([signal, limit]) : limit, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new ChatRoomError(body.error || 'This conversation is unavailable.', response.status)
  }
  // An answer cut off half-way is a failure, never an empty member list.
  return response.json()
}

/**
 * True when a realtime UPDATE row differs from the message we hold only in its
 * read receipts. Any other difference (or a column we cannot compare) returns
 * false, and the caller re-reads the row as before.
 */
function onlyReadReceiptChanged(current: Record<string, any>, next: Record<string, any>): boolean {
  const sameIds = (a: unknown, b: unknown) => JSON.stringify(chatIds(a)) === JSON.stringify(chatIds(b))
  for (const key of Object.keys(next)) {
    if (key === 'read_by' || key === 'updated_at') continue
    if (!(key in current)) return false
    const before = current[key], after = next[key]
    if (key === 'mentions') { if (!sameIds(before, after)) return false; continue }
    if (before === after || (before == null && after == null)) continue
    if (typeof before === 'string' && typeof after === 'string') {
      const a = Date.parse(before), b = Date.parse(after)
      if (!Number.isNaN(a) && a === b && /^\d{4}-\d{2}-\d{2}[T ]/.test(before) && /^\d{4}-\d{2}-\d{2}[T ]/.test(after)) continue
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) return false
  }
  return !sameIds(current.read_by, next.read_by)
}
const NO_REACTIONS: RoomReactions = {}
const NO_MESSAGES: WireMessage[] = []
// Read receipts live in chat_message_reads (not sent live to the room); the
// ticks on screen are refreshed this often while the room is open.
const READS_REFRESH_MS = 20_000
const READS_BATCH = 200
// The API cuts every answer at this many rows without saying so, and who read
// what comes as one row per reader per message.
const READS_ROWS = 1000
// Hints that arrive together are read in one request.
const HINT_BATCH_MS = 50
// The most messages read again in one go when the signal comes back.
const REFRESH_LIMIT = 200
// Back online but the live connection has not returned: read without it after this long.
const RECOVER_FALLBACK_MS = 4_000
// How far back a linked message is looked for before the officer is asked.
const LINK_PAGES = 4
/** What one page of earlier messages brought, and whether older ones remain. */
type EarlierPage = { ids: string[]; more: boolean }

/** Union of two id lists; returns the first list unchanged when nothing is new. */
function mergeIds(current: string[], extra: string[]): string[] {
  if (!extra.length) return current
  const seen = new Set(current)
  const added = extra.filter(id => !seen.has(id) && seen.add(id))
  return added.length ? [...current, ...added] : current
}

export function useChatConversation(scope: ConversationScope) {
  const { programId, papaId, team } = scope
  const roomKey = conversationKey(scope)
  const supabase = useMemo(() => createClient(), [])
  const queryClient = useQueryClient()
  const { data: me, isLoading: userLoading } = useCurrentUser()
  const [messages, setMessages] = useState<WireMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'reconnecting' | 'offline'>('connecting')
  const messagesRef = useRef<WireMessage[]>([])
  const mountedRef = useRef(true)
  const pageLock = useRef(false)
  const lastPage = useRef<{ page: Promise<EarlierPage | null>; generation: number } | null>(null)
  const actionLock = useRef(false)
  /** Reactions on their way to the server, and whether each is being put on or taken off. */
  const reactionsOnTheWay = useRef(new Map<string, { id: string; emoji: string; on: boolean }>())
  const cursorRef = useRef<{ created_at: string; id: string } | null>(null)
  const historyGeneration = useRef(0)
  const meId = me?.id
  // Whose conversation is held in `messages`, once it has been read.
  const heldFor = useRef<string | null>(null)
  // Reading the newest messages again while the ones held stay on screen.
  const [updating, setUpdating] = useState(false)
  // That read failed: what is on screen may be out of date.
  const [behind, setBehind] = useState(false)
  const behindRef = useRef(false)
  useEffect(() => { behindRef.current = behind }, [behind])
  // On screen are the messages held from before; the newest are being read.
  const [fromMemory, setFromMemory] = useState(false)
  const memoryFor = useRef<string | null>(null)
  // Goes up each time the history was read again under the officer's eyes.
  const [refreshes, setRefreshes] = useState(0)
  useEffect(() => { messagesRef.current = messages }, [messages])
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])

  const memberKey = useMemo(() => ['chat-room-members', me?.id, roomKey], [me?.id, roomKey])
  const membersQuery = useQuery({
    queryKey: memberKey,
    queryFn: ({ signal }) => getChatRoomMembers({ programId, papaId, team }, signal),
    enabled: Boolean(me && (programId || team)),
    // Membership rarely changes; 60s keeps it fresh without a server call every 15s.
    staleTime: 30_000, refetchInterval: 60_000,
    // One dropped request must not leave Send switched off for a minute. An
    // answer, a refusal above all, is never asked for again.
    // With a list already held nothing is switched off, so nothing is hurried.
    retry: (failures, error) => failures < 2 && !queryClient.getQueryData(memberKey) && !(error instanceof ChatRoomError && error.status < 500),
    retryDelay: failures => (failures + 1) * 1_500 + Math.random() * 1_500,
  })
  const denied = membersQuery.error instanceof ChatRoomError && [401, 403, 404, 409].includes(membersQuery.error.status)
  const allowed = Boolean(membersQuery.data) && !denied
  // Reading does not wait for the member list, which takes several times as
  // long: the database itself returns only messages this officer may read. A
  // refusal from the members check still clears the room and stops all of it.
  const readable = Boolean(meId && (programId || team)) && !denied
  const readableRef = useRef(false)
  useEffect(() => { readableRef.current = readable }, [readable])
  const membersRef = useRef<ChatRoomMember[]>([])
  useEffect(() => { membersRef.current = membersQuery.data?.members ?? [] }, [membersQuery.data])

  const scopeQuery = useCallback((query: any) => inChatRoom(query, { programId, papaId, team }), [programId, papaId, team])

  // Who read each message. The function checks room access once per room
  // rather than once per receipt. Each call asks about as many messages as
  // this room's members can fill an answer with; one that still comes back
  // full was cut short, so it is asked again in halves. False when not every
  // message could be checked.
  const refreshReads = useCallback(async (ids: string[]): Promise<boolean> => {
    if (!readableRef.current || !ids.length) return false
    const readers = new Map<string, string[]>()
    const size = Math.max(1, Math.min(READS_BATCH, Math.floor((READS_ROWS - 1) / (membersRef.current.length || 50))))
    const batches: string[][] = []
    for (let offset = 0; offset < ids.length; offset += size) batches.push(ids.slice(offset, offset + size))
    let complete = true
    try {
      for (let batch = batches.shift(); batch; batch = batches.shift()) {
        const { data, error: readsError } = await (supabase as any).rpc('get_chat_message_reads', { message_ids: batch })
        if (readsError) { complete = false; break }
        const rows = (data ?? []) as { message_id: string; user_id: string }[]
        if (rows.length >= READS_ROWS && batch.length > 1) {
          const half = Math.ceil(batch.length / 2)
          batches.unshift(batch.slice(0, half), batch.slice(half))
          continue
        }
        for (const row of rows) {
          const list = readers.get(row.message_id)
          if (list) list.push(row.user_id)
          else readers.set(row.message_id, [row.user_id])
        }
      }
    } catch { complete = false /* Ticks catch up on the next refresh. */ }
    if (!mountedRef.current || !readableRef.current) return false
    if (readers.size) setMessages(previous => {
      let changed = false
      const next = previous.map(message => {
        const merged = mergeIds(message.read_by, readers.get(message.id) ?? [])
        if (merged === message.read_by) return message
        changed = true
        return { ...message, read_by: merged }
      })
      return changed ? next : previous
    })
    return complete
  }, [supabase])
  /** The number of readers is only drawn on the officer's own messages. */
  const refreshOwnReads = useCallback((held: readonly WireMessage[]) => {
    void refreshReads(held.filter(message => message.sender_id === meId && !message.pending).map(message => message.id))
  }, [refreshReads, meId])

  /** Show this officer's own receipts straight away; nothing is sent back live. */
  const markReadLocally = useCallback((written: (message: WireMessage) => boolean, userId: string) => {
    setMessages(previous => {
      let changed = false
      const next = previous.map(message => {
        if (message.sender_id === userId || message.read_by.includes(userId) || !written(message)) return message
        changed = true
        return { ...message, read_by: [...message.read_by, userId] }
      })
      return changed ? next : previous
    })
  }, [])

  // How far the whole-room receipt reached: the newest message held when it was
  // asked for. Anything newer, and restricted messages for others, which it
  // leaves out, get their own receipt once they are on screen.
  const roomMark = useRef<{ room: string; through: { created_at: string; id: string } } | null>(null)
  const markedWithRoom = useCallback((message: WireMessage) => {
    const mark = roomMark.current
    return Boolean(mark && meId && mark.room === roomKey && !message.pending
      && (!message.is_private || message.mentions.includes(meId)) && compareChatMessages(message, mark.through) <= 0)
  }, [meId, roomKey])

  const reconcileVisibleHistory = useCallback(async (only?: string[]) => {
    if (!readableRef.current || document.visibilityState !== 'visible') return
    const generation = historyGeneration.current
    // A message still on its way to the server is not there to be checked yet.
    const ids = messagesRef.current.filter(message => !message.pending).map(message => message.id).filter(id => !only || only.includes(id))
    if (!ids.length) return
    const visible = new Set<string>()
    try {
      // A row which becomes unreadable can disappear from Postgres Changes
      // before its final UPDATE reaches us. Recheck ids without resetting scroll.
      for (let offset = 0; offset < ids.length; offset += 100) {
        const { data, error: readError } = await scopeQuery(supabase.from('chat_messages').select('id'))
          .in('id', ids.slice(offset, offset + 100)).or('is_archived.is.null,is_archived.eq.false')
        if (readError) return
        for (const row of data ?? []) visible.add(row.id)
      }
      if (!mountedRef.current || !readableRef.current || generation !== historyGeneration.current) return
      const checked = new Set(ids)
      setMessages(previous => {
        const next = previous.filter(message => !checked.has(message.id) || visible.has(message.id))
        return next.length === previous.length ? previous : next
      })
    } catch { /* A temporary consistency-check failure keeps the current view. */ }
  }, [supabase, scopeQuery])

  const reactionKey = useMemo(() => ['chat-reactions', meId, roomKey], [meId, roomKey])
  const readReactions = useCallback(async (ids: string[]) => {
    const result: RoomReactions = {}
    for (let start = 0; start < ids.length; start += 100) {
      for (let offset = 0; ; offset += 500) {
        const { data, error: reactionError } = await (supabase as any).from('message_reactions')
          .select('message_id,user_id,emoji').in('message_id', ids.slice(start, start + 100))
          .order('id').range(offset, offset + 499)
        if (reactionError) throw reactionError
        const rows = (data ?? []) as ReactionRow[]
        for (const row of rows) {
          const list = result[row.message_id] ??= []
          const entry = list.find(item => item.emoji === row.emoji)
          if (entry) { entry.userIds.push(row.user_id); entry.count += 1 }
          else list.push({ emoji: row.emoji, count: 1, userIds: [row.user_id] })
        }
        if (rows.length < 500) break
      }
    }
    return result
  }, [supabase])

  const historyKey = useMemo(() => chatHistoryKey(meId, roomKey), [meId, roomKey])
  const loadMessages = useCallback(async () => {
    if (!readableRef.current) return
    const generation = ++historyGeneration.current
    const owner = `${meId}:${roomKey}`
    // Reading again after a lost connection: edits and deletions may have been
    // missed, so the page replaces what is held, but only once it is here. A
    // blank screen, or an error over readable messages, helps nobody. Lost
    // access still clears the room at once, through the members check.
    const again = heldFor.current === owner
    // Seen since the app opened, or made ready from the list: shown at once,
    // and replaced by what the read below brings.
    const memory = again ? undefined : queryClient.getQueryData<WireMessage[]>(historyKey)
    if (again) setUpdating(true)
    else if (memoryFor.current === owner && messagesRef.current.length) { /* Already on screen; its first read failed. */ }
    else if (memory?.length) {
      heldFor.current = null
      memoryFor.current = owner
      setMessages(memory)
      messagesRef.current = memory
      cursorRef.current = null
      setHasMore(false)
      setLoading(false)
      setFromMemory(true)
    } else {
      heldFor.current = null
      memoryFor.current = null
      setFromMemory(false)
      setMessages([])
      messagesRef.current = []
      cursorRef.current = null
      setHasMore(false)
      setLoading(true)
    }
    setError(null)
    // A message still being sent is not counted as held: it may be saved after
    // this read was answered, and would then look like one that was deleted.
    const heldBefore = new Set(messagesRef.current.filter(message => !message.pending).map(message => message.id))
    const limit = again ? Math.min(REFRESH_LIMIT, Math.max(PAGE_SIZE, heldBefore.size)) : PAGE_SIZE
    try {
      const rows = await readNewestMessages(supabase, { programId, papaId, team }, limit)
      if (!mountedRef.current || !readableRef.current || generation !== historyGeneration.current) return
      const full = rows.length === limit
      // Earlier pages the officer loaded stay; messages held from before were not checked, so only the page counts.
      const joins = full && again
      const { messages: now, keptEarlier } = refreshedHistory(messagesRef.current, heldBefore, rows, joins)
      messagesRef.current = now
      cursorRef.current = keptEarlier[0] ?? rows[0] ?? null
      if (!keptEarlier.length) setHasMore(full)
      setMessages(previous => refreshedHistory(previous, heldBefore, rows, joins).messages)
      heldFor.current = owner
      memoryFor.current = null
      setFromMemory(false)
      setBehind(false)
      refreshOwnReads(rows)
      if (again) {
        setRefreshes(count => count + 1)
        if (keptEarlier.length) void reconcileVisibleHistory(keptEarlier.map(message => message.id))
      }
    } catch {
      if (!mountedRef.current || generation !== historyGeneration.current) return
      if (again || memoryFor.current === owner) setBehind(true)
      else setError('Messages could not load just now. Please retry.')
    } finally {
      if (mountedRef.current && generation === historyGeneration.current) { setLoading(false); setUpdating(false) }
    }
  }, [supabase, programId, papaId, team, refreshOwnReads, reconcileVisibleHistory, meId, roomKey, queryClient, historyKey])

  const pageRead = useRef<Promise<void> | null>(null)
  // Before the screen is painted, so a room already held never flashes its loading shape.
  useLayoutEffect(() => {
    if (readable) { readableRef.current = true; pageRead.current = loadMessages() }
    else if (denied) {
      historyGeneration.current += 1
      heldFor.current = null
      memoryFor.current = null
      queryClient.setQueryData<WireMessage[]>(historyKey, [])
      setMessages([]); setLoading(false); setUpdating(false); setBehind(false); setFromMemory(false)
    }
  }, [readable, denied, loadMessages, queryClient, historyKey])
  // What this room shows is what it opens with next time.
  useEffect(() => {
    if (readable && heldFor.current === `${meId}:${roomKey}`) holdChatHistory(queryClient, historyKey, messages)
  }, [messages, readable, meId, roomKey, queryClient, historyKey])

  /** Answers with the ids it brought and whether older ones remain; null when there was nothing to do. */
  const readEarlier = useCallback(async (): Promise<EarlierPage | null> => {
    if (!cursorRef.current || !readableRef.current || pageLock.current) return null
    pageLock.current = true
    const generation = historyGeneration.current
    setLoadingEarlier(true)
    try {
      const { data, error: readError } = await scopeQuery(supabase.from('chat_messages').select(SELECT_MESSAGE))
        .or('is_archived.is.null,is_archived.eq.false').or(chatCursorFilter(cursorRef.current))
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE_SIZE)
      if (readError) throw readError
      if (!mountedRef.current || !readableRef.current || generation !== historyGeneration.current) return null
      const rows: WireMessage[] = (data || []).map(normalizeMessage).sort(compareChatMessages)
        // Older than what the whole-room receipt covered: read with it.
        .map((message: WireMessage) => meId && message.sender_id !== meId && markedWithRoom(message) ? { ...message, read_by: mergeIds(message.read_by, [meId]) } : message)
      if (rows.length) cursorRef.current = rows[0]
      setHasMore(rows.length === PAGE_SIZE)
      setMessages(previous => {
        const map = new Map(previous.map(message => [message.id, message]))
        rows.forEach(message => map.set(message.id, message))
        return [...map.values()].sort(compareChatMessages)
      })
      const ids = rows.map(message => message.id)
      refreshOwnReads(rows)
      // Only this page's reactions: the ones held stay as they are.
      if (ids.length) void readReactions(ids).then(found => {
        if (!mountedRef.current || generation !== historyGeneration.current) return
        queryClient.setQueryData<RoomReactions>(reactionKey, held => ({ ...held, ...found }))
      }, () => { /* The slow refresh reads them. */ })
      return { ids, more: rows.length === PAGE_SIZE }
    } catch { throw new Error('Earlier messages could not load. Please retry.') }
    finally { pageLock.current = false; if (mountedRef.current) setLoadingEarlier(false) }
  }, [supabase, scopeQuery, refreshOwnReads, markedWithRoom, meId, readReactions, queryClient, reactionKey])
  const loadEarlier = useCallback(async () => {
    if (pageLock.current) return null
    const page = readEarlier()
    lastPage.current = { page, generation: historyGeneration.current }
    return page
  }, [readEarlier])

  /**
   * Pages back to a message a notification, a pin or a quote leads to.
   * 'further' when it is older than a few pages, 'gone' when it is no longer in
   * this room. It stops once `wanted` says another message is looked for.
   */
  const loadBackTo = useCallback(async (id: string, pages = LINK_PAGES, wanted: () => boolean = () => true): Promise<'shown' | 'further' | 'gone'> => {
    const { data, error: readError } = await scopeQuery(supabase.from('chat_messages').select('id'))
      .eq('id', id).or('is_archived.is.null,is_archived.eq.false').maybeSingle()
    if (readError) throw readError
    if (!data) return 'gone'
    for (let page = 0; page < pages; page += 1) {
      // A page on its way, or just arrived and not drawn yet, may have brought
      // it; and only one is read at a time.
      do {
        const last = lastPage.current
        const arrived = await last?.page.catch(() => null)
        if (last?.generation === historyGeneration.current && arrived?.ids.includes(id)) return 'shown'
      } while (pageLock.current)
      if (!wanted()) return 'further'
      if (messagesRef.current.some(message => message.id === id)) return 'shown'
      const loaded = await loadEarlier()
      if (!loaded) return 'further'
      if (loaded.ids.includes(id)) return 'shown'
      if (!loaded.more) return 'gone'
    }
    return 'further'
  }, [supabase, scopeQuery, loadEarlier])

  // One entry per room: a new message used to make a new entry, which blanked
  // every reaction and read them all again on every open phone. A message that
  // has just arrived has none yet; the live event or the slow refresh brings them.
  const reactionsQuery = useQuery({
    queryKey: reactionKey,
    queryFn: async () => {
      const ids = messagesRef.current.filter(message => !message.pending).map(message => message.id)
      const result = await readReactions(ids)
      // An earlier page that came in meanwhile keeps the reactions read with it.
      const asked = new Set(ids), shown = new Set(messagesRef.current.map(message => message.id))
      for (const [id, list] of Object.entries(queryClient.getQueryData<RoomReactions>(reactionKey) ?? {})) {
        if (!asked.has(id) && shown.has(id)) result[id] = list
      }
      // Read before the server had them, so it would take them off the screen.
      for (const { id, emoji, on } of reactionsOnTheWay.current.values()) {
        if (meId) result[id] = withReaction(result[id] ?? [], emoji, meId, on)
      }
      return result
    },
    enabled: readable && !fromMemory && messages.length > 0, staleTime: 10_000, refetchInterval: 30_000,
  })
  // The history was read again: its reactions too. After the render, so the
  // messages missed during the outage are among the ones asked about.
  useEffect(() => {
    if (!refreshes) return
    void queryClient.invalidateQueries({ queryKey: reactionKey })
    void queryClient.invalidateQueries({ queryKey: chatPinsKey(meId, roomKey) })
  }, [refreshes, queryClient, reactionKey, meId, roomKey])

  const reconcileMessage = useCallback(async (id: string) => {
    const generation = historyGeneration.current
    const { data, error: readError } = await scopeQuery(supabase.from('chat_messages').select(SELECT_MESSAGE)).eq('id', id).maybeSingle()
    if (!mountedRef.current || !readableRef.current || generation !== historyGeneration.current || readError) return
    setMessages(previous => {
      if (!data || data.is_archived) return previous.filter(message => message.id !== id)
      const message = normalizeMessage(data)
      const map = new Map(previous.map(item => [item.id, item]))
      // Receipts come from chat_message_reads, not this row; keep the ones held.
      const held = map.get(id)
      map.set(id, held ? { ...message, read_by: mergeIds(message.read_by, held.read_by) } : message)
      return [...map.values()].sort(compareChatMessages)
    })
  }, [supabase, scopeQuery])

  useEffect(() => {
    if (!readable || !me?.id) return
    let cancelled = false
    let subscribed = false
    let interrupted = false
    // Back online, waiting for the live connection to say so too.
    let recoverTimer: ReturnType<typeof setTimeout> | null = null
    const readAgain = () => {
      if (recoverTimer) { clearTimeout(recoverTimer); recoverTimer = null }
      void queryClient.invalidateQueries({ queryKey: memberKey })
      void loadMessages()
    }
    const scope = { programId, papaId, team }
    const removeMessages = (ids: string[]) => {
      if (!ids.length) return
      const gone = new Set(ids)
      setMessages(previous => previous.some(message => gone.has(message.id)) ? previous.filter(message => !gone.has(message.id)) : previous)
    }
    // Shows a complete message row, filling in the sender from the member
    // list instead of reading the sender again. False when the row needs the
    // full read (unknown sender, or a removed message an administrator sees).
    const showRow = (row: any): boolean => {
      const sender = membersRef.current.find(member => member.id === row.sender_id)
      if (!sender || row.is_archived || row.deleted_at) return false
      const message = normalizeMessage({ ...row, users: { full_name: sender.full_name, oscar: sender.oscar, role: sender.role } })
      setMessages(previous => {
        const map = new Map(previous.map(item => [item.id, item]))
        const held = map.get(message.id)
        map.set(message.id, held ? { ...message, read_by: mergeIds(message.read_by, held.read_by) } : message)
        return [...map.values()].sort(compareChatMessages)
      })
      return true
    }

    // New, edited and removed messages are announced by a hint on the room's
    // private topic (id and kind of change only). The message itself is read
    // here, under row-level security, in one request per burst of hints.
    const hinted = new Set<string>()
    let hintTimer: ReturnType<typeof setTimeout> | null = null
    const readHinted = async () => {
      hintTimer = null
      const ids = [...hinted]
      hinted.clear()
      const generation = historyGeneration.current
      try {
        for (let offset = 0; offset < ids.length; offset += 100) {
          const batch = ids.slice(offset, offset + 100)
          const { data, error: readError } = await scopeQuery(supabase.from('chat_messages').select('*')).in('id', batch)
          if (cancelled || readError || !readableRef.current || generation !== historyGeneration.current) return
          const rows = new Map<string, any>((data ?? []).map((row: any) => [row.id, row]))
          // Not returned: this officer may not (or no longer) read it.
          removeMessages(batch.filter(id => !rows.has(id) || rows.get(id).is_archived))
          for (const row of rows.values()) {
            if (!row.is_archived && !showRow(row)) void reconcileMessage(row.id)
          }
        }
      } catch { /* The shared listener and the consistency check still catch up. */ }
    }
    const pinsKey = chatPinsKey(me.id, roomKey)
    const pinsChanged = () => { if (!cancelled) void queryClient.invalidateQueries({ queryKey: pinsKey }) }
    const stopFeed = listenForChatFeed(roomKey, hint => {
      if (cancelled) return
      // A pinned message was edited or removed: the bar shows its words.
      if (hint.op !== 'INSERT' && queryClient.getQueryData<ChatPin[] | null>(pinsKey)?.some(pin => pin.message_id === hint.messageId)) pinsChanged()
      if (hint.op === 'DELETE') { removeMessages([hint.messageId]); return }
      // Already on screen: this officer's own send, or the shared listener.
      if (hint.op === 'INSERT' && messagesRef.current.some(message => message.id === hint.messageId)) return
      // The hint brought the message with it: shown now, with no read. Hints
      // come from the database only, for this room's ordinary messages. A
      // removed message, or a sender not in the member list, is read as before.
      if (hint.row && hint.row.is_private !== true && matchesConversation(hint.row as any, scope) && showRow(hint.row)) return
      hinted.add(hint.messageId)
      hintTimer ??= setTimeout(() => { void readHinted() }, HINT_BATCH_MS)
    }, pinsChanged)
    // The listener the badge and banner already hold delivers every new
    // message from other officers, a little later. It costs nothing extra and
    // keeps the room live if a hint is ever missed.
    const stopInserts = listenForChatInserts(me.id, {
      onInsert: message => {
        if (cancelled || !matchesConversation(message as any, scope)) return
        if (messagesRef.current.some(held => held.id === message.id)) return
        if (!showRow(message)) void reconcileMessage(message.id)
      },
    })

    const channel = supabase.channel(uniqueTopic(`chat-data-${roomKey}`))
      // Restricted messages are never hinted. They still arrive here, checked
      // by row-level security for each listener, and there are few of them.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter: 'is_private=eq.true' }, payload => {
        if (cancelled) return
        if (payload.eventType === 'DELETE') {
          removeMessages([payload.old.id])
        } else if (matchesConversation(payload.new as any, scope)) {
          // A new message arrives complete in the event (realtime only sends
          // rows this officer may read). Unknown senders are read as before.
          if (payload.eventType === 'INSERT' && showRow(payload.new)) return
          // Legacy clients may still rewrite read_by; merge it without a read.
          const current = payload.eventType === 'UPDATE' ? messagesRef.current.find(message => message.id === payload.new.id) : undefined
          if (current && onlyReadReceiptChanged(current, payload.new)) {
            const readBy = chatIds(payload.new.read_by)
            setMessages(previous => previous.map(message => message.id === current.id ? { ...message, read_by: mergeIds(message.read_by, readBy) } : message))
            return
          }
          void reconcileMessage(payload.new.id)
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, payload => {
        if (cancelled) return
        const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as Partial<ReactionRow>
        // DELETE can contain only the primary key with default replica identity.
        if ((payload.eventType === 'DELETE' && !row?.message_id) || messagesRef.current.some(message => message.id === row?.message_id)) {
          void queryClient.invalidateQueries({ queryKey: reactionKey })
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_room_memberships', filter: `user_id=eq.${me.id}` }, () => {
        void queryClient.invalidateQueries({ queryKey: memberKey })
        void queryClient.invalidateQueries({ queryKey: ['chat-rooms'] })
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'programs', ...(programId ? { filter: `id=eq.${programId}` } : {}) }, () => {
        void queryClient.invalidateQueries({ queryKey: memberKey })
        void queryClient.invalidateQueries({ queryKey: ['chat-rooms'] })
      })
      .subscribe(status => {
        if (cancelled) return
        if (status === 'SUBSCRIBED') {
          if ((subscribed && interrupted) || recoverTimer) readAgain()
          subscribed = true
          interrupted = false
        } else if (subscribed) interrupted = true
        setConnection(status === 'SUBSCRIBED' ? 'connected' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' ? 'reconnecting' : 'connecting')
      })
    // One outage is one read. When the live connection survived a short blip
    // nothing more will be announced, so read now. When it dropped, reading as
    // it returns also covers what was sent in between; if it stays away, read
    // without it after a moment.
    const onOnline = () => {
      if (channel.state === 'joined') {
        interrupted = false
        setConnection('connected')
        readAgain()
        return
      }
      setConnection('reconnecting')
      recoverTimer ??= setTimeout(() => { recoverTimer = null; readAgain() }, RECOVER_FALLBACK_MS)
    }
    const onOffline = () => {
      interrupted = true
      if (recoverTimer) { clearTimeout(recoverTimer); recoverTimer = null }
      setConnection('offline')
    }
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      void queryClient.invalidateQueries({ queryKey: memberKey })
      if (behindRef.current) void loadMessages()
      else void reconcileVisibleHistory()
    }
    // Realtime carries changes; this re-check only catches rows that became unreadable.
    const consistencyTimer = window.setInterval(() => { void reconcileVisibleHistory() }, 60_000)
    // Read ticks are no longer pushed live; refresh the latest messages' ticks.
    const readsTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshOwnReads(messagesRef.current.slice(-100))
    }, READS_REFRESH_MS)
    // Back is heard from the event, also after a drop too short to be called
    // offline: messages sent during it were missed all the same.
    const stopConnection = subscribeConnection(() => { if (!isConnected()) onOffline() })
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    if (!isConnected()) setConnection('offline')
    return () => {
      cancelled = true
      stopConnection()
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(consistencyTimer)
      window.clearInterval(readsTimer)
      if (hintTimer) clearTimeout(hintTimer)
      if (recoverTimer) clearTimeout(recoverTimer)
      stopFeed()
      stopInserts()
      void supabase.removeChannel(channel)
    }
  }, [readable, me?.id, programId, papaId, team, roomKey, supabase, scopeQuery, reconcileMessage, reconcileVisibleHistory, refreshOwnReads, queryClient, reactionKey, memberKey, loadMessages])

  const notifyMentions = useCallback(async (messageId: string) => {
    // keepalive: the alert still goes out when the officer leaves the app
    // straight after sending.
    const send = () => fetch('/api/chat/mention-notifications', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messageId }), keepalive: true,
    }).then(response => response.status, () => 0)
    // The server takes one for ten minutes after the message.
    for (const wait of [4_000, 15_000, 45_000, null]) {
      const status = await send()
      // Asked again after no answer, the shared limit or a server fault. The
      // route is idempotent per message, so a repeat can never notify twice.
      // Any other answer stands, and a failure never resends the message.
      if (wait === null || !(status === 0 || status === 429 || status >= 500)) return
      await new Promise(resolve => setTimeout(resolve, wait))
    }
  }, [])

  const insertMessage = useCallback(
    async (payload: Record<string, unknown>) => await supabase.from('chat_messages').insert(payload as any).select(SELECT_MESSAGE).abortSignal(AbortSignal.timeout(SEND_WITHIN_MS)).single(),
    [supabase],
  )

  const sendMessage = useCallback(async (draft: OutgoingChatMessage) => {
    if (!me || !readableRef.current) throw new ChatRoomError('You no longer have access to this conversation.', 403)
    if (actionLock.current) throw new Error('A message is already being sent.')
    actionLock.current = true
    try {
      const memberIds = new Set(membersQuery.data?.members.map(member => member.id))
      const mentions = [...new Set(draft.mentions)].filter(id => memberIds.has(id) && id !== me.id)
      if (draft.isPrivate && !mentions.length) throw new Error('Choose a current room member before sending a restricted message.')
      const payload = {
        id: draft.id, sender_id: me.id, content: draft.content.trim(), mentions,
        is_private: draft.isPrivate && mentions.length > 0,
        program_id: programId || null, papa_id: papaId || null, team: team || null, reply_to_id: draft.replyId,
        // Named only when there is a photo, so ordinary messages are sent exactly as before.
        ...(draft.photo ? { attachments: [{ type: 'image', path: draft.photo.path, width: draft.photo.width, height: draft.photo.height }] } : {}),
        ...(draft.documents?.length ? { attachments: draft.documents.map(document => ({ type: 'document', ...document })) } : {}),
      }
      // The sender sees the message at once, marked as sending; the server's
      // answer replaces it. It is placed after everything on screen, whatever
      // this phone's clock says, and the saved row then takes the server's time.
      const latest = messagesRef.current.reduce((newest, message) => Math.max(newest, Date.parse(message.created_at) || 0), 0)
      const shown = normalizeMessage({
        ...payload, created_at: new Date(Math.max(Date.now(), latest + 1)).toISOString(), read_by: [], pending: true,
        users: { full_name: me.full_name, oscar: me.oscar, role: me.role },
      })
      const dropShown = () => {
        if (mountedRef.current) setMessages(previous => previous.some(message => message.id === shown.id && message.pending) ? previous.filter(message => message.id !== shown.id) : previous)
      }
      if (mountedRef.current) setMessages(previous => previous.some(message => message.id === shown.id) ? previous : [...previous, shown].sort(compareChatMessages))
      let sent: Awaited<ReturnType<typeof insertMessage>>
      try { sent = await insertMessage(payload) } catch (failure) { dropShown(); throw failure }
      const { data, error: sendError } = sent
      if (sendError) {
        // Retrying an uncertain network response uses the same id, never a second message.
        // Out of time is uncertain as well: it may have arrived, so it is looked for first.
        if (sendError.code !== '23505' && !/abort|timeout|timed out/i.test(sendError.message ?? '')) { dropShown(); throw sendError }
        const { data: existing, error: existingError } = await scopeQuery(supabase.from('chat_messages').select(SELECT_MESSAGE)).eq('id', draft.id).eq('sender_id', me.id).single()
        if (existingError || !existing) { dropShown(); throw sendError }
        if (mountedRef.current) setMessages(previous => [...previous.filter(message => message.id !== existing.id), normalizeMessage(existing)].sort(compareChatMessages))
        if (chatIds(existing.mentions).length || existing.reply_to_id) void notifyMentions(existing.id)
        return
      }
      if (data && mountedRef.current) setMessages(previous => [...previous.filter(message => message.id !== data.id), normalizeMessage(data)].sort(compareChatMessages))
      if ((mentions.length || draft.replyId) && data?.id) void notifyMentions(data.id)
    } finally { actionLock.current = false }
  }, [me, membersQuery.data, programId, papaId, team, supabase, scopeQuery, notifyMentions, insertMessage])

  const editMessage = useCallback(async (id: string, content: string) => {
    if (!readableRef.current) throw new ChatRoomError('This conversation is unavailable.', 403)
    const { error: editError } = await (supabase as any).rpc('edit_room_chat_message', { message_id: id, new_content: content.trim() }).abortSignal(AbortSignal.timeout(SEND_WITHIN_MS))
    if (editError) throw editError
    await reconcileMessage(id)
  }, [supabase, reconcileMessage])

  const deleteMessage = useCallback(async (id: string, permanently = false) => {
    if (!readableRef.current) throw new ChatRoomError('This conversation is unavailable.', 403)
    const response = await fetch(permanently ? `/api/admin/chat?messageId=${encodeURIComponent(id)}` : '/api/admin/chat', {
      method: permanently ? 'DELETE' : 'POST',
      ...(!permanently ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'soft_delete', messageId: id }) } : {}),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || 'This message could not be removed.')
    if (permanently) setMessages(previous => previous.filter(message => message.id !== id))
    else await reconcileMessage(id)
  }, [reconcileMessage])

  const toggleReaction = useCallback(async (id: string, emoji: string) => {
    if (!me || !readableRef.current) return
    const key = `${id}:${emoji}`
    if (reactionsOnTheWay.current.has(key)) return
    try {
      const mine = Boolean(queryClient.getQueryData<RoomReactions>(reactionKey)?.[id]?.find(reaction => reaction.emoji === emoji)?.userIds.includes(me.id))
      // On screen at once: on a slow line nothing happened after the tap, and
      // officers tapped again, which took the emoji back.
      const show = (on: boolean) => queryClient.setQueryData<RoomReactions>(reactionKey, held => ({ ...held, [id]: withReaction(held?.[id] ?? [], emoji, me.id, on) }))
      reactionsOnTheWay.current.set(key, { id, emoji, on: !mine })
      show(!mine)
      const limit = AbortSignal.timeout(SEND_WITHIN_MS)
      const { error: reactionError } = mine
        ? await (supabase as any).from('message_reactions').delete().eq('message_id', id).eq('user_id', me.id).eq('emoji', emoji).abortSignal(limit)
        : await (supabase as any).from('message_reactions').insert({ message_id: id, user_id: me.id, emoji }).abortSignal(limit)
      if (reactionError && reactionError.code !== '23505') { show(mine); throw reactionError }
      // Whoever reacts has seen it, also when its receipt was missed earlier.
      const message = mine ? undefined : messagesRef.current.find(held => held.id === id)
      if (message && message.sender_id !== me.id && !message.read_by.includes(me.id)) {
        void (async () => {
          try {
            const { error: seenError } = await (supabase as any).rpc('mark_chat_messages_read', { message_ids: [id] })
            if (!seenError) markReadLocally(held => held.id === id, me.id)
          } catch { /* The reaction itself shows that it was seen. */ }
        })()
      }
    } finally {
      reactionsOnTheWay.current.delete(key)
      void queryClient.invalidateQueries({ queryKey: reactionKey })
    }
  }, [me, supabase, queryClient, reactionKey, markReadLocally])

  /** Who has read one message, asked now. False when it could not be checked. */
  const readSeen = useCallback((id: string) => refreshReads([id]), [refreshReads])

  const roomId = getChatRoomId({ programId: programId || null, papaId: papaId || null, team: team || null })

  const markRead = useCallback(async (ids: string[]) => {
    if (!meId || !readableRef.current || document.visibilityState !== 'visible') return
    const uniqueIds = [...new Set(ids)]
    // The officer is looking at these: the room's marker and the Chat badge
    // clear now, not when the database answers.
    announceChatRoomRead(roomId, false)
    try {
      for (let offset = 0; offset < uniqueIds.length; offset += 100) {
        if (!readableRef.current || document.visibilityState !== 'visible') break
        const batch = uniqueIds.slice(offset, offset + 100)
        const { error: readError } = await (supabase as any).rpc('mark_chat_messages_read', { message_ids: batch })
        if (readError) throw readError
        const written = new Set(batch)
        markReadLocally(message => written.has(message.id), meId)
      }
    } catch (readError) {
      // The receipts did not reach the database: put the true figures back.
      restoreChatUnread(meId, roomId)
      throw readError
    }
    announceChatRoomRead(roomId, true)
  }, [meId, supabase, markReadLocally, roomId])

  // Opening a room reads all of it, as on WhatsApp: its marker and the Chat
  // badge clear at once, and one call writes the receipts, including for
  // messages older than the loaded page (which the on-screen marker never
  // reaches). How many were unread is kept for the "unread messages" line.
  const caughtUpRoom = useRef<string | null>(null)
  const [opened, setOpened] = useState<{ room: string; unread: number } | null>(null)
  const openRoom = useRef(roomKey)
  useEffect(() => { openRoom.current = roomKey }, [roomKey])
  useEffect(() => {
    if (!readable || !meId) return
    let closed = false
    let failures = 0
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const catchUp = async () => {
      if (caughtUpRoom.current === roomKey || document.visibilityState !== 'visible') return
      caughtUpRoom.current = roomKey
      // Straight after the app opens the figures may still be on their way;
      // a slow answer never holds the receipts up for long.
      await Promise.race([chatUnreadRoomsSettled(), new Promise(resolve => setTimeout(resolve, 1500))])
      const unread = announceChatRoomRead(roomId, false, closed)
      if (openRoom.current === roomKey) setOpened(previous => previous?.room === roomKey ? previous : { room: roomKey, unread })
      // The newest messages first, so the receipt is known to cover them.
      await Promise.race([pageRead.current, new Promise(resolve => setTimeout(resolve, 1500))])
      if (!readableRef.current) return
      const through = messagesRef.current.filter(message => !message.pending).at(-1)
      try {
        // One call marks the whole room; access is checked once for the room.
        const { error: unreadError } = await (supabase as any).rpc('mark_chat_room_read', team
          ? { target_program_id: programId || null, target_papa_id: null, target_team: team }
          : { target_program_id: programId, target_papa_id: papaId || null, target_team: null })
        if (unreadError) throw unreadError
        roomMark.current = through ? { room: roomKey, through: { created_at: through.created_at, id: through.id } } : null
        markReadLocally(markedWithRoom, meId)
        announceChatRoomRead(roomId, true)
      } catch (catchUpError) {
        caughtUpRoom.current = null
        restoreChatUnread(meId, roomId)
        console.warn('Could not mark this room read (non-fatal):', catchUpError)
        // A few more tries while the room stays open, further apart.
        failures += 1
        if (!closed && failures <= 3) retryTimer = setTimeout(() => { void catchUp() }, 5000 * failures)
      }
    }
    void catchUp()
    const onVisible = () => { void catchUp() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      closed = true
      if (retryTimer) clearTimeout(retryTimer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [readable, meId, roomKey, roomId, programId, papaId, team, supabase, markReadLocally, markedWithRoom])

  /** The room is readable, but whether this officer may still write in it got no answer. */
  const unchecked = Boolean(membersQuery.error && !denied && !membersQuery.data && messages.length)

  return {
    /** Unread messages in this room when it was opened; null until that is known. */
    unreadAtOpen: opened?.room === roomKey ? opened.unread : null,
    me, messages: denied ? NO_MESSAGES : messages, members: membersQuery.data?.members ?? [], membersData: membersQuery.data,
    loading: userLoading || (!denied && loading) || (membersQuery.isPending && !messages.length),
    // A failed background re-check keeps the conversation on screen: only a room
    // whose members were never read shows the access error.
    error: membersQuery.error && !denied && !membersQuery.data && !messages.length ? 'Conversation access could not be checked. Please retry.' : error,
    denied, allowed, hasMore, loadingEarlier, connection, updating, refreshes, fromMemory,
    // Readable messages stay when the members check got no answer; Retry asks again.
    behind: behind || unchecked, unchecked,
    reactions: reactionsQuery.data ?? NO_REACTIONS,
    retry: () => { void membersQuery.refetch(); if (readable) void loadMessages() },
    loadEarlier, loadBackTo, sendMessage, editMessage, deleteMessage, toggleReaction, markRead, readSeen,
  }
}
