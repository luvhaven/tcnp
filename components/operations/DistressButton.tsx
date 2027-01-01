"use client"

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { CallSignGlyph } from '@/components/route/CallSignGlyph'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const HOLD_MS = 1500
const LAMPS = 10

interface DistressButtonProps {
  /** Fires once the hold completes — runs the existing Broken Arrow flow. */
  onTrigger: () => void
  /** Broken Arrow is already the journey's status. */
  active?: boolean
  /** Papa is moving again: ends the emergency with a Cocktail. Takes the button's place while Broken Arrow is active. */
  onResume?: () => void
  sending?: boolean
}

/**
 * BROKEN ARROW — press and hold for 1.5s.
 *
 * The hold is the confirmation: a distress call has to be quick to send under
 * stress, but must never go out from a pocket tap. Releasing early sends
 * nothing: it asks "Send Broken Arrow?" instead. That question is also the way
 * in for a screen reader or a switch, which can only send a single click.
 * Works with pointer (touch/mouse) and keyboard (hold Space or Enter).
 *
 * Renders a bar pinned above the tab bar on phones and an inline button from md
 * up. The page frame leaves room for the bar (--pinned-h in app/globals.css).
 */
export default function DistressButton(props: DistressButtonProps) {
  // Phones without :has() lift floating notices above the bar by this mark (app/globals.css).
  useEffect(() => {
    document.documentElement.setAttribute('data-distress-bar', '')
    return () => document.documentElement.removeAttribute('data-distress-bar')
  }, [])
  return (
    <>
      <div
        // Sits directly above the phone tab bar (BottomNav), which owns the safe-area inset.
        className="distress-bar fixed inset-x-0 z-[29] border-t border-border bg-background px-3 pb-4 pt-[11px] [--sf:var(--background)] md:hidden"
        style={{ bottom: 'calc(var(--bottom-nav-h) + var(--safe-bottom))' }}
      >
        {props.active && props.onResume ? <ResumeButton onResume={props.onResume} sending={props.sending} /> : <HoldButton {...props} />}
      </div>
      <div className="hidden md:block">
        {props.active && props.onResume ? <ResumeButton onResume={props.onResume} sending={props.sending} /> : <HoldButton {...props} />}
      </div>
    </>
  )
}

function ResumeButton({ onResume, sending }: { onResume: () => void; sending?: boolean }) {
  return (
    <Button variant="outline" className="h-auto min-h-14 w-full whitespace-normal rounded-lg text-title-sm [&_svg]:h-auto [&_svg]:w-11 [@media(max-height:749px)]:min-h-[3.25rem]" disabled={sending} onClick={onResume}>
      <CallSignGlyph sign="cocktail" />
      <span>Moving again? Report Cocktail</span>
    </Button>
  )
}

function HoldButton({ onTrigger, active = false, sending = false }: DistressButtonProps) {
  const [progress, setProgress] = useState(0)
  const startedAt = useRef<number | null>(null)
  const frame = useRef<number | null>(null)
  const disabled = active || sending
  const hintId = useId()
  const confirm = useConfirm()
  // Set when a hold has just sent it, so the click that ends the same touch asks nothing.
  const sentByHold = useRef(false)

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    startedAt.current = null
    setProgress(0)
  }, [])

  // Latest callback without restarting an in-progress hold when it changes
  const onTriggerRef = useRef(onTrigger)
  useEffect(() => { onTriggerRef.current = onTrigger }, [onTrigger])

  const start = useCallback(() => {
    if (disabled || startedAt.current !== null) return
    sentByHold.current = false
    startedAt.current = performance.now()
    const loop = () => {
      if (startedAt.current === null) return
      const p = Math.min(1, (performance.now() - startedAt.current) / HOLD_MS)
      setProgress(p)
      if (p >= 1) {
        stop()
        sentByHold.current = true
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(200)
        onTriggerRef.current()
        return
      }
      frame.current = requestAnimationFrame(loop)
    }
    frame.current = requestAnimationFrame(loop)
  }, [disabled, stop])

  useEffect(() => stop, [stop])
  // A disabled button gets no click, so the mark must not wait for one: it would
  // swallow the next single press.
  useEffect(() => { if (disabled) sentByHold.current = false }, [disabled])

  const ask = async () => {
    if (disabled) return
    if (sentByHold.current) { sentByHold.current = false; return }
    stop()
    if (await confirm({
      title: 'Send Broken Arrow?',
      message: 'This is the distress call. Command is alerted at once and an incident is opened.',
      confirmText: 'Send Broken Arrow',
      cancelText: 'Do not send',
      variant: 'destructive',
    })) onTriggerRef.current()
  }

  const holding = progress > 0

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={active ? 'Broken Arrow is active' : 'Broken Arrow distress call. Press and hold for 1.5 seconds to send, or press once and confirm.'}
      aria-describedby={hintId}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId)
        start()
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onClick={() => void ask()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return
        e.preventDefault()
        if (!e.repeat) start()
      }}
      onKeyUp={(e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return
        e.preventDefault()
        // A short press: ask. A completed hold has already sent it.
        const pressedHere = startedAt.current !== null
        stop()
        if (pressedHere) void ask()
      }}
      onBlur={stop}
      className={cn(
        'flex min-h-14 w-full touch-none select-none items-center justify-center gap-3 rounded-lg px-4 text-title-sm [@media(max-height:749px)]:min-h-[3.25rem]',
        holding ? 'bg-destructive-deep text-destructive-foreground' : 'bg-destructive-wash text-destructive-text shadow-[inset_0_0_0_2px_currentColor]',
        'disabled:cursor-not-allowed',
      )}
    >
      {sending ? <Loader2 className="h-6 w-6 shrink-0 animate-spin" aria-hidden /> : <CallSignGlyph sign="broken_arrow" width={52} white={holding} />}
      {/* Said on the button itself, so the way to send it is never in doubt. */}
      <span id={hintId}>{active ? 'Broken Arrow is active' : sending ? 'Sending' : holding ? 'Keep holding' : 'Hold for Broken Arrow'}</span>
      {holding && (
        <span className="flex gap-[5px]" aria-hidden>
          {Array.from({ length: LAMPS }, (_, lamp) => (
            <span key={lamp} className={cn('h-3 w-[7px] rounded-full border-2 border-destructive-foreground', progress * LAMPS > lamp && 'bg-destructive-foreground')} />
          ))}
        </span>
      )}
    </button>
  )
}
