'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { format, isSameDay, isToday, isYesterday } from 'date-fns'
import { AlertCircle, ArrowDown, ArrowUp, Check, ChevronLeft, CornerUpLeft, Hash, ImagePlus, Loader2, LockKeyhole, MessageSquare, Paperclip, Pencil, Search, Send, Users, WifiOff, X } from 'lucide-react'
import { toast } from 'sonner'
import { useChatConversation, type OutgoingChatMessage } from '@/hooks/useChatConversation'
import { useChatTyping } from '@/hooks/useChatTyping'
import { useMyUnitMemberships } from '@/hooks/useUnitAccess'
import { getChatRoomId, oscarSlugFromChatTeam } from '@/lib/chat-access'
import { movedUpLine, newestSaved, unreadLabel, unreadLineFor, type ReadThrough, type UnreadLine } from '@/lib/chat-unread-rooms'
import { announceChatRoomRead, clearChatRoomOnScreen, setChatRoomOnScreen } from '@/hooks/useChatUnreadRooms'
import { canPostChatPhoto, chatPhotoOf, photoRoomKey, CHAT_PHOTO_PLACEHOLDER, type ChatPhoto } from '@/lib/chat-photos'
import { stageChatPhoto, uploadChatPhoto, type StagedChatPhoto } from '@/hooks/useChatPhotoUrl'
import { CHAT_DOCUMENT_PLACEHOLDER } from '@/lib/chat-documents'
import { useChatDocumentUploads } from '@/hooks/useChatDocumentUploads'
import { useCanSendDocuments } from '@/hooks/useCanSendDocuments'
import { useChatPins } from '@/hooks/useChatPins'
import { MAX_CHAT_PINS, pinOf, pinPreview, type ChatPin } from '@/lib/chat-pins'
import { deleteDocument } from '@/lib/documents/client'
import { ChatDocumentTray } from './ChatDocumentTray'
import { ChatPersonAvatar } from './ChatPersonAvatar'
import { ChatPinnedBar } from './ChatPinnedBar'
import { compareChatMessages, conversationKey, newChatMessageId } from '@/lib/chat-conversation'
import { cn, isPlatformAdministrator, privilegedAccessLabel } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { MessageBubble, type Message, type Reaction } from './MessageBubble'
import { SeenByDialog } from './SeenByDialog'
import { ChatActionsHint, MessageActionsSheet, rememberChatActions } from './MessageActionsSheet'
import { canSeeWhoSaw } from '@/lib/chat-seen'
import { ALL_MENTION_ID, ALL_MENTION_NAME, everyoneOptionMatches, mentionedIds, mentionsEveryone } from '@/lib/chat-mention-all'
import { plainName, unpickedMention, withMention } from '@/lib/chat-mention-text'

type Mention = { id: string; name: string; restricted: boolean }
/** A message on its way. Its photo, when it has one, is uploaded first. */
type UnsentMessage = OutgoingChatMessage & { staged?: StagedChatPhoto }
/** What was being written when the officer started editing an older message. */
type SetAside = { draft: string; mentions: Mention[]; replyTo: Message | null }
type SavedConversationDraft = SetAside & {
  editingMessage: Message | null
  setAside: SetAside | null
  photo: StagedChatPhoto | null
  failedMessage: UnsentMessage | null
}
const NO_DRAFT: SavedConversationDraft = { draft: '', mentions: [], replyTo: null, editingMessage: null, setAside: null, photo: null, failedMessage: null }
// One shared empty list, so a message without reactions is not drawn again on every key press.
const NO_REACTIONS: Reaction[] = []
// How many earlier pages a tap on a pin or a quoted message looks through.
const JUMP_PAGES = 8
/** How often an open "Seen by" list is read again. */
const SEEN_REFRESH_MS = 20_000
const releasePhoto = (photo: StagedChatPhoto | null | undefined) => { if (photo) URL.revokeObjectURL(photo.previewUrl) }

// Keep unsent work across room switches without persisting private content to disk.
const conversationDrafts = new Map<string, SavedConversationDraft>()
const revokedDrafts = new Set<string>()
type Props = {
  programId?: string
  papaId?: string
  team?: string
  initialMessage?: string
  /** An officer to mention in the message box when the chat opens (picked from "Online now"). */
  initialMention?: string
  roomLabel?: string
  /** Under the name, before how many members it has. */
  roomDetail?: string
  avatar?: React.ReactNode
  embedded?: boolean
  /** Shows a back button: on a phone the list of chats is a screen of its own. */
  onBack?: () => void
  onOpenMembers?: () => void
  membersLabel?: string
  /** Further room actions, at the end of the header. */
  actions?: React.ReactNode
}

/** Earlier pages read by themselves to open a room at its oldest unread message. */
const OPENING_PAGES = 4

