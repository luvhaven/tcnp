import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Smile, CornerUpLeft, Pencil, Trash2, Lock, Check, CheckCheck, Clock, Eye } from 'lucide-react'
import { cn, isPlatformAdministrator } from '@/lib/utils'
import { splitChatLinks } from '@/lib/chat-links'
import { splitMentions } from '@/lib/chat-mention-text'
import { reactionNames } from '@/lib/chat-reaction-names'
import { chatPhotoCaption, chatPhotoOf } from '@/lib/chat-photos'
import { ChatPhoto } from './ChatPhoto'
import { chatDocumentCaption, chatDocumentsOf } from '@/lib/chat-documents'
import { ChatDocuments } from './ChatDocuments'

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
    /** One photo (lib/chat-photos) or up to five documents (lib/chat-documents). */
    attachments?: unknown
    /** Shown the moment it is sent, while the server has not answered yet. */
    pending?: boolean
    users: MessageUserMeta
}

export type Reaction = { emoji: string; count: number; userIds: string[] }

export interface MessageBubbleProps {
    msg: Message
    isFirst: boolean
    isLast: boolean
    isOwn: boolean
    displayName: string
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
    handleReply: (msg: Message) => void
    handleEdit: (msg: Message) => void
    handleDeleteMessage: (msgId: string, hardDelete?: boolean) => Promise<void>
    toggleReaction: (msgId: string, emoji: string) => Promise<void>
    confirm: (opts: any) => Promise<boolean>
}

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'] as const

/** `myName`: how this officer is written in a message that mentions them, or null. */
function renderContent(content: string, searchQuery: string, isOwnBubble: boolean, mentioned: readonly string[], myName: string | null): React.ReactNode {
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
                className="rounded-sm font-semibold underline underline-offset-2 [overflow-wrap:anywhere]"
            >
                {highlightSearch(segment.text, searchQuery, isOwnBubble, `link-${index}`)}
            </a>
        )
        : <React.Fragment key={`text-${index}`}>{renderText(segment.text, searchQuery, isOwnBubble, mentioned, myName)}</React.Fragment>)
}

