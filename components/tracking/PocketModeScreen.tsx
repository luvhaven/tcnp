'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, TriangleAlert } from 'lucide-react'

const HOLD_MS = 1500
const QUIET_AFTER_MS = 90_000

/**
 * A dark, touch-proof screen for carrying the phone while on duty.
 *
 * A phone only shares its location while TCNP is open and the screen is on.
 * Pocket mode keeps TCNP in front with a near-black screen (little battery on
 * iPhone displays) and ignores stray touches, so the phone can sit in a pocket
 * or on a dashboard and stay on the map. Press and hold to leave.
 */
export function PocketModeScreen({ lastSentAt, screenHeld, onExit }: { lastSentAt: number | null; screenHeld: boolean; onExit: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tick)
  }, [])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const startHold = () => {
    if (timer.current) clearTimeout(timer.current)
    setHolding(true)
    timer.current = setTimeout(() => { setHolding(false); onExit() }, HOLD_MS)
  }
  const cancelHold = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
  }

  if (typeof document === 'undefined') return null
  const quiet = lastSentAt === null || now - lastSentAt > QUIET_AFTER_MS
  const clock = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const sent = lastSentAt === null ? null : new Date(lastSentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

  return createPortal(
    <div
      className="hood dark fixed inset-0 z-[200] flex select-none flex-col items-center justify-center gap-6 bg-black px-6 text-center text-muted-foreground"
      role="dialog"
      aria-modal="true"
      aria-label="Pocket mode: location sharing is running"
      style={{ touchAction: 'none' }}
      onContextMenu={event => event.preventDefault()}
    >
      <p className="text-[3rem] font-bold leading-none tabular-nums text-muted-foreground">{clock}</p>
      <div className="space-y-1">
        <p className={`flex items-center justify-center gap-2 text-row ${quiet ? 'text-warning-text' : 'text-foreground'}`}>
          {quiet ? <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden="true" /> : <Check className="h-5 w-5 shrink-0 text-success-text" aria-hidden="true" />}
          {quiet ? 'Waiting for a location' : 'Sharing your location'}
        </p>
        <p className="text-caption" role="status">
          {sent ? `Last sent ${sent}` : 'Nothing sent yet'}
          {quiet && sent ? ' — check signal and that Location is on' : ''}
        </p>
        {!screenHeld && <p className="text-caption text-warning-text">Tap once so the screen stays on</p>}
      </div>
      <p className="max-w-xs text-caption">Keep TCNP open like this and your location keeps sending. Do not lock the phone or switch apps.</p>
      <button
        type="button"
        className={`min-h-14 rounded-md border-[1.5px] px-6 text-row ${holding ? 'border-foreground bg-muted text-foreground' : 'border-border text-muted-foreground'}`}
        onPointerDown={startHold}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        onKeyDown={event => { if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) startHold() }}
        onKeyUp={cancelHold}
      >
        {holding ? 'Keep holding…' : 'Press and hold to exit'}
      </button>
    </div>,
    document.body,
  )
}
