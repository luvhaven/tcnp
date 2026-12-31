import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { Smile, CornerUpLeft, Pencil, Trash2, Lock, Check, CheckCheck, Clock, Eye, Pin, PinOff } from 'lucide-react'
import { cn, isPlatformAdministrator } from '@/lib/utils'
import { splitChatLinks } from '@/lib/chat-links'
import { splitMentions } from '@/lib/chat-mention-text'
import { reactionNames } from '@/lib/chat-reaction-names'
import { chatPhotoCaption, chatPhotoOf } from '@/lib/chat-photos'
import { ChatPhoto } from './ChatPhoto'
import { chatDocumentCaption, chatDocumentsOf } from '@/lib/chat-documents'
import { ChatDocuments } from './ChatDocuments'
import { chatPollOf, type PollEntry } from '@/lib/chat-polls'
import { ChatPoll, type PollActions } from './ChatPoll'
import { ChatPersonAvatar } from './ChatPersonAvatar'

// Types (mirrored from ChatSystem to prevent circular dependencies while keeping it simple)
export type MessageUserMeta = {
    full_name: string
    oscar: string
    role: string
}

export type Message = {
    id: string
    sender_id: string
    content: string
    mentions: string[]
    read_by: string[]
    is_private: boolean
    created_at: string
    reply_to_id?: string | null
    is_archived?: boolean
    deleted_at?: string | null
    deleted_by_admin?: boolean
    edited_at?: string | null
    /** One photo (lib/chat-photos) or up to five documents (lib/chat-documents), or a poll (lib/chat-polls). */
    attachments?: unknown
    /** Shown the moment it is sent, while the server has not answered yet. */
    pending?: boolean
    users: MessageUserMeta
}

export type Reaction = { emoji: string; count: number; userIds: string[] }

export interface MessageBubbleProps {
    msg: Message
    /** Starts a run of messages from one person: their photo and name stand here. */
    isFirst: boolean
    isOwn: boolean
    displayName: string
    /** The sender's photo; their initials stand in without one. */
    photoUrl?: string | null
    isEditable: boolean
    repliedMsg: Message | null | undefined
    msgReactions: Reaction[]
    // Booleans rather than the shared ids, so only the affected bubble re-renders.
    isHighlighted: boolean
    isPickerOpen: boolean
    searchQuery: string
    currentUserRole: string | undefined
    currentUserId: string | undefined
    canModerate?: boolean
    // Actions
    setShowReactionPicker: (id: string | null) => void
    /** Room members' names by id, for showing who chose each emoji. */
    memberNames?: ReadonlyMap<string, string>
    /** Opens the list of who has seen this post; absent when this officer may not see it. */
    showSeenBy?: (id: string) => void
    /** Pins or unpins for everyone; absent when this officer may not, or the message cannot be pinned. */
    togglePin?: (msg: Message, pinned: boolean) => void
    isPinned?: boolean
    /** The votes in this message's poll, and what can be done with it. */
    pollEntry?: PollEntry
    pollActions?: PollActions
    /** May close any poll in this chat, not only their own. */
    managesPolls?: boolean
    /** Goes to another message in the chat, such as the one this answers. */
    showMessage?: (id: string) => void
    handleReply: (msg: Message) => void
    handleEdit: (msg: Message) => void
    handleDeleteMessage: (msgId: string, hardDelete?: boolean) => Promise<void>
    toggleReaction: (msgId: string, emoji: string) => Promise<void>
    confirm: (opts: any) => Promise<boolean>
}

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'] as const

function renderContent(content: string, searchQuery: string, isOwnBubble: boolean, mentioned: readonly string[]): React.ReactNode {
    // Links first, so an address is one tappable piece and an "@" inside it is
    // never mistaken for a mention.
    return splitChatLinks(content).map((segment, index) => segment.type === 'link'
        ? (
            <a
                key={`link-${index}`}
                href={segment.href}
                target="_blank"
                rel="noopener noreferrer"
                // The bubble toggles its action bar on tap; a link tap should only open the link.
                onClick={event => event.stopPropagation()}
                className={cn(
                    'rounded-sm underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isOwnBubble ? 'font-medium text-primary-foreground decoration-primary-foreground/70' : 'text-info decoration-info/60 hover:decoration-info',
                )}
            >
                {highlightSearch(segment.text, searchQuery, `link-${index}`)}
            </a>
        )
        : <React.Fragment key={`text-${index}`}>{renderText(segment.text, searchQuery, isOwnBubble, mentioned)}</React.Fragment>)
}

