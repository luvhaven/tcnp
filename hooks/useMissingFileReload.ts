import { useEffect, useState } from 'react'
import { isMissingFileError, mayReloadItself, noteReload, reloadPage } from '@/lib/missing-file'

/** Long enough to read why, and for the error report to leave. */
const RELOAD_AFTER_MS = 1500

/**
 * For the error screens. `missingFile`: only a reload will help.
 * `reloading`: the page is about to reload itself.
 */
export function useMissingFileReload(error: unknown): { missingFile: boolean; reloading: boolean } {
  const missingFile = isMissingFileError(error)
  const [reloading, setReloading] = useState(() => missingFile && typeof window !== 'undefined' && mayReloadItself(window))
  useEffect(() => {
    if (!reloading) return
    const timer = setTimeout(() => {
      // Asked again: a dialog may have opened, or the connection gone, since.
      if (mayReloadItself(window) && noteReload(window)) reloadPage()
      else setReloading(false)
    }, RELOAD_AFTER_MS)
    return () => clearTimeout(timer)
  }, [reloading])
  return { missingFile, reloading }
}