function highlightSearch(text: string, searchQuery: string, isOwnBubble: boolean, keyPrefix: string): React.ReactNode {
    if (!searchQuery || !text) return text
    const segs = text.split(new RegExp(`(${searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
    return segs.map((seg, j) => seg.toLowerCase() === searchQuery.toLowerCase()
        ? <mark key={`${keyPrefix}-${j}`} className={cn('rounded-[4px] px-0.5 font-bold', isOwnBubble ? 'bg-background text-foreground' : 'bg-primary-wash text-foreground')}>{seg}</mark>
        : seg)
}

/** Only officers who were really mentioned are picked out: a name typed without choosing it alerted nobody. */
function renderText(content: string, searchQuery: string, isOwnBubble: boolean, mentioned: readonly string[], myName: string | null): React.ReactNode {
    return splitMentions(content, mentioned).map(({ type, text: part }, i) => {
        if (type === 'text') return <React.Fragment key={i}>{highlightSearch(part, searchQuery, isOwnBubble, String(i))}</React.Fragment>
        const name = part.replace(/^@+/, '').toLocaleLowerCase()
        // Only a mention of the officer reading gets the orange ground.
        const mine = myName !== null && (name === 'all' || name === myName.toLocaleLowerCase())
        return (
            <span key={i} className={cn('rounded-[4px] font-bold', isOwnBubble ? 'bg-background/20 px-[3px]' : mine && '-ml-[3px] bg-primary-wash px-[3px] text-primary-text')}>
                {type === 'restricted' && <Lock aria-hidden="true" className="mr-0.5 inline h-3.5 w-3.5 align-[-2px]" />}{part}
            </span>
        )
    })
}

function getInitials(name?: string | null): string {
    if (!name || typeof name !== 'string') return '?'
    const parts = name.trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) return '?'
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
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

const actionButton = 'hit-area flex h-11 w-11 items-center justify-center rounded-md text-foreground hover:bg-accent active:bg-accent focus-visible:outline-offset-[-3px] sm:h-9 sm:w-9'
const deleteButton = cn(actionButton, 'text-destructive-text hover:bg-destructive-wash active:bg-destructive-wash')

export const MessageBubble = memo(({
    msg,
    isFirst,
    isLast,
    isOwn,
    displayName,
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

    // The corner by the avatar is square on the last bubble of a run.
    const bubbleClasses = isOwn
        ? cn('bg-foreground text-background', isLast && 'rounded-br-[4px]')
        : cn('bg-card text-foreground', isLast && 'rounded-bl-[4px]')
    const quiet = isOwn ? 'text-background/80' : 'text-muted-foreground'
    const myName = mentionsMe ? memberNames.get(currentUserId as string) ?? '' : null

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
            {!msg.deleted_at && msg.edited_at && <span>edited</span>}
            <time dateTime={msg.created_at}>{time}</time>
            {isOwn && !msg.deleted_at && (
                msg.pending
                    ? <Clock aria-label="Sending" className="h-4 w-4" />
                    : readCount > 0
                    ? <><CheckCheck aria-label={`Seen by ${readCount}`} className="h-4 w-4" /><span aria-hidden="true">{readCount}</span></>
                    : <Check aria-label="Sent" className="h-4 w-4" />
            )}
        </>
    )
    const meta = (
        <span className={cn('mt-px flex select-none items-center justify-end gap-1 text-caption tabular-nums', quiet)}>
            {metaItems}
        </span>
    )
    // Over a photo sent without a caption, as on WhatsApp.
    const photoMeta = <span className="inline-flex select-none items-center gap-1 text-caption tabular-nums">{metaItems}</span>
    // Above the words, inside the bubble: who wrote it, who may read it, what it
    // answers. The name stands once in a run; "Restricted" is on every message it is true of.
    const heading = (
        <>
            {!isOwn && (isFirst || msg.is_private) && (
                <span className="mb-0.5 block text-caption font-bold text-primary-text">
                    {isFirst && displayName}
                    {msg.is_private && <span title="Visible to mentioned members, executives and admins" className={cn('font-semibold text-muted-foreground', isFirst && 'ml-2')}><Lock aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Restricted</span>}
                </span>
            )}
            {isOwn && msg.is_private && (
                <span className="mb-0.5 block text-caption font-semibold text-background/80">
                    <Lock aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Mentioned members, executives and admins only
                </span>
            )}
            {msg.reply_to_id && (
                <span className={cn('mb-1.5 mt-0.5 block rounded-md px-2.5 py-1.5 text-caption', isOwn ? 'bg-background/15' : 'bg-muted')}>
                    <strong className="block font-bold">{repliedMsg ? getDisplayName(repliedMsg.users) : 'Earlier message'}</strong>
                    <span className={cn('line-clamp-2', quiet)}>{repliedMsg?.deleted_at ? 'Message removed' : repliedMsg?.content || 'Original message unavailable'}</span>
                </span>
            )}
        </>
    )
    const hasHeading = Boolean((!isOwn && isFirst) || msg.is_private || msg.reply_to_id)

    return (
        <div id={`msg-${msg.id}`}
            className={cn(
                // Wider by its own padding when picked out, so nothing shifts
                // when the highlight fades a moment later.
                'rounded-lg transition-[background-color] duration-700',
                isFirst ? 'mt-2.5' : 'mt-0.5',
                isHighlighted ? '-mx-2 w-[calc(100%+1rem)] bg-primary-wash px-2' : 'w-full'
            )}
        >
          {/* The avatar lines up with the message itself. Reactions hang from
              the bubble's bottom edge, below this row, so they are never read
              as a message from the person whose avatar is beside them. */}
          <div className={cn('flex w-full items-end gap-2', isOwn ? 'flex-row-reverse' : 'justify-start')}>
            {!isOwn && (
                <div className="w-9 flex-shrink-0 self-end">
                    {isLast ? (
                        <Avatar className="h-9 w-9">
                            <AvatarFallback className="bg-card">{getInitials(displayName)}</AvatarFallback>
                        </Avatar>
                    ) : <div className="h-9 w-9" />}
                </div>
            )}

            <div className={cn('relative flex min-w-0 flex-col', isOwn ? 'max-w-[min(85%,36rem)] items-end' : 'max-w-[min(calc(100%-4.5rem),36rem)] items-start')}>
                <div ref={popupArea} className="group/msg relative flex max-w-full flex-col">
                    <div
                        onClick={toggleActionsOnTouch}
                        className={cn(
                            'relative rounded-2xl text-body-lg break-words [overflow-wrap:anywhere]',
                            photo ? 'p-1' : documents.length ? 'p-1.5' : 'px-[13px] pb-2 pt-[9px]',
                            bubbleClasses,
                        )}
                    >
                        {mentionsMe && !msg.deleted_at && <span className="sr-only">You were mentioned. </span>}
                        {(photo || documents.length > 0) && hasHeading ? <span className="block px-2.5 pb-1 pt-1.5">{heading}</span> : heading}
                        {msg.deleted_at ? (
                            <span className={cn('text-body', quiet)}>{msg.deleted_by_admin ? 'This message was removed by an admin' : 'This message was deleted'}</span>
                        ) : photo ? (
                            <>
                                <ChatPhoto photo={photo} sender={displayName} caption={caption} overlay={caption ? undefined : photoMeta} />
                                {caption && <span className="block px-2.5 pb-1 pt-1.5"><span className="whitespace-pre-wrap">{renderContent(caption, searchQuery, isOwn, mentioned, myName)}</span>{meta}</span>}
                            </>
                        ) : documents.length ? (
                            <>
                                <ChatDocuments documents={documents} sender={displayName} isOwn={isOwn} pending={msg.pending} />
                                {/* flow-root keeps the floated time inside the bubble. */}
                                <span className="flow-root px-2 pb-0.5 pt-1"><span className="whitespace-pre-wrap">{renderContent(chatDocumentCaption(msg.content), searchQuery, isOwn, mentioned, myName)}</span>{meta}</span>
                            </>
                        ) : (
                            <span className="whitespace-pre-wrap">{renderContent(msg.content, searchQuery, isOwn, mentioned, myName)}</span>
                        )}
                        {!photo && !documents.length && meta}
                    </div>

                    {/* Nothing can be done to a message until the server has it. */}
                    {!msg.pending && (!msg.deleted_at || isPlatformAdministrator(currentUserRole)) && (
                        <div
                            data-chat-popup
                            className={cn(
                                // Sits on the bubble's top edge whatever its own height, so it never covers the words.
                                // Above the "go to first" and "Latest" buttons (z-20), which float over the messages.
                                'absolute bottom-full -mb-0.5 z-[25] flex w-max gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-elevation-lg transition-opacity',
                                isOwn ? 'right-0' : 'left-0',
                                actionsOpen ? 'opacity-100' : 'pointer-events-none opacity-0 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
                            )}
                        >
                            {!msg.deleted_at ? (
                                <>
                                    <button type="button" aria-label="React" aria-expanded={isPickerOpen} onClick={() => setShowReactionPicker(isPickerOpen ? null : msg.id)} className={actionButton}><Smile aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></button>
                                    <button type="button" aria-label="Reply" onClick={closeAfter(() => handleReply(msg))} className={actionButton}><CornerUpLeft aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></button>
                                    {showSeenBy && <button type="button" aria-label="Seen by" title="Seen by" onClick={closeAfter(() => { setShowReactionPicker(null); showSeenBy(msg.id) })} className={actionButton}><Eye aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></button>}
                                    {isEditable && <button type="button" aria-label="Edit" onClick={closeAfter(() => handleEdit(msg))} className={actionButton}><Pencil aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></button>}
                                    {canDelete && <button type="button" aria-label="Delete" onClick={async (e) => { e.stopPropagation(); setActionsOpen(false); if (await confirm({ title: 'Delete message?', message: 'It is removed for everyone in this chat.', confirmText: 'Delete', variant: 'destructive' })) { void handleDeleteMessage(msg.id) } }} className={deleteButton}><Trash2 aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></button>}
                                </>
                            ) : (
                                <button type="button" aria-label="Remove permanently" onClick={async (e) => { e.stopPropagation(); setActionsOpen(false); if (await confirm({ title: 'Remove message permanently?', message: 'It is erased for everyone and cannot be brought back.', confirmText: 'Remove', variant: 'destructive' })) { void handleDeleteMessage(msg.id, true) } }} className={deleteButton}><Trash2 aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" /></button>
                            )}
                        </div>
                    )}

                    {isPickerOpen && (
                        <div data-chat-popup role="group" aria-label="Reactions" className={cn('absolute bottom-full z-30 mb-1.5 grid w-max grid-cols-6 rounded-lg border bg-popover p-1 shadow-elevation-lg max-[359px]:grid-cols-3', isOwn ? 'right-0' : 'left-0')}>
                            {QUICK_REACTIONS.map(emoji => (
                                <button type="button" key={emoji} aria-label={`React ${emoji}`} onClick={() => { void toggleReaction(msg.id, emoji); setShowReactionPicker(null); setActionsOpen(false) }}
                                    className="flex h-11 w-11 items-center justify-center rounded-md text-[1.375rem] leading-none hover:bg-accent active:bg-accent focus-visible:outline-offset-[-3px]">
                                    {emoji}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

            </div>
          </div>

            {msgReactions.length > 0 && (
                <div data-chat-reactions className={cn('relative z-10 -mt-2 flex flex-wrap gap-1', isOwn ? 'justify-end pr-2' : 'justify-start pl-11')}>
                    {msgReactions.map(r => {
                        const mine = r.userIds.includes(currentUserId ?? '')
                        const who = reactionNames(r.userIds, memberNames, currentUserId)
                        return (
                            <span key={r.emoji} className="group/react relative">
                                <button type="button" data-compact aria-pressed={mine} aria-label={`${r.emoji} ${r.count}: ${who}`}
                                    onPointerDown={startHold(r.emoji)} onPointerUp={cancelHold} onPointerLeave={cancelHold} onPointerCancel={cancelHold}
                                    onContextMenu={event => { if (heldJustNow.current) event.preventDefault() }}
                                    onClick={() => { if (heldJustNow.current) { heldJustNow.current = false; return } void toggleReaction(msg.id, r.emoji) }}
                                    className={cn('relative flex h-7 min-w-10 justify-center select-none after:absolute after:-inset-x-0.5 after:-inset-y-2 after:content-[""] items-center gap-1 rounded-full border bg-card px-2 text-caption tabular-nums transition-colors [-webkit-touch-callout:none]', mine ? 'border-foreground font-bold text-foreground' : 'border-border text-muted-foreground hover:border-input')}>
                                    {r.emoji}<span>{r.count}</span>
                                </button>
                                <span aria-hidden="true" className={cn('pointer-events-none absolute bottom-full z-30 mb-1.5 w-max max-w-[15rem] whitespace-normal rounded-md border bg-popover px-2.5 py-1.5 text-left text-caption text-popover-foreground shadow-elevation-lg', isOwn ? 'right-0' : 'left-0', heldEmoji === r.emoji ? 'block' : 'hidden [@media(hover:hover)]:group-hover/react:block group-focus-within/react:block')}>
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
