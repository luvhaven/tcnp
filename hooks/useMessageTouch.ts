'use client'

import { useEffect, useRef } from 'react'
import { haptic } from '@/lib/haptics'

/** Long enough not to fire on a slow tap, and before the phone's own long-press menu. */
const HOLD_MS = 450
/** A finger that moved further than this is scrolling or sliding, not pressing. */
const STILL_PX = 10
/** Sliding a message this far to the right answers it. */
const REPLY_PX = 56
const FURTHEST_PX = 76
/** A finger put down this soon after the chat moved is stopping it, not pressing a message. */
const SETTLED_MS = 150
/** The phone's own "back" gesture starts at the edge of the screen. */
const EDGE_PX = 24

type Press = { id: number; x: number; y: number; sliding: boolean; hold: ReturnType<typeof setTimeout> | null }
type Options = {
  /** A tap, or a press and hold, on the message. */
  onOpen?: () => void
  /** The message was slid to the right. */
  onReply?: () => void
}

/** When anything on the page last scrolled: one listener for every message. */
let scrolledAt = 0, watching = false
function watchScrolling() {
  if (watching) return
  watching = true
  document.addEventListener('scroll', () => { scrolledAt = Date.now() }, { capture: true, passive: true })
}

/** What a tap without any touch before it (a screen reader's) should count as. */
const mostlyTouch = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true

/**
 * Lifting the finger after a hold or a slide still counts as a tap to the
 * browser, and by then a panel may be under that finger: that one tap is taken
 * away. A new touch is never affected.
 */
function swallowNextClick(alreadyLifted = false) {
  const swallow = (event: Event) => { event.preventDefault(); event.stopPropagation(); stop() }
  let late: ReturnType<typeof setTimeout> | null = null
  const lifted = () => { late ??= setTimeout(stop, 400) }
  function stop() {
    if (late) clearTimeout(late)
    document.removeEventListener('click', swallow, true)
    document.removeEventListener('pointerup', lifted, true)
    document.removeEventListener('pointercancel', lifted, true)
    document.removeEventListener('pointerdown', stop, true)
  }
  document.addEventListener('click', swallow, true)
  document.addEventListener('pointerup', lifted, true)
  document.addEventListener('pointercancel', lifted, true)
  document.addEventListener('pointerdown', stop, true)
  if (alreadyLifted) lifted()
}

/**
 * What a finger can do to a message: tap or hold it for its actions, slide it
 * right to answer it. It goes by what touched the screen, not by what the
 * phone says about itself: some Android phones claim to have a mouse pointer
 * that can hover, and on those the actions could not be reached at all.
 * A mouse is left to the buttons that show on hover.
 */
export function useMessageTouch({ onOpen, onReply }: Options) {
  const bubble = useRef<HTMLDivElement>(null)
  const arrow = useRef<HTMLSpanElement>(null)
  const press = useRef<Press | null>(null)
  const byTouch = useRef<boolean | null>(null)

  const slideTo = (shift: number) => {
    if (bubble.current) {
      bubble.current.style.transition = shift ? 'none' : 'transform 160ms ease-out'
      bubble.current.style.transform = shift ? `translateX(${shift}px)` : ''
    }
    if (arrow.current) arrow.current.style.opacity = String(Math.min(shift / REPLY_PX, 1))
  }
  const letGo = () => {
    const held = press.current
    press.current = null
    if (held?.hold) clearTimeout(held.hold)
    if (held?.sliding) slideTo(0)
  }
  useEffect(() => { watchScrolling(); return () => { if (press.current?.hold) clearTimeout(press.current.hold) } }, [])

  // A full-size photo opened from the message is drawn elsewhere on the page,
  // yet its touches arrive here as well.
  const isHere = (event: React.SyntheticEvent) => event.currentTarget.contains(event.target as Node)
  const isLink = (event: React.SyntheticEvent) => Boolean((event.target as Element).closest?.('a'))

  return {
    bubble, arrow,
    handlers: {
      onPointerDown(event: React.PointerEvent) {
        letGo()
        byTouch.current = event.pointerType !== 'mouse'
        if (!byTouch.current || !event.isPrimary || !isHere(event)) return
        press.current = {
          id: event.pointerId, x: event.clientX, y: event.clientY, sliding: false,
          // A link keeps the phone's own menu (open, copy address).
          hold: onOpen && !isLink(event) && Date.now() - scrolledAt > SETTLED_MS ? setTimeout(() => {
            press.current = null
            haptic(15)
            swallowNextClick()
            onOpen()
          }, HOLD_MS) : null,
        }
      },
      onPointerMove(event: React.PointerEvent) {
        const held = press.current
        if (!held || held.id !== event.pointerId) return
        const right = event.clientX - held.x, down = Math.abs(event.clientY - held.y)
        if (!held.sliding) {
          if (Math.abs(right) <= STILL_PX && down <= STILL_PX) return
          if (held.hold) { clearTimeout(held.hold); held.hold = null }
          if (!onReply || held.x < EDGE_PX || right < down * 1.5) { press.current = null; return }
          held.sliding = true
        }
        slideTo(Math.max(1, Math.min(right - STILL_PX, FURTHEST_PX)))
      },
      onPointerUp(event: React.PointerEvent) {
        const held = press.current
        const answered = Boolean(held?.sliding) && held!.id === event.pointerId && event.clientX - held!.x - STILL_PX >= REPLY_PX
        const slid = held?.sliding
        letGo()
        // First: on iPhone the tick is itself a click, which must not be taken away.
        if (answered) haptic(15)
        if (slid) swallowNextClick(true)
        if (answered) onReply?.()
      },
      onPointerCancel: letGo,
      onContextMenu(event: React.MouseEvent) {
        if (onOpen && byTouch.current && isHere(event) && !isLink(event)) event.preventDefault()
      },
      onClick(event: React.MouseEvent) {
        if (onOpen && (byTouch.current ?? mostlyTouch()) && isHere(event) && !isLink(event)) onOpen()
      },
    },
  }
}