function highlightSearch(text: string, searchQuery: string, keyPrefix: string): React.ReactNode {
    if (!searchQuery || !text) return text
    const segs = text.split(new RegExp(`(${searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
    return segs.map((seg, j) => seg.toLowerCase() === searchQuery.toLowerCase()
        ? <mark key={`${keyPrefix}-${j}`} className="bg-yellow-300/80 dark:bg-yellow-500/50 text-foreground rounded px-0.5">{seg}</mark>
        : seg)
}

/** Only officers who were really mentioned are picked out: a name typed without choosing it alerted nobody. */
function renderText(content: string, searchQuery: string, isOwnBubble: boolean, mentioned: readonly string[]): React.ReactNode {
    return splitMentions(content, mentioned).map(({ type, text: part }, i) => {
        if (type === 'restricted') return <span key={i} className={cn('inline-flex items-center gap-0.5 rounded px-1 font-semibold', isOwnBubble ? 'bg-white/20' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300')}><Lock aria-hidden="true" className="inline h-3 w-3" />{part}</span>
        if (type === 'mention') return <span key={i} className={cn('rounded px-1 font-semibold', isOwnBubble ? 'bg-white/20' : 'bg-primary/10 text-primary')}>{part}</span>
        return <React.Fragment key={i}>{highlightSearch(part, searchQuery, String(i))}</React.Fragment>
    })
}

function safeFormatTime(dateStr?: string | null): string {
    if (!dateStr) return ''
    try {
        const d = new Date(dateStr)
        if (isNaN(d.getTime())) return ''
        return format(d, 'HH:mm')
    } catch {
        return ''
    }
}

const resolveDisplayName = (
    fullName?: string | null,
    oscar?: string | null,
    role?: string | null,
    fallback = 'Unknown User'
) => {
    for (const value of [fullName, oscar, role]) {
        if (typeof value !== 'string') continue
        const trimmed = value.trim()
        if (trimmed.length > 0) return trimmed
    }
    return fallback
}

export const getDisplayName = (users?: MessageUserMeta | null) =>
    resolveDisplayName(users?.full_name, users?.oscar, users?.role)

const NO_NAMES: ReadonlyMap<string, string> = new Map()

const actionButton = 'hit-area h-10 w-10 rounded-lg flex items-center justify-center text-muted-foreground transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:h-8 sm:w-8'

export const MessageBubble = memo(({
    msg,
    isFirst,
    isOwn,
    displayName,
    photoUrl,
    isEditable,
    repliedMsg,
    msgReactions,
    isHighlighted,
    isPickerOpen,
    searchQuery,
    currentUserRole,
    currentUserId,
    canModerate = isPlatformAdministrator(currentUserRole),
    setShowReactionPicker,
    showSeenBy,
    memberNames = NO_NAMES,
    togglePin,
    isPinned = false,
    pollEntry,
    pollActions,
    managesPolls = false,
    showMessage,
    handleReply,
    handleEdit,
    handleDeleteMessage,
    toggleReaction,
    confirm
}: MessageBubbleProps) => {
    // Touch screens have no hover, so a tap on the bubble reveals its actions instead.
    const [actionsOpen, setActionsOpen] = useState(false)
    const popupArea = useRef<HTMLDivElement>(null)
    // Who chose an emoji shows on hover or keyboard focus. Touch screens have
    // neither, so pressing and holding the emoji shows it there.
    const [heldEmoji, setHeldEmoji] = useState<string | null>(null)
    const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const heldJustNow = useRef(false)
    const cancelHold = () => { if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null } }
    const startHold = (emoji: string) => (event: React.PointerEvent) => {
        if (event.pointerType !== 'touch') return
        cancelHold()
        holdTimer.current = setTimeout(() => { heldJustNow.current = true; setHeldEmoji(emoji) }, 450)
    }
    useEffect(() => () => { if (holdTimer.current) clearTimeout(holdTimer.current) }, [])
    useEffect(() => {
        if (!heldEmoji) return
        const close = () => setHeldEmoji(null)
        document.addEventListener('pointerdown', close)
        return () => document.removeEventListener('pointerdown', close)
    }, [heldEmoji])

    // The emoji box and the action bar close on a click or tap anywhere else,
    // and on Escape. Before this the emoji box could only be closed by picking
    // an emoji.
    useEffect(() => {
        if (!isPickerOpen && !actionsOpen) return
        const onPointerDown = (event: PointerEvent) => {
            const target = event.target instanceof Element ? event.target : null
            if (target?.closest('[data-chat-popup]')) return
            if (isPickerOpen) setShowReactionPicker(null)
            // A tap on the bubble itself is left to the bubble, which toggles the bar.
            if (!target || !popupArea.current?.contains(target)) setActionsOpen(false)
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            if (isPickerOpen) setShowReactionPicker(null)
            setActionsOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('pointerdown', onPointerDown)
            document.removeEventListener('keydown', onKeyDown)
        }
    }, [isPickerOpen, actionsOpen, setShowReactionPicker])
    const mentionsMe = !isOwn && !!currentUserId && msg.mentions.includes(currentUserId)
    const canDelete = isOwn || canModerate
    const time = safeFormatTime(msg.created_at)
    const readCount = msg.read_by.filter(id => id !== msg.sender_id).length
    const photo = msg.deleted_at ? null : chatPhotoOf(msg.attachments)
    const caption = photo ? chatPhotoCaption(msg.content) : ''
    const mentioned = useMemo(() => msg.mentions.flatMap(id => memberNames.get(id) ?? []), [msg.mentions, memberNames])
    const documents = msg.deleted_at ? [] : chatDocumentsOf(msg.attachments)
    const poll = useMemo(() => msg.deleted_at ? null : chatPollOf(msg.attachments), [msg.deleted_at, msg.attachments])

    const bubbleClasses = isOwn
        ? cn('bg-primary text-primary-foreground', isFirst && 'rounded-tr-md')
        : cn('bg-card text-foreground border border-border/70', isFirst && 'rounded-tl-md', mentionsMe && 'border-primary/30 bg-primary/5')

    const toggleActionsOnTouch = () => {
        if (typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches) {
            setActionsOpen(open => !open)
        }
    }

    const closeAfter = (action: () => void) => () => {
        setActionsOpen(false)
        action()
    }

    const metaItems = (
        <>
            {isPinned && !msg.deleted_at && <Pin aria-label="Pinned" className="h-3 w-3" />}
            {!msg.deleted_at && msg.edited_at && <span className="italic">edited</span>}
            <time dateTime={msg.created_at}>{time}</time>
            {isOwn && !msg.deleted_at && (
                msg.pending
                    ? <Clock aria-label="Sending" className="h-3.5 w-3.5" />
                    : readCount > 0
                    ? <><CheckCheck aria-label={`Seen by ${readCount}`} className="h-3.5 w-3.5" /><span aria-hidden="true">{readCount}</span></>
                    : <Check aria-label="Sent" className="h-3.5 w-3.5" />
            )}
        </>
    )
    const meta = (
        <span
            className={cn(
                'float-right ml-3 mt-1.5 inline-flex translate-y-0.5 items-center gap-1 text-xs leading-none tabular-nums select-none',
                isOwn ? 'text-primary-foreground/75' : 'text-muted-foreground'
            )}
        >
            {metaItems}
        </span>
    )
    // Inside the bubble, above the words: who wrote it, who may read it, what it answers.
    const quoted = repliedMsg?.deleted_at ? 'Message removed' : repliedMsg?.content || 'Tap to see the message this answers'
    const heading = (isFirst && !isOwn) || msg.is_private || msg.reply_to_id ? (
        <>
            {!isOwn && (isFirst || msg.is_private) && (
                <span className="mb-0.5 flex flex-wrap items-center gap-x-2 text-[13px] font-semibold leading-5 text-primary">
                    {isFirst && <span>{displayName}</span>}
                    {msg.is_private && <span title="Visible to mentioned members, executives and admins" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"><Lock aria-hidden="true" className="h-3 w-3" />Restricted</span>}
                </span>
            )}
            {isOwn && msg.is_private && (
                <span className="mb-0.5 flex items-center gap-1 text-xs font-medium leading-5 text-primary-foreground/80">
                    <Lock aria-hidden="true" className="h-3 w-3 shrink-0" />Mentioned members, executives and admins only
                </span>
            )}
            {msg.reply_to_id && (
                <button type="button" title="Go to this message" onClick={event => { event.stopPropagation(); showMessage?.(msg.reply_to_id as string) }}
                    className={cn('mb-1.5 mt-0.5 block w-full min-w-0 rounded-lg border-l-[3px] px-2.5 py-1.5 text-left text-[13px] leading-[1.125rem] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1', isOwn ? 'border-primary-foreground/70 bg-primary-foreground/15 focus-visible:outline-primary-foreground' : 'border-primary bg-muted/70 focus-visible:outline-primary')}>
                    <strong className={cn('block font-semibold', !isOwn && 'text-primary')}>{repliedMsg ? getDisplayName(repliedMsg.users) : 'Earlier message'}</strong>
                    <span className={cn('line-clamp-2', isOwn ? 'text-primary-foreground' : 'text-muted-foreground')}>{quoted}</span>
                </button>
            )}
        </>
    ) : null
    // Over a photo sent without a caption, as on WhatsApp.
    const photoMeta = <span className="inline-flex items-center gap-1 text-xs leading-none tabular-nums select-none">{metaItems}</span>

    return (
        <div id={`msg-${msg.id}`}
            className={cn(
                // Wider by its own padding when picked out, so nothing shifts
                // when the highlight fades a moment later.
                'rounded-xl transition-[background-color,box-shadow] duration-700',
                // Close together within one person's run, clearly apart between people.
                isFirst ? 'mt-4' : 'mt-1',
                isHighlighted ? '-mx-2 w-[calc(100%+1rem)] bg-primary/5 px-2 ring-2 ring-primary/40' : 'w-full'
            )}
        >
          {/* The photo stands beside the first message of a run, by the name.
              Reactions hang from the bubble's bottom edge, below this row, so
              they are never read as a message from the person beside them. */}
          <div className={cn('flex w-full items-start gap-2', isOwn ? 'flex-row-reverse' : 'justify-start')}>
            {!isOwn && (isFirst ? <ChatPersonAvatar name={displayName} photo={photoUrl} /> : <div aria-hidden="true" className="w-8 shrink-0" />)}

            <div className={cn('flex flex-col relative min-w-0 max-w-[min(85%,36rem)] sm:max-w-[min(75%,36rem)]', isOwn ? 'items-end' : 'items-start')}>
                <div ref={popupArea} className="group/msg relative flex max-w-full flex-col">
                    <div
                        onClick={toggleActionsOnTouch}
                        className={cn(
                            'relative rounded-2xl text-[15px] sm:text-sm leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]',
                            photo ? 'p-1' : documents.length || poll ? 'p-1.5' : 'px-3 py-2',
                            bubbleClasses,
                            msg.is_private && !isOwn && 'border-l-4 border-l-amber-500',
                            msg.deleted_at && 'opacity-70'
                        )}
                    >
                        {mentionsMe && !msg.deleted_at && (
                            <span aria-label="You were mentioned" title="You were mentioned" className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold leading-none text-primary-foreground shadow-sm">@</span>
                        )}
                        {(photo || poll || documents.length > 0) && heading ? <span className="block px-2 pb-1.5 pt-1">{heading}</span> : heading}
                        {msg.deleted_at ? (
                            msg.deleted_by_admin ? (
                                <span className="italic text-xs">This message was removed by an admin</span>
                            ) : (
                                <span className="italic text-xs">This message was deleted</span>
                            )
                        ) : photo ? (
                            <>
                                <ChatPhoto photo={photo} sender={displayName} caption={caption} overlay={caption ? undefined : photoMeta} />
                                {caption && <span className="block px-2.5 pb-1.5 pt-1.5">{renderContent(caption, searchQuery, isOwn, mentioned)}{meta}</span>}
                            </>
                        ) : documents.length ? (
                            <>
                                <ChatDocuments documents={documents} sender={displayName} isOwn={isOwn} pending={msg.pending} />
                                {/* flow-root keeps the floated time inside the bubble. */}
                                <span className="flow-root px-2 pb-0.5 pt-1">{renderContent(chatDocumentCaption(msg.content), searchQuery, isOwn, mentioned)}{meta}</span>
                            </>
                        ) : poll ? (
                            <>
                                <ChatPoll messageId={msg.id} poll={poll} entry={pollEntry} userId={currentUserId} mayManage={isOwn || managesPolls} pending={msg.pending} actions={pollActions} />
                                <span className="flow-root px-2 pb-0.5">{meta}</span>
                            </>
                        ) : (
                            <span>{renderContent(msg.content, searchQuery, isOwn, mentioned)}</span>
                        )}
                        {!photo && !poll && !documents.length && meta}
                    </div>

                    {/* Nothing can be done to a message until the server has it. */}
                    {!msg.pending && (!msg.deleted_at || isPlatformAdministrator(currentUserRole)) && (
                        <div
                            data-chat-popup
                            className={cn(
                                // Sits on the bubble's top edge whatever its own height, so it never covers the words.
                                'absolute bottom-full -mb-0.5 z-20 flex gap-0.5 large-text:w-max large-text:max-w-[calc(100vw-4.5rem)] large-text:flex-wrap rounded-xl border bg-popover p-1 shadow-lg transition-opacity',
                                isOwn ? 'right-0' : 'left-0',
                                actionsOpen ? 'opacity-100' : 'pointer-events-none opacity-0 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
                            )}
                        >
                            {!msg.deleted_at ? (
                                <>
                                    <button type="button" aria-label="React" aria-expanded={isPickerOpen} onClick={() => setShowReactionPicker(isPickerOpen ? null : msg.id)} className={cn(actionButton, 'hover:bg-muted hover:text-foreground')}><Smile aria-hidden="true" className="h-4 w-4" /></button>
                                    <button type="button" aria-label="Reply" onClick={closeAfter(() => handleReply(msg))} className={cn(actionButton, 'hover:bg-muted hover:text-foreground')}><CornerUpLeft aria-hidden="true" className="h-4 w-4" /></button>
                                    {showSeenBy && <button type="button" aria-label="Seen by" title="Seen by" onClick={closeAfter(() => { setShowReactionPicker(null); showSeenBy(msg.id) })} className={cn(actionButton, 'hover:bg-muted hover:text-foreground')}><Eye aria-hidden="true" className="h-4 w-4" /></button>}
                                    {isEditable && <button type="button" aria-label="Edit" onClick={closeAfter(() => handleEdit(msg))} className={cn(actionButton, 'hover:bg-muted hover:text-foreground')}><Pencil aria-hidden="true" className="h-4 w-4" /></button>}
                                    {/* A tap leaves the focus on the button, which would keep this bar open. */}
                                    {togglePin && <button type="button" aria-label={isPinned ? 'Unpin' : 'Pin'} title={isPinned ? 'Unpin' : 'Pin for everyone'} onClick={event => { if (event.detail) event.currentTarget.blur(); setActionsOpen(false); setShowReactionPicker(null); togglePin(msg, !isPinned) }} className={cn(actionButton, 'hover:bg-muted hover:text-foreground')}>{isPinned ? <PinOff aria-hidden="true" className="h-4 w-4" /> : <Pin aria-hidden="true" className="h-4 w-4" />}</button>}
                                    {canDelete && <button type="button" aria-label="Delete" onClick={async (e) => { e.stopPropagation(); setActionsOpen(false); if (await confirm({ title: 'Delete message?', message: 'It is removed for everyone in this chat.', confirmText: 'Delete', variant: 'destructive' })) { void handleDeleteMessage(msg.id) } }} className={cn(actionButton, 'hover:bg-destructive/10 hover:text-destructive')}><Trash2 aria-hidden="true" className="h-4 w-4" /></button>}
                                </>
                            ) : (
                                <button type="button" aria-label="Remove permanently" onClick={async (e) => { e.stopPropagation(); setActionsOpen(false); if (await confirm({ title: 'Remove message permanently?', message: 'It is erased for everyone and cannot be brought back.', confirmText: 'Remove', variant: 'destructive' })) { void handleDeleteMessage(msg.id, true) } }} className={cn(actionButton, 'hover:bg-destructive/10 hover:text-destructive')}><Trash2 aria-hidden="true" className="h-4 w-4" /></button>
                            )}
                        </div>
                    )}

                    {isPickerOpen && (
                        <div data-chat-popup role="group" aria-label="Reactions" className={cn('absolute bottom-full z-30 mb-1.5 flex gap-1 large-text:w-max large-text:max-w-[calc(100vw-4.5rem)] large-text:flex-wrap rounded-2xl border bg-popover p-1.5 shadow-2xl animate-in slide-in-from-bottom-2 duration-150', isOwn ? 'right-0' : 'left-0')}>
                            {QUICK_REACTIONS.map(emoji => (
                                <button type="button" key={emoji} aria-label={`React ${emoji}`} onClick={() => { void toggleReaction(msg.id, emoji); setShowReactionPicker(null); setActionsOpen(false) }}
                                    className="h-9 w-9 rounded-xl hover:bg-muted flex items-center justify-center text-lg transition-transform hover:scale-110 active:scale-95">
                                    {emoji}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

            </div>
          </div>

            {msgReactions.length > 0 && (
                <div data-chat-reactions className={cn('relative z-10 -mt-1.5 mb-2 flex flex-wrap gap-1', isOwn ? 'justify-end pr-2' : 'justify-start pl-12')}>
                    {msgReactions.map(r => {
                        const mine = r.userIds.includes(currentUserId ?? '')
                        const who = reactionNames(r.userIds, memberNames, currentUserId)
                        return (
                            <span key={r.emoji} className="group/react relative">
                                <button type="button" data-compact aria-pressed={mine} aria-label={`${r.emoji} ${r.count}: ${who}`}
                                    onPointerDown={startHold(r.emoji)} onPointerUp={cancelHold} onPointerLeave={cancelHold} onPointerCancel={cancelHold}
                                    onContextMenu={event => { if (heldJustNow.current) event.preventDefault() }}
                                    onClick={() => { if (heldJustNow.current) { heldJustNow.current = false; return } void toggleReaction(msg.id, r.emoji) }}
                                    className={cn('relative flex h-7 min-w-10 justify-center select-none after:absolute after:inset-x-0 after:-inset-y-2 after:content-[""] items-center gap-1 rounded-full border bg-background px-2 text-xs shadow-sm transition-colors [-webkit-touch-callout:none]', mine ? 'border-primary/50 font-semibold text-primary' : 'border-border text-muted-foreground hover:border-primary/30')}>
                                    {r.emoji}<span>{r.count}</span>
                                </button>
                                <span aria-hidden="true" className={cn('pointer-events-none absolute bottom-full z-30 mb-1.5 w-max max-w-[15rem] large-text:max-w-[min(15rem,66vw)] whitespace-normal rounded-lg border bg-popover px-2.5 py-1.5 text-left text-xs font-medium leading-snug text-popover-foreground shadow-lg', isOwn ? 'right-0' : 'left-0', heldEmoji === r.emoji ? 'block' : 'hidden [@media(hover:hover)]:group-hover/react:block group-focus-within/react:block')}>
                                    <span className="mr-1">{r.emoji}</span>{who}
                                </span>
                            </span>
                        )
                    })}
                </div>
            )}
        </div>
    )
})

MessageBubble.displayName = 'MessageBubble'
