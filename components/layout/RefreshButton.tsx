"use client"

import { useState } from "react"
import { RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

/**
 * Reloads the app from the title strip (desktop) or the account menu (phone): the same as pulling a browser's refresh,
 * for an installed app that has no address bar. It brings in the latest
 * version and reads everything afresh. Reports that wait in a phone's outbox
 * are stored on the phone and survive it.
 */
/** `row`: a line of a menu, with its word, in place of the icon alone. */
export default function RefreshButton({ row = false }: { row?: boolean } = {}) {
  const [refreshing, setRefreshing] = useState(false)

  const refresh = () => {
    if (refreshing) return
    // Reloading without a connection would replace the app with an error page.
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      toast.error("You are offline", { description: "Refresh when you are connected again. What is on screen stays." })
      return
    }
    setRefreshing(true)
    window.location.reload()
  }

  return (
    <button
      type="button"
      onClick={refresh}
      disabled={refreshing}
      aria-label={refreshing ? "Refreshing the app" : "Refresh the app"}
      title="Refresh"
      className={row
        ? "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-row font-semibold hover:bg-muted disabled:opacity-70"
        : "grid h-11 w-11 shrink-0 place-items-center rounded-md text-foreground hover:bg-muted disabled:opacity-70"}
    >
      <RefreshCw aria-hidden="true" className={cn("h-5 w-5 shrink-0", refreshing && "animate-spin")} />
      {row ? <span>{refreshing ? "Refreshing" : "Refresh the app"}</span> : null}
    </button>
  )
}
