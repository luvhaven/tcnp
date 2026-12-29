'use client'

import { useEffect, useRef, useState } from 'react'

const HOLD = 1500

/** The app's press-and-hold alarm, to try. Nothing leaves this page. */
export function HoldToCall({ onCall }: { onCall: () => void }) {
  const [state, setState] = useState<'ready' | 'holding' | 'called'>('ready')
  const timer = useRef(0), reset = useRef(0)

  useEffect(() => () => { window.clearTimeout(timer.current); window.clearTimeout(reset.current) }, [])

  const press = () => {
    if (state !== 'ready') return
    setState('holding')
    timer.current = window.setTimeout(() => {
      setState('called'); onCall(); navigator.vibrate?.(60)
      reset.current = window.setTimeout(() => setState('ready'), 7600)
    }, HOLD)
  }
  const release = () => {
    if (state !== 'holding') return
    window.clearTimeout(timer.current); setState('ready')
  }

  return (
    <div className="landing-hold">
      <button
        type="button" data-state={state} aria-describedby="hold-note"
        onPointerDown={event => { if (event.button === 0) press() }} onPointerUp={release} onPointerLeave={release} onPointerCancel={release}
        onKeyDown={event => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); press() } }}
        onKeyUp={release} onBlur={release} onContextMenu={event => event.preventDefault()}
      >
        <span>{state === 'called' ? 'Help is on the way' : state === 'holding' ? 'Keep holding' : 'Press and hold'}</span>
      </button>
      <p id="hold-note" role="status">{state === 'called' ? 'Alarm raised, and only on this page.' : 'Try it here. Nothing is sent.'}</p>
    </div>
  )
}
