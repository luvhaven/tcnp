import type { ReactNode, Ref } from 'react'
import Image from 'next/image'
import { cn } from '@/lib/utils'

/**
 * The convoy picture of the public pages. public/noprecache is left out of the
 * service worker, so installing the app never downloads it.
 */
export const CONVOY = '/noprecache/convoy.jpg'
/** The same picture with more sky above it, for the headline on a phone. Width to height 1280 : 2450. */
export const CONVOY_TALL = '/noprecache/convoy-tall.jpg'

/** The crest is drawn for a light ground. On dark it needs a thin light edge (.crest in globals.css). */
const EDGE_IN_DARK = 'dark:[filter:drop-shadow(1px_0_0_hsl(var(--hood-foreground)/0.9))_drop-shadow(-1px_0_0_hsl(var(--hood-foreground)/0.9))_drop-shadow(0_1px_0_hsl(var(--hood-foreground)/0.9))_drop-shadow(0_-1px_0_hsl(var(--hood-foreground)/0.9))]'

/** The one orange button of a public page. */
export const PUBLIC_ACTION = 'h-auto min-h-[60px] w-full whitespace-normal rounded-[14px] py-2 text-[1.1875rem] font-extrabold leading-6'

export interface PublicSheetProps {
  title: ReactNode
  /** The heading takes the focus when the screen behind it changes. */
  titleRef?: Ref<HTMLHeadingElement>
  /** Less picture, for a long form. */
  low?: boolean
  /** Under a line at the end. */
  footer?: ReactNode
  children: ReactNode
}

/**
 * Sign-in and install: the picture edge to edge, and a sheet over its foot. On
 * a wide screen the picture fills the left and the sheet stands on the right.
 */
export function PublicSheet({ title, titleRef, low = false, footer, children }: PublicSheetProps) {
  return (
    <main className="flex min-h-[var(--app-h)] flex-col bg-card text-card-foreground nav:flex-row nav:bg-hood">
      <div
        className={cn(
          // vh, not dvh: the picture must not change size while the page scrolls.
          'relative shrink-0 overflow-hidden bg-hood nav:sticky nav:top-0 nav:h-[var(--app-h)] nav:max-h-none nav:min-w-0 nav:flex-1',
          low ? 'h-[20vh] min-h-[7.5rem] max-h-[14rem]' : 'h-[37.5vh] min-h-[9rem] max-h-[30rem]',
        )}
      >
        <Image
          src={CONVOY} alt="" fill loading="eager" fetchPriority="high" sizes="(max-width: 859px) 70vw, 75vw"
          className={cn('object-cover nav:object-[50%_60%]', low ? 'object-[50%_62%]' : 'object-[50%_80%]')}
        />
      </div>
      <div className="relative -mt-7 flex min-w-0 flex-1 flex-col rounded-t-[28px] bg-card px-5 pb-[calc(1.5rem+var(--safe-bottom))] pt-5 nav:-ml-6 nav:mt-0 nav:w-[31rem] nav:flex-none nav:justify-center nav:rounded-none nav:rounded-tl-sheet nav:px-14 nav:py-10">
        <div className="mx-auto w-full max-w-lg">
          <div className="flex items-center gap-[12px]">
            <Image src="/icon-192.png" alt="" width={64} height={64} className={cn('h-[64px] w-[64px] shrink-0 object-contain', EDGE_IN_DARK)} />
            <div className="min-w-0">
              <h1 ref={titleRef} tabIndex={-1} className="break-words text-[1.75rem] font-extrabold leading-8 tracking-[-0.02em] outline-none">{title}</h1>
              <p className="text-body-lg text-muted-foreground">TCN Protocol</p>
            </div>
          </div>
          {children}
          {footer && <div className="mt-6 border-t pt-3.5 text-body text-muted-foreground">{footer}</div>}
        </div>
      </div>
    </main>
  )
}
