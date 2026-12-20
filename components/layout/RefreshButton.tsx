"use client"

import { useState } from "react"
import { RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

/**
 * Reloads the app from the top bar: the same as pulling a browser's refresh,
 * for an installed app that has no address bar. It brings in the latest
 * version and reads everything afresh. Reports that wait in a phone's outbox
 * are stored on the phone and survive it.
 */
export default function RefreshButton() {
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
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
    >
      <RefreshCw aria-hidden="true" className={cn("h-5 w-5", refreshing && "animate-spin")} />
    </button>
  )
}
