"use client"

import { useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

const SHOWN = 4
const OPENS = "relative block bg-muted focus-visible:outline-offset-[-3px]"

/**
 * A post's photos. The whole photo shows, shoes included (they were cropped to
 * a wide strip), and a tap opens it large enough to check the detail. `compact`: one small photo,
 * for a row in a list; the others are in the large view.
 */
export function PostPhotos({ urls, title, compact = false }: { urls: readonly string[]; title: string; compact?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  if (urls.length === 0) return null
  const hidden = urls.length - SHOWN
  const at = open ?? 0

  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(0)}
          aria-label={urls.length === 1 ? `Open photo: ${title}` : `Open ${urls.length} photos: ${title}`}
          className={cn(OPENS, "h-[90px] w-[72px] shrink-0 overflow-hidden rounded-md")}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo of unknown size */}
          <img src={urls[0]} alt="" className="h-full w-full object-contain" loading="lazy" />
          {urls.length > 1 && <span className="absolute bottom-1 right-1 rounded-sm bg-hood px-1.5 text-caption font-semibold tabular-nums text-hood-foreground">+{urls.length - 1}</span>}
        </button>
      ) : (
        <div className={cn("grid gap-0.5", urls.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
          {urls.slice(0, SHOWN).map((url, index) => (
            <button
              key={url}
              type="button"
              onClick={() => setOpen(index)}
              aria-label={`Open photo ${index + 1} of ${urls.length}: ${title}`}
              className={cn(OPENS, "aspect-[4/5] w-full")}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo of unknown size */}
              <img src={url} alt="" className="h-full w-full object-contain" loading="lazy" />
              {hidden > 0 && index === SHOWN - 1 && (
                <span className="absolute inset-0 grid place-items-center bg-hood/70 text-title-lg text-hood-foreground">+{hidden}</span>
              )}
            </button>
          ))}
        </div>
      )}

      <Dialog open={open !== null} onOpenChange={(next) => { if (!next) setOpen(null) }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>Photo {at + 1} of {urls.length}</DialogDescription>
          </DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo of unknown size */}
          <img src={urls[at]} alt={`${title}, photo ${at + 1}`} className="mt-4 max-h-[70vh] w-full object-contain supports-[height:1dvh]:max-h-[70dvh]" />
          {urls.length > 1 && (
            <div className="mt-4 flex justify-between gap-2">
              <Button type="button" variant="outline" disabled={at === 0} onClick={() => setOpen(at - 1)}><ChevronLeft aria-hidden="true" />Previous</Button>
              <Button type="button" variant="outline" disabled={at === urls.length - 1} onClick={() => setOpen(at + 1)}>Next<ChevronRight aria-hidden="true" /></Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
