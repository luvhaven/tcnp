"use client"

import { useState } from "react"
import { ImageOff } from "lucide-react"

/**
 * One file in the gallery. Videos load only when played, and a file this
 * device cannot show (an iPhone HEIC in Chrome, an unusual video) says so
 * instead of leaving an empty tile.
 */
export default function SerialMediaPreview({ src, mediaType, title }: { src: string; mediaType: "image" | "video"; title: string | null }) {
  // The link that failed, not a flag: a renewed link gets its own try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (failedSrc === src) {
    return (
      <div role="status" className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-4 text-center text-caption text-muted-foreground">
        <ImageOff className="h-6 w-6" aria-hidden="true" />
        This file cannot be previewed here. Open the original to see it.
      </div>
    )
  }
  if (mediaType === "video") {
    return <video src={src} className="h-full w-full object-cover" controls playsInline preload="none" aria-label={title ?? "Serial video"} onError={() => setFailedSrc(src)} />
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a signed link to a private file, which the image optimiser cannot fetch
    <img src={src} alt={title ?? "Serial media"} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" decoding="async" onError={() => setFailedSrc(src)} />
  )
}
