import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/** How long Undo is offered after the last dismissal. */
export const UNDO_MS = 8000

/**
 * Dismissing takes a row off the screen at once but deletes it only when the
 * time for Undo is over, or when the inbox is closed. Deleting first and
 * putting the row back is not an option: a new row alerts the phone again.
 *
 * If the app is shut in that time nothing is deleted, so the worst outcome is
 * an alert that is still there.
 */
export function useUndoableDismiss<T extends { id: string }>(remove: (ids: string[]) => Promise<unknown>, open: boolean) {
  /** Off the screen, and can still come back. */
  const [held, setHeld] = useState<T[]>([])
  /** Being deleted now: still off the screen, too late for Undo. */
  const [removing, setRemoving] = useState<T[]>([])

  const latestRemove = useRef(remove)
  useEffect(() => { latestRemove.current = remove })

  useEffect(() => {
    if (held.length === 0) return
    const timer = setTimeout(async () => {
      setHeld([])
      setRemoving(current => [...current, ...held])
      try { await latestRemove.current(held.map(row => row.id)) }
      finally { setRemoving(current => current.filter(row => !held.includes(row))) }
    }, open ? UNDO_MS : 0)
    return () => clearTimeout(timer)
  }, [held, open])

  const hidden = useMemo(() => [...held, ...removing], [held, removing])
  return {
    hidden,
    undoCount: held.length,
    dismiss: useCallback((row: T) => setHeld(current => current.some(r => r.id === row.id) ? current : [...current, row]), []),
    undo: useCallback(() => setHeld([]), []),
  }
}
