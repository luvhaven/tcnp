"use client"

import { useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

const SHOWN = 4

/**
 * A post's photos. The whole photo shows, shoes included (they were cropped to
 * a wide strip), and a tap opens it large enough to check the detail.
 */
export function PostPhotos({ urls, title }: { urls: readonly string[]; title: string }) {
  const [open, setOpen] = useState<number | null>(null)
  if (urls.length === 0) return null
  const hidden = urls.length - SHOWN
  const at = open ?? 0

  return (
    <>
      <div className={cn("grid gap-0.5", urls.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
        {urls.slice(0, SHOWN).map((url, index) => (
          <button
            key={url}
            type="button"
            onClick={() => setOpen(index)}
            aria-label={`Open photo ${index + 1} of ${urls.length}: ${title}`}
            className="relative block aspect-[4/5] w-full bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo of unknown size */}
            <img src={url} alt="" className="h-full w-full object-contain" loading="lazy" />
            {hidden > 0 && index === SHOWN - 1 && (
              <span className="absolute inset-0 grid place-items-center bg-black/60 text-lg font-semibold text-white">+{hidden}</span>
            )}
          </button>
        ))}
      </div>

      <Dialog open={open !== null} onOpenChange={(next) => { if (!next) setOpen(null) }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>Photo {at + 1} of {urls.length}</DialogDescription>
          </DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo of unknown size */}
          <img src={urls[at]} alt={`${title}, photo ${at + 1}`} className="max-h-[70dvh] w-full object-contain" />
          {urls.length > 1 && (
            <div className="flex justify-between gap-2">
              <Button type="button" variant="outline" disabled={at === 0} onClick={() => setOpen(at - 1)}><ChevronLeft aria-hidden="true" />Previous</Button>
              <Button type="button" variant="outline" disabled={at === urls.length - 1} onClick={() => setOpen(at + 1)}>Next<ChevronRight aria-hidden="true" /></Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
