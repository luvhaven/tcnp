'use client'

import { useState } from 'react'
import { ImageOff, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useChatPhotoUrls } from '@/hooks/useChatPhotoUrl'
import { chatPhotoBox, type ChatPhoto as Photo } from '@/lib/chat-photos'

type Props = {
  photo: Photo
  /** Who sent it and when, for the full-screen view and screen readers. */
  sender: string
  caption?: string
  /** Shown over the bottom corner of the photo when there is no caption (the time and ticks). */
  overlay?: React.ReactNode
}

/** A photo inside a chat bubble: fixed frame while it loads, tap to open it full size. */
export function ChatPhoto({ photo, sender, caption, overlay }: Props) {
  const { thread, full, renew } = useChatPhotoUrls(photo.path)
  const [open, setOpen] = useState(false)
  // Links that failed to load. Each is tried once: the small copy first, then
  // the photo itself. A failure also asks for new links, because the usual
  // cause is a link that ran out while the chat stayed open.
  const [broken, setBroken] = useState<string[]>([])
  const box = chatPhotoBox(photo)
  const usable = (link: string | null | undefined) => (link && !broken.includes(link) ? link : null)
  const url = thread === undefined ? undefined : usable(thread) ?? usable(full)
  const failed = url === null

  return (
    <>
      <button
        type="button"
        disabled={!url || failed}
        onClick={event => { event.stopPropagation(); renew(); setOpen(true) }}
        aria-label={`Open photo from ${sender}${caption ? `: ${caption}` : ''}`}
        className="relative block max-w-full overflow-hidden rounded-xl bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        style={{ width: box.width, aspectRatio: `${box.width} / ${box.height}` }}
      >
        {failed ? (
          <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-caption font-normal text-muted-foreground">
            <ImageOff className="h-5 w-5" aria-hidden="true" />This photo could not load
          </span>
        ) : url ? (
          // A signed link to a private file: the image optimiser cannot fetch it.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={caption || `Photo from ${sender}`} width={box.width} height={box.height} loading="lazy" decoding="async"
            onError={() => { setBroken(list => (list.includes(url) ? list : [...list, url])); renew() }} className="h-full w-full object-cover" />
        ) : <span className="skeleton block h-full w-full" aria-label="Loading photo" />}
        {overlay && !failed && <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/55 px-2 py-1 text-white [&_*]:text-white">{overlay}</span>}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showClose={false} className="max-w-[min(96vw,64rem)] border-0 bg-black p-0 text-white sm:rounded-2xl">
          <DialogHeader className="sr-only"><DialogTitle>Photo from {sender}</DialogTitle><DialogDescription>{caption || 'Full size photo'}</DialogDescription></DialogHeader>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close photo"
            className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
          {(full || url) && (
            // The full photo, fetched now. The small copy already on screen fills the frame until it arrives.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={full || url || undefined} alt={caption || `Photo from ${sender}`} className="max-h-[82dvh] w-full bg-contain bg-center bg-no-repeat object-contain"
              style={{ aspectRatio: `${photo.width} / ${photo.height}`, backgroundImage: url && full && url !== full ? `url("${url}")` : undefined }} />
          )}
          <div className="px-4 pb-4 pt-2 text-sm">
            <p className="font-semibold">{sender}</p>
            {caption && <p className="mt-0.5 whitespace-pre-wrap text-white/85 [overflow-wrap:anywhere]">{caption}</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