function mentionPattern(mention: Mention) {
  const escapedName = mention.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\s)${mention.restricted ? '@@' : '@'}${escapedName}(?=$|[\\s.,!?;:()\\[\\]{}'’"/])`, 'gu')
}

function dayLabel(value: string) {
  const date = new Date(value)
  if (isToday(date)) return 'Today'
  if (isYesterday(date)) return 'Yesterday'
  return format(date, 'EEE, d MMM yyyy')
}

export default function ChatSystem({ programId, papaId, team, initialMessage, initialMention, roomLabel = 'Conversation', roomDetail, avatar, embedded = false, onBack, onOpenMembers, membersLabel = 'Members', actions }: Props) {
  const scope = { programId, papaId, team }
  const roomKey = conversationKey(scope)
  const roomId = getChatRoomId({ programId: programId || null, papaId: papaId || null, team: team || null })
  const chat = useChatConversation(scope)
  const draftKey = chat.me?.id ? `${chat.me.id}:${roomKey}` : null
  const draftContext = draftKey || `pending:${roomKey}`
  const savedDraft = draftKey ? conversationDrafts.get(draftKey) : undefined
  const confirm = useConfirm()
  const params = useSearchParams()
  const highlightId = params.get('highlight')
  const [draft, setDraft] = useState(savedDraft?.draft ?? initialMessage ?? '')
  const [mentions, setMentions] = useState<Mention[]>(savedDraft?.mentions ?? [])
  const [replyTo, setReplyTo] = useState<Message | null>(savedDraft?.replyTo ?? null)
  const [editingMessage, setEditingMessage] = useState<Message | null>(savedDraft?.editingMessage ?? null)
  const [setAside, setSetAside] = useState<SetAside | null>(savedDraft?.setAside ?? null)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  // Send asked for while the previous message is still going: sent as soon as it has gone.
  const sendNextRef = useRef(false)
  const [queued, setQueued] = useState(false)
  // A photo chosen but not sent yet. Only offered to officers the database will accept one from.
  const [photo, setPhoto] = useState<StagedChatPhoto | null>(savedDraft?.photo ?? null)
  // The photo message being uploaded: shown in the room at once, while the box is free again.
  const [uploading, setUploading] = useState<UnsentMessage | null>(null)
  const [stagingPhoto, setStagingPhoto] = useState(false)
  const photoInput = useRef<HTMLInputElement>(null)
  const photoRoom = photoRoomKey({ team, programId, papaId })
  const pickPhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (!picked) return
    setStagingPhoto(true)
    try {
      const staged = await stageChatPhoto(picked)
      setPhoto(previous => { releasePhoto(previous); return staged })
      textareaRef.current?.focus()
    } catch (error) {
      toast.error(error instanceof Error && error.name === 'UserFacingError' ? error.message : 'That photo could not be opened. Try another one.')
    } finally { setStagingPhoto(false) }
  }
  const dropPhoto = () => setPhoto(previous => { releasePhoto(previous); return null })
  // Documents: admins, HOPs and executives (the server checks again); everyone
  // in the room can open them. They upload and are checked as soon as they
  // are chosen; a message carries a photo or documents, not both.
  const maySendDocuments = useCanSendDocuments(chat.me, programId)
  // Team chats: heads, admins and executives. Programme chats: everyone in the
  // room. Its Papa and Music Ministers rooms: those who lead the programme.
  const canPhoto = canPostChatPhoto(chat.me, { team, programId, papaId }, maySendDocuments)
  const uploads = useChatDocumentUploads(scope)
  // Pinned messages. The same officers pin as send documents: admins,
  // executives, the Head of Command, HOPs (the database checks again).
  const { pins, ready: pinsReady, setPinned } = useChatPins(scope, chat.me?.id, chat.allowed)
  const mayPin = maySendDocuments && pinsReady && chat.connection !== 'offline'
  // A message asked for by a tap on a pin or a quote, until it is on screen.
  const [jumpId, setJumpId] = useState<string | null>(null)
  const [finding, setFinding] = useState<string | null>(null)
  const [trayOpen, setTrayOpen] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const chooseRef = useRef<HTMLButtonElement>(null)
  const [failedMessage, setFailedMessage] = useState<UnsentMessage | null>(savedDraft?.failedMessage ?? null)
  const failedMessageRef = useRef<UnsentMessage | null>(savedDraft?.failedMessage ?? null)
  const restoredDraftContext = useRef(draftContext)
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchButtonRef = useRef<HTMLButtonElement>(null)
  const closeSearch = () => { setSearch(''); setSearchOpen(false); searchButtonRef.current?.focus() }
  const [pickerId, setPickerId] = useState<string | null>(null)
  const [membersOpen, setMembersOpen] = useState(false)
  const [seenId, setSeenId] = useState<string | null>(null)
  // The message whose sheet of actions is open (touch).
  const [actionId, setActionId] = useState<string | null>(null)
  const [actionsKnown, setActionsKnown] = useState(false)
  const openActions = useCallback((id: string) => { setPickerId(null); setActionId(id); setActionsKnown(true); rememberChatActions() }, [])
  const [seenCheck, setSeenCheck] = useState<'checking' | 'done' | 'failed'>('checking')
  const [seenAgain, setSeenAgain] = useState(0)
  const [mentionCursor, setMentionCursor] = useState(0)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  const [documentVisible, setDocumentVisible] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  // The list inside the pane, watched for changes of height.
  const [list, setList] = useState<HTMLDivElement | null>(null)
  const stickToBottom = useRef(true)
  // Just opened: a room with unread messages is shown from the oldest of them,
  // until the officer scrolls or that place is settled.
  const opening = useRef(true)
  const openingPages = useRef(0)
  const previousIds = useRef(new Set<string>())
  const previousNewest = useRef<{ id: string; created_at: string } | null>(null)
  const previousRoom = useRef(roomKey)
  // How far above the end of the list the officer is reading, and the oldest
  // message drawn: earlier messages are added above that place, not over it.
  const fromEnd = useRef(0)
  const oldestDrawn = useRef<string | null>(null)
  const marked = useRef(new Set<string>())
  const highlightDone = useRef(false)
  // The message a notification linked to is picked out for a moment, then
  // looks like any other: it is not an unread marker.
  const [flashId, setFlashId] = useState<string | null>(null)
  // The linked message was looked for further back; it is older than that.
  const lookedBack = useRef(false)
  const [furtherBack, setFurtherBack] = useState(false)
  const canDocument = maySendDocuments && chat.allowed && !editingMessage && !photo && !failedMessage && !sending && chat.connection !== 'offline'
  const addDocuments = (files: File[]) => { setTrayOpen(true); setRefusal(uploads.add(files)) }
  const typing = useChatTyping(roomKey, chat.me?.id, chat.members, chat.allowed && chat.connection !== 'offline')
  const admin = isPlatformAdministrator(chat.me?.role, chat.me?.has_admin_access)
  // Moderators: executives and admins everywhere, a team's head in its team
  // room, an Oscar's head in its Oscar room (the server checks again).
  const { memberships } = useMyUnitMemberships()
  const oscarSlug = oscarSlugFromChatTeam(team)
  const canModerate = admin || (oscarSlug
    ? memberships.some(row => row.slug === oscarSlug && row.access_level === 'head')
    : Boolean(team && chat.me?.team === team && chat.me?.is_team_head))
  const beforeCursor = draft.slice(0, mentionCursor)
  const token = !editingMessage && mentionOpen ? beforeCursor.match(/(?:^|\s)(@@?)([^@\n]{0,40})$/u) : null
  const mentionQuery = token?.[2].toLocaleLowerCase()
  const restrictedToken = token?.[1] === '@@'
  const candidates = useMemo(() => {
    if (mentionQuery === undefined) return []
    const others = chat.members.filter(member => member.id !== chat.me?.id)
    const named = others.filter(member => member.full_name && plainName(member.full_name).includes(plainName(mentionQuery)))
    // "@all" mentions everyone in the room. Not offered for "@@": a restricted
    // message is for the few people named in it.
    const everyone = !restrictedToken && others.length > 0 && everyoneOptionMatches(mentionQuery)
      ? [{ id: ALL_MENTION_ID, full_name: ALL_MENTION_NAME, role: null, oscar: null, photo_url: null, is_online: false, last_seen: null, accessType: 'member' } as typeof others[number]]
      : []
    return [...everyone, ...named].slice(0, 5)
  }, [chat.members, chat.me?.id, mentionQuery, restrictedToken])
  const othersInRoom = chat.members.filter(member => member.id !== chat.me?.id).length
  // Trimmed once for both the filter and the highlight: phone keyboards add a
  // space after a suggested word. The sender's name counts as a match too.
  const searchTerm = search.trim()
  const visibleMessages = useMemo(() => {
    const term = searchTerm.toLocaleLowerCase()
    return term ? chat.messages.filter(message => `${message.users.full_name}\n${message.content}`.toLocaleLowerCase().includes(term)) : chat.messages
  }, [chat.messages, searchTerm])
  // The "unread messages" line, as on WhatsApp. It belongs to one viewing of
  // the room: worked out once when the room comes on screen, it stays put
  // while new messages arrive and goes when the officer sends a message. A
  // new viewing starts when the officer comes back to the app (or the
  // history is read again after a lost connection); it only ever counts
  // messages newer than the last one read here, so the line never returns
  // for messages already read.
  const [unreadLine, setUnreadLine] = useState<UnreadLine | null>(null)
  const viewing = useRef(false)
  const readThrough = useRef<ReadThrough | null>(null)
  // The newest message when the line was placed, for moving it up with an earlier page.
  const lineThrough = useRef<ReadThrough | null>(null)
  const seenRefresh = useRef(chat.refreshes)
  const lineRef = useRef<HTMLDivElement>(null)
  const [lineAbove, setLineAbove] = useState(false)
  const seenLine = useRef<string | null>(null)
  const unreadLineIndex = unreadLine ? visibleMessages.findIndex(message => message.id === unreadLine.id) : -1
  const onlineCount = chat.members.filter(member => member.is_online).length
  const memberNames = useMemo(() => new Map(chat.members.filter(member => member.full_name).map(member => [member.id, member.full_name as string])), [chat.members])
  const memberPhotos = useMemo(() => new Map(chat.members.map(member => [member.id, member.photo_url])), [chat.members])
  const pinnedIds = useMemo(() => new Set(pins.map(pin => pin.message_id)), [pins])
  const messageMap = useMemo(() => new Map(chat.messages.map(message => [message.id, message])), [chat.messages])
  const activeMentions = mentions.filter(mention => mentionPattern(mention).test(draft))
  const restricted = editingMessage ? Boolean(editingMessage.is_private) : activeMentions.some(mention => mention.restricted)
  const { markRead, readSeen } = chat
  // The list of readers is asked for when it is opened, and kept fresh while open.
  useEffect(() => {
    if (!seenId) return
    let open = true
    const check = () => void readSeen(seenId).then(ok => { if (open) setSeenCheck(ok ? 'done' : 'failed') })
    check()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') check() }, SEEN_REFRESH_MS)
    return () => { open = false; clearInterval(timer); setSeenCheck('checking') }
  }, [seenId, readSeen, seenAgain])
  const seenReactions = seenId ? chat.reactions[seenId] : undefined
  const seenReacted = useMemo(() => (seenReactions ?? NO_REACTIONS).flatMap(reaction => reaction.userIds), [seenReactions])

  useLayoutEffect(() => {
    if (chat.denied) {
      if (draftKey) { conversationDrafts.delete(draftKey); revokedDrafts.add(draftKey) }
      restoredDraftContext.current = draftContext
      failedMessageRef.current = null
      setDraft(''); setMentions(previous => previous.length ? [] : previous)
      setReplyTo(null); setEditingMessage(null); setSetAside(null); setFailedMessage(null)
      setPhoto(previous => { releasePhoto(previous); return null })
      return
    }
    if (draftKey && chat.allowed) revokedDrafts.delete(draftKey)
    if (restoredDraftContext.current !== draftContext) {
      restoredDraftContext.current = draftContext
      const saved = draftKey ? conversationDrafts.get(draftKey) : undefined
      setDraft(saved?.draft ?? initialMessage ?? ''); setMentions(saved?.mentions ?? [])
      setReplyTo(saved?.replyTo ?? null); setEditingMessage(saved?.editingMessage ?? null)
      setSetAside(saved?.setAside ?? null); setPhoto(saved?.photo ?? null)
      failedMessageRef.current = saved?.failedMessage ?? null
      setFailedMessage(saved?.failedMessage ?? null)
      return
    }
    if (!draftKey) return
    if (!draft && !failedMessage && !replyTo && !editingMessage && !setAside && !photo) conversationDrafts.delete(draftKey)
    else conversationDrafts.set(draftKey, { draft, mentions, replyTo, editingMessage, setAside, photo, failedMessage })
  }, [draftKey, draftContext, draft, mentions, replyTo, editingMessage, setAside, photo, failedMessage, initialMessage, chat.allowed, chat.denied])

  // The workspace keys conversations by room. This also protects standalone callers.
  useEffect(() => {
    if (previousRoom.current === roomKey) return
    previousRoom.current = roomKey
    previousIds.current.clear(); marked.current.clear(); highlightDone.current = false
    previousNewest.current = null
    viewing.current = false; readThrough.current = null
    lookedBack.current = false
    setAtBottom(true); setUnreadCount(0); setUnreadLine(null); setFlashId(null); setFurtherBack(false)
    setJumpId(null); setFinding(null)
    stickToBottom.current = true
    opening.current = true; openingPages.current = 0
  }, [roomKey])

  useLayoutEffect(() => {
    // Hidden, or the history is being read again: the next sight of the room is a new viewing.
    if (!documentVisible || chat.loading) { viewing.current = false; return }
    if (chat.fromMemory) {
      // The best place these messages can give; the read on its way corrects it.
      viewing.current = false
      if (opening.current && chat.unreadAtOpen) setUnreadLine(unreadLineFor(chat.messages, chat.me?.id, { readThrough: null, unreadAtOpen: chat.unreadAtOpen }))
      return
    }
    const refreshed = seenRefresh.current !== chat.refreshes
    seenRefresh.current = chat.refreshes
    if (viewing.current && refreshed && readThrough.current) {
      // The history was read again under the officer's eyes: mark what was missed.
      const missed = unreadLineFor(chat.messages, chat.me?.id, { readThrough: readThrough.current, unreadAtOpen: 0 })
      if (missed) setUnreadLine(missed)
      return
    }
    if (viewing.current || chat.unreadAtOpen === null || !chat.messages.length) return
    viewing.current = true
    lineThrough.current = newestSaved(chat.messages)
    const line = unreadLineFor(chat.messages, chat.me?.id, { readThrough: readThrough.current, unreadAtOpen: chat.unreadAtOpen, hasMore: chat.hasMore })
    setUnreadLine(line)
    if (!line) opening.current = false
    // Opening the room read everything in it.
    readThrough.current ??= newestSaved(chat.messages)
  }, [documentVisible, chat.loading, chat.fromMemory, chat.unreadAtOpen, chat.messages, chat.me?.id, chat.refreshes, chat.hasMore])

  // An earlier page came in while the line said "more above": it moves up.
  const oldestId = chat.messages[0]?.id
  useLayoutEffect(() => {
    // Or nothing older remains after all, so it no longer says "more above".
    if (!unreadLine?.more || (unreadLine.id === oldestId && chat.hasMore) || !lineThrough.current) return
    setUnreadLine(movedUpLine(unreadLine, chat.messages, chat.me?.id, lineThrough.current, chat.hasMore))
  }, [unreadLine, oldestId, chat.messages, chat.me?.id, chat.hasMore])

  const measureLine = useCallback(() => {
    const line = lineRef.current, pane = paneRef.current
    if (!line || !pane) { setLineAbove(false); return }
    const at = line.getBoundingClientRect(), view = pane.getBoundingClientRect()
    const above = at.bottom < view.top
    // Once the officer has been at the line, the way to it is not offered again
    // on the way back down.
    if (!above && at.top < view.bottom) seenLine.current = line.dataset.line ?? null
    setLineAbove(above && seenLine.current !== line.dataset.line)
  }, [])

  useLayoutEffect(() => {
    const before = oldestDrawn.current
    oldestDrawn.current = chat.messages[0]?.id ?? null
    const pane = paneRef.current
    if (!pane) return
    const line = lineRef.current
    if (opening.current && !highlightId && unreadLine && line) {
      pane.scrollTop += line.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8
      // Few enough to fit: that is the newest message too.
      const bottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 60
      stickToBottom.current = bottom
      setAtBottom(bottom)
      // The button to the newest message says how many are waiting below.
      setUnreadCount(bottom ? 0 : unreadLine.count)
      previousIds.current = new Set(chat.messages.map(message => message.id))
      if (!chat.fromMemory && !unreadLine.more) opening.current = false
    } else if (stickToBottom.current) pane.scrollTop = pane.scrollHeight
    else if (before && before !== oldestDrawn.current && chat.messages.some(message => message.id === before)) pane.scrollTop = pane.scrollHeight - fromEnd.current
    fromEnd.current = pane.scrollHeight - pane.scrollTop
    measureLine()
  }, [chat.messages, chat.loading, chat.fromMemory, unreadLine, highlightId, measureLine])

  // At the newest message means staying there. The pane shrinks when the
  // keyboard, a reply bar or a photo opens, and the list grows when reactions
  // or pictures arrive; neither is a scroll, so the newest message slid out of
  // sight while still being marked as read.
  useEffect(() => {
    const pane = paneRef.current
    if (!pane || !list || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) pane.scrollTop = pane.scrollHeight
      fromEnd.current = pane.scrollHeight - pane.scrollTop
      measureLine()
    })
    observer.observe(pane)
    observer.observe(list)
    return () => observer.disconnect()
  }, [list, measureLine])

  useEffect(() => {
    if (chat.loading) return
    const known = previousIds.current
    const newest = previousNewest.current
    if (known.size && newest && !stickToBottom.current) {
      const count = chat.messages.filter(message => !known.has(message.id) && message.sender_id !== chat.me?.id && compareChatMessages(message, newest) > 0).length
      if (count) setUnreadCount(previous => previous + count)
    }
    previousIds.current = new Set(chat.messages.map(message => message.id))
    previousNewest.current = chat.messages.at(-1) ?? null
  }, [chat.messages, chat.loading, chat.me?.id])

  // Open, in view and at the newest message: what arrives here is read as it
  // arrives, so the Chat badge and this room's marker do not count it.
  const reading = chat.allowed && !chat.fromMemory && atBottom && documentVisible
  useEffect(() => {
    if (!reading) return
    setChatRoomOnScreen(roomId)
    return () => clearChatRoomOnScreen(roomId)
  }, [reading, roomId])

  // Connecting is normal for a moment after opening, and messages show without
  // it. It is only mentioned when it takes long enough to matter.
  const joining = chat.connection !== 'connected' && chat.connection !== 'offline'
  const [slowToJoin, setSlowToJoin] = useState(false)
  useEffect(() => {
    if (!joining) { setSlowToJoin(false); return }
    const timer = setTimeout(() => setSlowToJoin(true), 5000)
    return () => clearTimeout(timer)
  }, [joining])
  // Older messages could not be read while scrolling: wait for a tap, not the next scroll.
  const earlierFailed = useRef(false)

  const writeReceipts = useRef<(() => void) | null>(null)
  const markFailures = useRef(0)
  const [markAgain, setMarkAgain] = useState(0)
  useEffect(() => {
    writeReceipts.current = null
    if (!reading) return
    const pending = marked.current
    const ids = chat.messages.filter(message => message.sender_id !== chat.me?.id && !message.read_by.includes(chat.me?.id || '') && !pending.has(message.id)).map(message => message.id)
    if (!ids.length) return
    ids.forEach(id => pending.add(id))
    // Read now, as far as the officer can tell: the marker and the badge
    // clear at once. The receipts follow in one call for a burst of messages.
    announceChatRoomRead(roomId, false)
    const through = newestSaved(chat.messages)
    const write = () => {
      writeReceipts.current = null
      void markRead(ids).then(() => {
        markFailures.current = 0
        if (through) readThrough.current = through
      }, () => {
        ids.forEach(id => pending.delete(id))
        // A few more tries, further apart; after that the next message, scroll or return to the app tries again.
        markFailures.current += 1
        if (markFailures.current <= 3) setTimeout(() => setMarkAgain(value => value + 1), 5000 * markFailures.current)
      })
    }
    writeReceipts.current = write
    const timer = setTimeout(write, 800)
    return () => { clearTimeout(timer); ids.forEach(id => pending.delete(id)) }
  }, [chat.messages, chat.me?.id, reading, markRead, roomId, markAgain])
  // Leaving the room within that moment still counts: the officer saw them.
  useEffect(() => () => { writeReceipts.current?.() }, [])

  useEffect(() => {
    const onVisible = () => setDocumentVisible(document.visibilityState === 'visible')
    onVisible()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // More unread than one page holds: a few earlier pages are read to reach the
  // oldest of them. Beyond that the "unread" button above the messages goes on.
  const { loadEarlier: readEarlierPage } = chat
  useEffect(() => {
    if (!opening.current || highlightId || !unreadLine?.more || !chat.hasMore || chat.loadingEarlier || chat.fromMemory) return
    // A page has just come in and the line is about to move up to it.
    if (unreadLine.id !== oldestId) return
    if (openingPages.current >= OPENING_PAGES) { opening.current = false; return }
    openingPages.current += 1
    readEarlierPage().catch(() => { opening.current = false })
  }, [unreadLine, oldestId, chat.hasMore, chat.loadingEarlier, chat.fromMemory, highlightId, readEarlierPage])

  // The message a notification linked to may be older than the page loaded:
  // look back a few pages for it, then ask.
  const { loadBackTo } = chat
  const linkedLoaded = Boolean(highlightId) && chat.messages.some(message => message.id === highlightId)
  useEffect(() => {
    if (!highlightId || chat.loading || chat.fromMemory || !chat.allowed || chat.error || linkedLoaded || highlightDone.current || lookedBack.current) return
    lookedBack.current = true
    loadBackTo(highlightId).then(result => {
      if (result === 'further') setFurtherBack(true)
      if (result !== 'gone') return
      highlightDone.current = true
      toast.info('That message is no longer in this chat.')
    }, () => setFurtherBack(true))
  }, [highlightId, chat.loading, chat.fromMemory, chat.allowed, chat.error, linkedLoaded, loadBackTo])

  /** Scrolls to a message and picks it out for a moment; false when it is not on the page. */
  const revealMessage = useCallback((id: string) => {
    opening.current = false
    const element = document.getElementById(`msg-${id}`)
    const pane = paneRef.current
    if (!element || !pane) return false
    pane.scrollTop += element.getBoundingClientRect().top - pane.getBoundingClientRect().top - 60
    // The linked message is often the newest one. Then this is still the
    // bottom of the room: what arrives next is followed and read as usual.
    const bottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 60
    stickToBottom.current = bottom
    fromEnd.current = pane.scrollHeight - pane.scrollTop
    setFurtherBack(false)
    setAtBottom(bottom)
    setFlashId(id)
    return true
  }, [])

  useEffect(() => {
    if (!highlightId || chat.loading || highlightDone.current) return
    if (revealMessage(highlightId)) highlightDone.current = true
  }, [highlightId, chat.loading, chat.messages, revealMessage])

  // A tap on a pin or a quoted message. One that is not on the page yet is
  // fetched first, and shown as soon as it arrives.
  useEffect(() => {
    if (jumpId && !chat.loading && revealMessage(jumpId)) setJumpId(null)
  }, [jumpId, chat.loading, visibleMessages, revealMessage])
  const loadedMessages = useRef(messageMap)
  useLayoutEffect(() => { loadedMessages.current = messageMap })
  const lookup = useRef(0)
  const showMessage = useCallback((id: string) => {
    // Only the latest tap counts: an earlier one still being looked for stops.
    const mine = ++lookup.current
    const wanted = () => lookup.current === mine
    // A search hides the messages that do not match it.
    setSearch(''); setSearchOpen(false)
    setFurtherBack(false)
    setJumpId(id)
    if (loadedMessages.current.has(id)) { setFinding(null); return }
    setFinding(id)
    loadBackTo(id, JUMP_PAGES, wanted).then(result => {
      if (!wanted()) return
      setFinding(null)
      if (result === 'further') setFurtherBack(true)
      if (result !== 'gone') return
      setJumpId(null)
      toast.info('That message is no longer in this chat.')
    }, () => {
      if (!wanted()) return
      setFinding(null); setJumpId(null)
      toast.error('That message could not load. Please retry.')
    })
  }, [loadBackTo])

  useEffect(() => {
    if (!flashId) return
    const timer = setTimeout(() => setFlashId(null), 2500)
    return () => clearTimeout(timer)
  }, [flashId])

  useLayoutEffect(() => {
    if (!textareaRef.current) return
    textareaRef.current.style.height = 'auto'
    textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`
  }, [draft])

  const scrollLatest = () => {
    opening.current = false
    stickToBottom.current = true
    setAtBottom(true); setUnreadCount(0)
    if (paneRef.current) paneRef.current.scrollTop = paneRef.current.scrollHeight
  }

  const goToUnreadLine = () => {
    opening.current = false
    const pane = paneRef.current, line = lineRef.current
    if (!pane || !line) return
    stickToBottom.current = false
    pane.scrollTop += line.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8
  }

  // An officer picked from "Online now". Who is in the room is only known once
  // its members have been read, and the box may hold a saved draft by then, so
  // the mention is added in a render of its own, after that draft is back.
  const mentionToSeed = useRef(initialMention)
  const [seededMention, setSeededMention] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => {
    const id = mentionToSeed.current
    if (!id || !draftKey || !chat.membersData) return
    mentionToSeed.current = undefined
    if (id === chat.me?.id) return
    const member = chat.members.find(item => item.id === id && !item.removed)
    if (!member?.full_name) { toast.info('That officer is not in this chat, so they cannot be mentioned here.'); return }
    setSeededMention({ id, name: member.full_name })
  }, [draftKey, chat.membersData, chat.members, chat.me?.id])
  useEffect(() => {
    if (!seededMention) return
    setSeededMention(null)
    // A message being edited keeps its audience; nothing is added to it.
    if (editingMessage) return
    const next = withMention(draft, mentions, seededMention)
    setDraft(next.draft); setMentions(next.mentions); setMentionOpen(false)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(next.draft.length, next.draft.length)
    })
  }, [seededMention, editingMessage, draft, mentions])

  const pickMention = (member: typeof chat.members[number]) => {
    if (!token || !member.full_name) return
    const start = mentionCursor - token[2].length - token[1].length
    const text = `${token[1]}${member.full_name} `
    setDraft(draft.slice(0, start) + text + draft.slice(mentionCursor).replace(/^ /, ''))
    setMentions(previous => [...previous.filter(item => item.id !== member.id), { id: member.id, name: member.full_name!, restricted: token[1] === '@@' }])
    setMentionOpen(false)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(start + text.length, start + text.length)
    })
  }

  const deliver = async (message: UnsentMessage, retry = false) => {
    if (sendingRef.current || !chat.allowed || (failedMessageRef.current && !retry)) return
    sendingRef.current = true; setSending(true)
    // Answering means the officer has read the room: the unread line goes.
    setUnreadLine(null)
    let outgoing = message
    try {
      if (message.staged && !message.photo) {
        if (!photoRoom || !chat.me) throw new Error('Photos cannot be sent here.')
        setUploading(message)
        stickToBottom.current = true; setAtBottom(true)
        const attached: ChatPhoto = await uploadChatPhoto(photoRoom, chat.me.id, message.id, message.staged)
        // The preview link stays alive: the sent bubble shows it until a signed link is needed.
        outgoing = { ...message, photo: attached }
        setUploading(null)
      }
      const { staged: _staged, ...ready } = outgoing
      await chat.sendMessage(ready)
      if (retry) {
        failedMessageRef.current = null; setFailedMessage(null)
        const saved = draftKey ? conversationDrafts.get(draftKey) : undefined
        if (saved?.failedMessage?.id === message.id) conversationDrafts.set(draftKey!, { ...saved, failedMessage: null })
      }
      stickToBottom.current = true
      scrollLatest()
    } catch (error) {
      // An upload that did go through is not repeated by Retry.
      failedMessageRef.current = outgoing
      setFailedMessage(outgoing)
      if (draftKey && !revokedDrafts.has(draftKey)) {
        conversationDrafts.set(draftKey, { ...NO_DRAFT, ...conversationDrafts.get(draftKey), failedMessage: outgoing })
      }
      // What was typed next stays in the box until the failed one is dealt with.
      setQueued(false)
      sendNextRef.current = false
      if (outgoing.staged && !outgoing.photo) {
        // A refusal (not a dropped connection) in a programme chat means the
        // database has not been given that room's photo rules yet.
        const refused = /^(?:program|papa|music)\//.test(photoRoom ?? '') && /row-level security|not authorized|unauthorized|403/i.test(String((error as { message?: unknown } | null)?.message ?? ''))
        toast.error(refused
          ? 'Photos in programme chats are not switched on yet. Your photo and caption are still here.'
          : 'The photo could not be uploaded. Your photo and caption are saved here to retry.')
        return
      }
      toast.error('Message not sent. Your message is saved here to retry.')
    } finally { sendingRef.current = false; setSending(false); setUploading(null)
      // Ready for the next message, unless the officer has opened something meanwhile.
      if (!document.documentElement?.hasAttribute('data-dialog-open')) textareaRef.current?.focus()
    }
  }

  // It did arrive, only later than the chat waited for: no longer unsent.
  const arrivedLate = Boolean(failedMessage && !sending && chat.messages.some(message => message.id === failedMessage.id && !message.pending))
  useEffect(() => {
    if (!arrivedLate) return
    failedMessageRef.current = null
    setFailedMessage(null)
  }, [arrivedLate])

  // What the box holds now, for callbacks that keep their identity or finish later.
  const composer = useRef<SetAside & { editing: string | null; setAside: SetAside | null }>({ draft, mentions, replyTo, editing: editingMessage?.id ?? null, setAside })
  useLayoutEffect(() => { composer.current = { draft, mentions, replyTo, editing: editingMessage?.id ?? null, setAside } })
  // The older message has been dealt with: what was being written comes back.
  const leaveEditing = () => {
    setEditingMessage(null); setMentionOpen(false)
    setDraft(setAside?.draft ?? ''); setMentions(setAside?.mentions ?? []); setReplyTo(setAside?.replyTo ?? null)
    setSetAside(null)
  }

  // The draft an unpicked name was already pointed out in.
  const offeredFor = useRef<string | null>(null)
  const send = async () => {
    if (sendingRef.current && (draft.trim() || photo || uploads.ready.length) && !uploads.busy && !editingMessage && !failedMessageRef.current) { sendNextRef.current = true; setQueued(true); return }
    setQueued(false)
    if ((!draft.trim() && !((photo || uploads.ready.length) && !editingMessage)) || (uploads.busy && !editingMessage) || sendingRef.current || failedMessageRef.current || !chat.allowed) return
    if (editingMessage) {
      if (draft.trim() === editingMessage.content.trim()) {
        leaveEditing()
        return
      }
      // Existing literal @@ text may remain, but an edit cannot introduce a
      // recipient or make a public message private: its audience is immutable.
      const originalMarkers: string[] = editingMessage.content.match(/@@[^\s@]*/gu) ?? []
      const introducedMarker = (draft.match(/@@[^\s@]*/gu) ?? []).some(marker => {
        const existing = originalMarkers.indexOf(marker)
        if (existing < 0) return true
        originalMarkers.splice(existing, 1)
        return false
      })
      if (introducedMarker) {
        toast.error('Editing keeps the original audience. Send a new message to use @@ restricted mentions.')
        return
      }
      sendingRef.current = true; setSending(true)
      try {
        await chat.editMessage(editingMessage.id, draft)
        // Reply or another Edit tapped while this was being saved has moved on already.
        if (composer.current.editing === editingMessage.id) leaveEditing()
      } catch { toast.error('This edit could not be saved. Your draft is still here.') }
      finally { sendingRef.current = false; setSending(false) }
      return
    }
    const unresolvedDraft = activeMentions.filter(mention => mention.restricted)
      .reduce((text, mention) => text.replace(mentionPattern(mention), '$1'), draft)
    if (/(?:^|\s)@@/u.test(unresolvedDraft)) {
      toast.error('Choose each @@ recipient from the suggestions before sending a restricted message.')
      return
    }
    // "@all", picked or simply typed, mentions everyone in the room.
    const everyone = mentionsEveryone(draft)
    if (everyone && activeMentions.some(mention => mention.restricted)) {
      toast.error('A restricted message is only for the people named with @@. Remove @all, or send it as an ordinary message.')
      return
    }
    // "@John" typed but not picked alerts nobody: offer him once, then send as it is.
    const unpicked = everyone ? null : unpickedMention(draft, activeMentions.map(mention => mention.name), chat.members.filter(member => member.id !== chat.me?.id))
    if (unpicked && offeredFor.current !== draft) {
      offeredFor.current = draft
      setMentionCursor(unpicked.end); setMentionIndex(0); setMentionOpen(true)
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(unpicked.end, unpicked.end)
      toast.info(`Choose ${unpicked.word} from the list to alert them, or send again to send it as it is.`)
      return
    }
    if (photo && (!photoRoom || !chat.me)) return
    const message: UnsentMessage = {
      id: newChatMessageId(), content: draft.trim() ? draft : uploads.ready.length ? CHAT_DOCUMENT_PLACEHOLDER : CHAT_PHOTO_PLACEHOLDER, mentions: mentionedIds({ picked: activeMentions.map(item => item.id), everyone, memberIds: chat.members.map(member => member.id), senderId: chat.me?.id }),
      isPrivate: activeMentions.some(item => item.restricted), replyId: replyTo?.id || null,
      ...(photo ? { staged: photo } : uploads.ready.length ? { documents: uploads.ready } : {}),
    }
    // The box is free for the next message from here on, upload or not.
    setDraft(''); setMentions([]); setReplyTo(null); setMentionOpen(false); setPhoto(null)
    uploads.sent(); setTrayOpen(false); setRefusal(null)
    await deliver(message)
  }
  // After each render: once the message in flight has gone, the one typed behind it follows.
  useEffect(() => {
    if (sending || !sendNextRef.current) return
    sendNextRef.current = false
    void send()
  })

  // These four go to every bubble, so they keep their identity while the
  // officer types: only the bubbles that changed are drawn again.
  const { deleteMessage, toggleReaction } = chat
  const remove = useCallback(async (id: string, permanently = false) => {
    try { await deleteMessage(id, permanently) }
    catch { toast.error('This message could not be removed. Please retry.') }
  }, [deleteMessage])
  const react = useCallback(async (id: string, emoji: string) => {
    try { await toggleReaction(id, emoji) }
    catch { toast.error('The reaction could not be saved. Please retry.') }
  }, [toggleReaction])
  const pinned = useRef(pins)
  useLayoutEffect(() => { pinned.current = pins })
  const changePin = useCallback(async (pin: ChatPin, on: boolean) => {
    try { await setPinned(pin, on); return true }
    catch { toast.error(on ? 'This message could not be pinned. Please retry.' : 'This message could not be unpinned. Please retry.'); return false }
  }, [setPinned])
  const unpin = useCallback(async (pin: ChatPin) => {
    if (await changePin(pin, false)) toast.success('Unpinned for everyone', { action: { label: 'Undo', onClick: () => { void changePin(pin, true) } } })
  }, [changePin])
  const meId = chat.me?.id
  const togglePin = useCallback(async (message: Message, on: boolean) => {
    const pin = pinOf(message, meId ?? null)
    if (!on) { await unpin(pin); return }
    const oldest = pinned.current.length >= MAX_CHAT_PINS ? pinned.current.at(-1) : undefined
    if (oldest && !await confirm({ title: 'Replace the oldest pin?', message: `A chat keeps ${MAX_CHAT_PINS} pinned messages. This one will take the place of “${pinPreview(oldest).slice(0, 80)}”.`, confirmText: 'Replace' })) return
    if (await changePin(pin, true)) toast.success('Pinned for everyone in this chat')
  }, [meId, confirm, changePin, unpin])
  // The box is about to hold something else: what was queued waits for a new tap on Send.
  const unqueue = () => { sendNextRef.current = false; setQueued(false) }
  const startReply = useCallback((message: Message) => {
    const now = composer.current
    unqueue()
    // The old message's words must not go out again as the reply.
    if (now.editing) { setEditingMessage(null); setDraft(now.setAside?.draft ?? ''); setMentions(now.setAside?.mentions ?? []); setSetAside(null) }
    setReplyTo(message)
    textareaRef.current?.focus()
  }, [])
  const startEdit = useCallback((message: Message) => {
    const now = composer.current
    unqueue()
    if (!now.editing) setSetAside({ draft: now.draft, mentions: now.mentions, replyTo: now.replyTo })
    setEditingMessage(message); setReplyTo(null); setDraft(message.content); setMentions([]); setMentionOpen(false)
    textareaRef.current?.focus()
  }, [])
  const mayEdit = (message: Message) => message.sender_id === chat.me?.id && !message.deleted_at && !chatPhotoOf(message.attachments) && Date.now() - Date.parse(message.created_at) < 180_000
  const maySeeWhoSaw = (message: Message) => !message.deleted_at && canSeeWhoSaw({ isOwn: message.sender_id === chat.me?.id, canModerate, role: chat.me?.role, hasAdminAccess: chat.me?.has_admin_access })
  const mayPinThis = (message: Message) => mayPin && !message.is_private && !message.deleted_at
  const askToRemove = async (message: Message) => {
    const asked = message.deleted_at
      ? { title: 'Remove message permanently?', message: 'It is erased for everyone and cannot be brought back.', confirmText: 'Remove', variant: 'destructive' as const }
      : { title: 'Delete message?', message: 'It is removed for everyone in this chat.', confirmText: 'Delete', variant: 'destructive' as const }
    if (await confirm(asked)) await remove(message.id, Boolean(message.deleted_at))
  }
  const acting = actionId ? messageMap.get(actionId) ?? null : null
  const loadEarlier = async () => {
    earlierFailed.current = false
    try { await chat.loadEarlier() }
    catch { earlierFailed.current = true; toast.error('Earlier messages could not load. Please retry.') }
  }

  return (
    <div
      onDragOver={event => { if (canDocument && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setTrayOpen(true); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={event => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); setDragging(false); if (canDocument) addDocuments(Array.from(event.dataTransfer.files)) }}
      className={cn('relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-card', embedded ? 'h-full' : 'h-[min(42rem,calc(100dvh-12rem))] min-h-72 rounded-2xl border')}>
      <header className="flex min-h-[3.75rem] flex-none items-center gap-2.5 border-b px-2 sm:px-3">
        {onBack && <button type="button" aria-label="Back to all chats" onClick={onBack} className="-mr-1.5 flex h-11 w-10 shrink-0 items-center justify-center rounded-full text-foreground active:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><ChevronLeft aria-hidden="true" className="h-6 w-6" /></button>}
        {avatar ?? <span aria-hidden="true" className="ml-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Hash className="h-5 w-5" /></span>}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold leading-5">{roomLabel}</h2>
          <p role="status" className="truncate text-[13px] leading-[1.125rem] text-muted-foreground">
            {chat.connection === 'offline' ? <><WifiOff aria-hidden="true" className="mr-1 inline h-3 w-3" />Offline</> : chat.updating ? 'Updating…' : joining && slowToJoin ? 'Connecting…'
              : [roomDetail, chat.members.length > 0 && `${chat.members.length} ${chat.members.length === 1 ? 'member' : 'members'}`, onlineCount > 0 && `${onlineCount} online`].filter(Boolean).join(' · ') || '\u00a0'}
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          <Button ref={searchButtonRef} variant="ghost" size="icon" className="h-10 w-10 rounded-full" aria-label="Search this conversation" title="Search this conversation" aria-expanded={searchOpen} onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}><Search aria-hidden="true" className="h-5 w-5" /></Button>
          <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full" aria-label={`${membersLabel} of ${roomLabel}`} title={membersLabel} onClick={() => onOpenMembers ? onOpenMembers() : setMembersOpen(true)}><Users aria-hidden="true" className="h-5 w-5" /></Button>
          {actions}
        </div>
      </header>

      {searchOpen && <div className="flex flex-none items-center gap-1 border-b px-2 py-2 sm:px-3">
        <div className="relative min-w-0 flex-1"><Search aria-hidden="true" className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input autoFocus aria-label="Search messages" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); closeSearch() } }} placeholder="Search messages" className="h-10 rounded-full border-0 bg-muted/70 pl-10 text-base shadow-none dark:bg-white/[0.07] focus-visible:ring-2 focus-visible:ring-primary/40 sm:text-sm" /></div>
        <Button variant="ghost" className="h-10 rounded-full px-3" onClick={closeSearch}>Cancel</Button>
      </div>}

      {!chat.loading && <ChatPinnedBar pins={pins} names={memberNames} findingId={finding} onOpen={showMessage} onUnpin={mayPin ? pin => void unpin(pin) : undefined} />}

      {!chat.loading && !chat.denied && chat.messages.length > 0 && <ChatActionsHint known={actionsKnown} />}

      {chat.connection === 'offline' && <div role="status" className="border-b bg-amber-500/5 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">No connection just now. A message that cannot go stays here so you can send it again.</div>}

      {chat.behind && !chat.updating && chat.connection !== 'offline' && <div role="status" className="flex flex-none items-center justify-between gap-3 border-b bg-warning/10 px-4 py-1.5 text-xs"><span>{chat.unchecked ? 'TCNP could not check this room just now, so you cannot send yet.' : 'The newest messages could not load. These may be out of date.'}</span><Button variant="outline" size="sm" className="shrink-0" onClick={chat.retry}>Retry</Button></div>}
      {furtherBack && <div role="status" className="flex flex-none items-center gap-2 border-b bg-muted/40 px-4 py-1.5 text-xs"><span className="min-w-0 flex-1">That message is further back.</span>{chat.hasMore && <Button variant="outline" size="sm" className="shrink-0" disabled={chat.loadingEarlier} onClick={() => void loadEarlier()}>{chat.loadingEarlier && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}Load earlier</Button>}<button type="button" aria-label="Stop looking for that message" onClick={() => { highlightDone.current = true; setJumpId(null); setFurtherBack(false) }} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X className="h-4 w-4" aria-hidden="true" /></button></div>}

      {/* The pane and its "Jump to latest" button share a frame, so the button
          always sits just above the composer, however tall the composer gets
          (a failed message, a reply or an edit bar). */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={paneRef} role="log" aria-label={`${roomLabel} messages`} aria-live="polite" aria-busy={chat.loading} onWheel={() => { opening.current = false }} onTouchMove={() => { opening.current = false }} onPointerDown={() => { opening.current = false }} onKeyDown={() => { opening.current = false }} onScroll={() => {
        const pane = paneRef.current
        if (!pane) return
        const bottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 60
        stickToBottom.current = bottom; setAtBottom(bottom)
        fromEnd.current = pane.scrollHeight - pane.scrollTop
        if (bottom) setUnreadCount(0)
        // Nearing the oldest message: the ones before it are fetched before the officer gets there.
        else if (pane.scrollTop < 600 && !opening.current && chat.hasMore && !chat.loadingEarlier && !searchTerm && !earlierFailed.current) void loadEarlier()
        measureLine()
      }} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/40 px-3 py-4 sm:px-6">
        {chat.loading ? (
          <div className="space-y-5 py-4" aria-label="Loading messages"><div className="skeleton h-14 w-3/5 rounded-2xl" /><div className="skeleton ml-auto h-20 w-2/3 rounded-2xl" /><div className="skeleton h-14 w-1/2 rounded-2xl" /></div>
        ) : chat.denied ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"><LockKeyhole className="h-8 w-8 text-muted-foreground" /><div><h3 className="font-semibold">This room is no longer available</h3><p className="mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">You may have been removed, or the program was archived. Ask an executive to add you to an open chat.</p></div></div>
        ) : chat.error ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 text-center"><AlertCircle className="h-7 w-7 text-muted-foreground" /><p className="max-w-xs text-sm text-muted-foreground">{chat.error}</p><Button variant="outline" onClick={chat.retry}>Retry connection</Button></div>
        ) : visibleMessages.length === 0 && !uploading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"><MessageSquare aria-hidden="true" className="h-8 w-8 text-muted-foreground/60" /><div><h3 className="text-sm font-semibold">{searchTerm ? 'No messages match your search' : 'Start the conversation'}</h3><p className="mt-1 max-w-xs text-sm leading-relaxed text-muted-foreground">{searchTerm ? (chat.hasMore ? 'Only the messages loaded so far were searched. Load earlier messages to search further back, or try another name or phrase.' : 'Try another name or phrase.') : 'Share an update, ask a question, or mention someone in this room.'}</p></div>{searchTerm && <div className="flex flex-wrap items-center justify-center gap-2">{chat.hasMore && <Button variant="outline" disabled={chat.loadingEarlier} onClick={() => void loadEarlier()}>{chat.loadingEarlier && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}Load earlier</Button>}<Button variant="ghost" onClick={closeSearch}>Clear search</Button></div>}</div>
        ) : (
          <div ref={setList} className="w-full pb-1">
            {chat.hasMore && <div className="pb-4 text-center"><Button variant="ghost" size="sm" disabled={chat.loadingEarlier} onClick={() => void loadEarlier()}>{chat.loadingEarlier && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}Load earlier messages</Button></div>}
            {visibleMessages.map((message, index) => {
              const unreadStart = !searchTerm && index === unreadLineIndex
              const previous = visibleMessages[index - 1]
              const dateChange = !previous || !isSameDay(new Date(previous.created_at), new Date(message.created_at))
              const first = dateChange || previous.sender_id !== message.sender_id || Date.parse(message.created_at) - Date.parse(previous.created_at) > 300_000
              return (
                <div key={message.id}>
                  {unreadStart && unreadLine && <div ref={lineRef} data-line={unreadLine.id} role="separator" aria-label={`${unreadLine.count} unread ${unreadLine.count === 1 ? 'message' : 'messages'}`} className="mb-4 mt-5 flex items-center gap-3"><span className="h-px flex-1 bg-primary/40" /><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{unreadLine.count} unread {unreadLine.count === 1 ? 'message' : 'messages'}{unreadLine.more ? ', more above' : ''}</span><span className="h-px flex-1 bg-primary/40" /></div>}
                  {dateChange && <div className="mb-4 mt-6 flex items-center justify-center"><span className="rounded-full bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-xs">{dayLabel(message.created_at)}</span></div>}
                  <MessageBubble msg={message} isFirst={first} isOwn={message.sender_id === chat.me?.id} displayName={message.users.full_name} photoUrl={memberPhotos.get(message.sender_id)} isEditable={mayEdit(message)}
                    repliedMsg={message.reply_to_id ? messageMap.get(message.reply_to_id) : null} msgReactions={chat.reactions[message.id] || NO_REACTIONS} isHighlighted={message.id === flashId} isPickerOpen={pickerId === message.id} searchQuery={searchTerm} currentUserRole={chat.me?.role || undefined} currentUserId={chat.me?.id} canModerate={canModerate}
                    setShowReactionPicker={setPickerId} openActions={openActions} memberNames={memberNames} showSeenBy={maySeeWhoSaw(message) ? setSeenId : undefined} isPinned={pinnedIds.has(message.id)} togglePin={mayPinThis(message) ? togglePin : undefined} showMessage={showMessage} handleReply={startReply} handleEdit={startEdit} handleDeleteMessage={remove} toggleReaction={react} confirm={confirm} />
                </div>
              )
            })}
            {uploading?.staged && <div role="status" className="mt-3 flex justify-end"><div className="max-w-[70%] rounded-2xl rounded-br-md bg-primary p-1 text-primary-foreground">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={uploading.staged.previewUrl} alt="" className="max-h-56 max-w-full rounded-xl object-cover" />
              {uploading.content !== CHAT_PHOTO_PLACEHOLDER && <p className="whitespace-pre-wrap px-2.5 pt-1.5 text-sm [overflow-wrap:anywhere]">{uploading.content}</p>}
              <p className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />Uploading photo</p>
            </div></div>}
          </div>
        )}
      </div>

      {lineAbove && unreadLine && !searchTerm && <button type="button" onClick={goToUnreadLine} className="absolute left-1/2 top-3 z-20 inline-flex min-h-11 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border bg-card px-4 text-xs font-semibold shadow-elevation-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:min-h-10"><ArrowUp className="h-4 w-4" aria-hidden="true" />{unreadLine.count} unread, go to first</button>}
      {!atBottom && <button type="button" onClick={scrollLatest} aria-label={unreadCount ? `Jump to latest, ${unreadCount} new` : 'Jump to latest messages'} className="absolute bottom-3 right-4 z-20 flex h-11 w-11 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-elevation-md hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><ArrowDown aria-hidden="true" className="h-5 w-5" />{unreadCount > 0 && <span aria-hidden="true" className="absolute -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground">{unreadLabel(unreadCount)}</span>}</button>}
      </div>

      <div className="flex-none border-t bg-card px-2 py-2 sm:px-4 sm:py-3">
        <div className="w-full">
          {failedMessage && (
            <div role="alert" className="mb-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-xs">
              <p className="font-semibold text-destructive">Message wasn’t sent</p>
              <p className="mt-0.5 truncate text-muted-foreground">{failedMessage.content}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="max-w-xs text-muted-foreground">Retry or discard this message before sending another.</p>
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" disabled={sending} onClick={() => { if (!failedMessage.photo) releasePhoto(failedMessage.staged); failedMessage.documents?.forEach(document => void deleteDocument(document.id).catch(() => undefined)); failedMessageRef.current = null; setFailedMessage(null) }}>Discard</Button>
                  <Button size="sm" variant="outline" disabled={sending || !chat.allowed} onClick={() => void deliver(failedMessage, true)}>Retry</Button>
                </div>
              </div>
            </div>
          )}
          {(replyTo || editingMessage) && <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border-l-2 border-primary bg-muted/40 px-3 py-2 text-xs"><div className="min-w-0"><p className="flex items-center gap-1.5 font-semibold text-primary">{editingMessage ? <Pencil className="h-3 w-3" /> : <CornerUpLeft className="h-3 w-3" />}{editingMessage ? 'Editing message' : `Replying to ${replyTo?.users.full_name}`}</p>{replyTo && <p className="mt-0.5 truncate text-muted-foreground">{replyTo.deleted_at ? 'Message removed' : replyTo.content}</p>}</div><button type="button" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-muted" aria-label={editingMessage ? 'Cancel editing' : 'Cancel reply'} onClick={() => { if (editingMessage) leaveEditing(); else setReplyTo(null) }}><X className="h-4 w-4" /></button></div>}
          {photo && !editingMessage && <div className="mb-2 flex items-center gap-3 rounded-2xl bg-muted/60 p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.previewUrl} alt="Photo ready to send" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
            <div className="min-w-0 flex-1 text-xs"><p className="font-semibold text-foreground">Photo ready to send</p><p className="mt-0.5 text-muted-foreground">Add a caption if you want one, then send.</p></div>
            <button type="button" onClick={dropPhoto} disabled={sending} aria-label="Remove photo" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X className="h-4 w-4" /></button>
          </div>}
          {!editingMessage && (trayOpen || uploads.items.length > 0) && <ChatDocumentTray uploads={uploads} refusal={refusal} onFiles={addDocuments} onClose={() => { setTrayOpen(false); setRefusal(null); textareaRef.current?.focus() }} dragging={dragging} sending={sending} chooseRef={chooseRef} />}
          {/* The message box: a rounded field that grows with the text, with
              the document and photo buttons inside it and a round send button beside it. */}
          <div className="relative flex items-end gap-2">
            <div className="flex min-w-0 flex-1 items-end rounded-3xl bg-muted/70 px-1 ring-1 ring-inset ring-border/60 transition-colors focus-within:bg-background focus-within:ring-2 focus-within:ring-primary/35">
            {maySendDocuments && !editingMessage && <Button type="button" variant="ghost" aria-label="Send documents" title="Send documents" aria-expanded={trayOpen || uploads.items.length > 0} disabled={!canDocument} className="h-11 w-11 shrink-0 rounded-full p-0 text-muted-foreground hover:bg-transparent hover:text-primary" onClick={() => { setTrayOpen(true); window.setTimeout(() => chooseRef.current?.focus(), 0) }}><Paperclip className="h-5 w-5" /></Button>}
            {canPhoto && !editingMessage && <>
              <input ref={photoInput} type="file" accept="image/*" className="hidden" tabIndex={-1} aria-hidden="true" onChange={event => void pickPhoto(event)} />
              <Button type="button" variant="ghost" aria-label={photo ? 'Choose a different photo' : 'Send a photo'} title="Send a photo" disabled={!chat.allowed || sending || stagingPhoto || Boolean(failedMessage) || uploads.items.length > 0} className="h-11 w-11 shrink-0 rounded-full p-0 text-muted-foreground hover:bg-transparent hover:text-primary" onClick={() => photoInput.current?.click()}>{stagingPhoto ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-[22px] w-[22px]" />}</Button>
            </>}
            <textarea ref={textareaRef} aria-label={editingMessage ? 'Edit message' : 'Write a message'} aria-autocomplete={editingMessage ? undefined : 'list'} aria-controls={candidates.length ? 'chat-mention-list' : undefined} aria-activedescendant={mentionOpen && candidates[mentionIndex] ? `chat-mention-${candidates[mentionIndex].id}` : undefined}
              value={draft} placeholder={chat.denied ? 'You don’t have access to this room' : (photo || uploads.items.length > 0) && !editingMessage ? 'Add a caption…' : 'Message'} maxLength={4000} rows={1} disabled={chat.denied || (!chat.allowed && Boolean(chat.error || chat.loading)) || (sending && Boolean(editingMessage))}
              onChange={event => { setDraft(event.target.value); setMentionCursor(event.target.selectionStart); setMentionIndex(0); setMentionOpen(!editingMessage); typing.announce() }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return
                if (candidates.length && mentionOpen) {
                  if (event.key === 'ArrowDown') { event.preventDefault(); setMentionIndex(index => (index + 1) % candidates.length); return }
                  if (event.key === 'ArrowUp') { event.preventDefault(); setMentionIndex(index => (index - 1 + candidates.length) % candidates.length); return }
                  if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pickMention(candidates[Math.min(mentionIndex, candidates.length - 1)]); return }
                  if (event.key === 'Escape') { setMentionOpen(false); return }
                }
                const coarse = window.matchMedia?.('(pointer: coarse)').matches
                if (event.key === 'Enter' && !event.shiftKey && !coarse) { event.preventDefault(); void send() }
              }}
              className={cn('block max-h-36 min-h-11 min-w-0 flex-1 resize-none bg-transparent py-2.5 pr-3 text-base leading-6 outline-none focus-visible:outline-none placeholder:text-muted-foreground disabled:opacity-50 sm:text-sm', (maySendDocuments || canPhoto) && !editingMessage ? 'pl-1' : 'pl-3.5')} />
            </div>
            <Button type="button" aria-label={editingMessage ? 'Save edited message' : 'Send message'} disabled={!chat.allowed || (!draft.trim() && !((photo || uploads.ready.length > 0) && !editingMessage)) || (uploads.busy && !editingMessage) || (sending && Boolean(editingMessage)) || stagingPhoto || Boolean(failedMessage)} aria-busy={sending} className="h-11 w-11 shrink-0 rounded-full p-0 shadow-sm transition-transform active:scale-95 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none" onMouseDown={event => event.preventDefault()} onClick={() => void send()}>{queued || (sending && editingMessage) ? <Loader2 className="h-5 w-5 animate-spin" /> : editingMessage ? <Check className="h-5 w-5" /> : <Send className="h-5 w-5 -translate-x-px translate-y-px" />}</Button>
            {mentionOpen && candidates.length > 0 && <div id="chat-mention-list" role="listbox" aria-label={token?.[1] === '@@' ? 'Restricted message recipients' : 'Mention a participant'} className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-xl border bg-popover p-1 shadow-elevation-lg"><p className="px-3 py-2 text-xs font-medium text-muted-foreground">{token?.[1] === '@@' ? 'Mentioned participants, executives and admins can read this message' : 'Mention a participant'}</p>{candidates.map((member, index) => <button type="button" role="option" id={`chat-mention-${member.id}`} aria-selected={index === mentionIndex} key={member.id} onMouseDown={event => event.preventDefault()} onClick={() => pickMention(member)} onMouseEnter={() => setMentionIndex(index)} className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left', index === mentionIndex ? 'bg-primary/10 ring-1 ring-inset ring-primary/40' : 'hover:bg-muted/50')}>{member.id === ALL_MENTION_ID ? <><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Users aria-hidden="true" className="h-4 w-4" /></span><span className="min-w-0"><span className="block truncate text-sm font-medium">@all</span><span className="block text-xs text-muted-foreground">Mention everyone in this chat ({othersInRoom})</span></span></> : <><ChatPersonAvatar name={member.full_name} photo={member.photo_url} /><span className="min-w-0"><span className="block truncate text-sm font-medium">{member.full_name}</span><span className="block text-xs text-muted-foreground">{privilegedAccessLabel(member.role, member.accessType === 'admin') ? privilegedAccessLabel(member.role, member.accessType === 'admin') : (member.oscar || member.role || 'Room member').replaceAll('_', ' ')}</span></span></>}</button>)}</div>}
          </div>
          <div className="flex items-center justify-between gap-3 px-2 text-xs text-muted-foreground"><span aria-live="polite" className={cn('mt-1.5 min-w-0 empty:mt-0', editingMessage ? 'leading-relaxed' : 'truncate')}>{editingMessage ? 'Editing keeps the original audience. Send a new message to change it.' : queued ? 'This goes as soon as the message before it has gone.' : restricted ? <><LockKeyhole className="mr-1 inline h-3 w-3" />Only mentioned members, executives and admins can read this</> : typing.names.length ? `${typing.names.slice(0, 2).join(' and ')} ${typing.names.length > 1 ? 'are' : 'is'} typing…` : mentionsEveryone(draft) && !editingMessage ? <><Users className="mr-1 inline h-3 w-3" />Everyone in this chat will be mentioned</> : null}</span>{draft.length > 3600 && <span className="tabular-nums">{draft.length}/4000</span>}</div>
        </div>
      </div>

      <MessageActionsSheet message={acting} reactions={acting ? chat.reactions[acting.id] ?? NO_REACTIONS : NO_REACTIONS} myId={chat.me?.id} isPinned={Boolean(acting) && pinnedIds.has(acting!.id)}
        canDelete={Boolean(acting) && (acting!.deleted_at ? isPlatformAdministrator(chat.me?.role) : acting!.sender_id === chat.me?.id || canModerate)}
        onClose={() => setActionId(null)} onReact={(id, emoji) => { void react(id, emoji) }} onReply={startReply} onDelete={message => { void askToRemove(message) }}
        onSeenBy={acting && maySeeWhoSaw(acting) ? setSeenId : undefined} onEdit={acting && mayEdit(acting) ? startEdit : undefined} onTogglePin={acting && mayPinThis(acting) ? togglePin : undefined} />
      <SeenByDialog message={seenId ? messageMap.get(seenId) ?? null : null} isOwn={Boolean(seenId) && messageMap.get(seenId as string)?.sender_id === chat.me?.id} members={chat.members} reacted={seenReacted} check={seenCheck} onRetry={() => setSeenAgain(value => value + 1)} onClose={() => setSeenId(null)} />
      <Dialog open={membersOpen} onOpenChange={setMembersOpen}><DialogContent showClose={false} className="max-w-md"><button type="button" onClick={() => setMembersOpen(false)} aria-label="Close members and return to the chat" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><X className="h-5 w-5" aria-hidden="true" /></button><DialogHeader className="px-9 sm:pl-0 sm:pr-10"><DialogTitle>Room members</DialogTitle><DialogDescription>Executives and admins have access automatically. Other participants belong to this room.</DialogDescription></DialogHeader><div className="max-h-96 space-y-3 overflow-y-auto">{chat.members.map(member => <div key={member.id} className="flex items-center gap-3"><ChatPersonAvatar name={member.full_name} photo={member.photo_url} className="h-9 w-9" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{member.full_name || 'Officer'}</p><p className="text-xs text-muted-foreground">{privilegedAccessLabel(member.role, member.accessType === 'admin') ? privilegedAccessLabel(member.role, member.accessType === 'admin') : member.is_online ? 'Online' : 'Room member'}</p></div>{member.is_online && <Check className="h-4 w-4 text-emerald-600" />}</div>)}</div><Button type="button" variant="outline" className="mt-3 h-11 w-full" onClick={() => setMembersOpen(false)}>Back to chat</Button></DialogContent></Dialog>
    </div>
  )
}
