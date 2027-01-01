"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import { isNativeShell } from "@/lib/native-shell"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

/**
 * Hand-rolled dialog (not Radix). The visual shell was already here; what it was
 * missing was every keyboard and screen-reader behaviour a modal owes you:
 *
 *  - Escape closed nothing. The overlay was click-only, so a keyboard user who
 *    opened a dialog had no way out of it.
 *  - Focus stayed on the trigger behind the overlay, and Tab walked straight out
 *    of the dialog into the page underneath it.
 *  - Closing dropped focus to the top of the document instead of returning it.
 *  - No role, no aria-modal, no accessible name, so it announced as a plain group.
 *  - The page behind it scrolled.
 *
 * Unsaved work: pass `dirty` while the form holds something the officer would
 * lose. Escape, the backdrop, Close and <DialogClose> then ask before closing.
 */

type DialogContextValue = {
  titleId: string
  descriptionId: string
  hasDescription: boolean
  registerDescription: () => void
  /** Closes, or asks first when there is unsaved work. */
  onClose: () => void
}

const DialogContext = React.createContext<DialogContextValue | null>(null)

/**
 * Open dialogs, oldest first. One dialog can open another on top of itself
 * (the photo cropper over a Papa's photo step); only the last one answers
 * Escape and Tab, so Escape closes the top dialog and not both.
 */
const openDialogs: object[] = []
/** The page's own overflow, put back when the last dialog closes. */
let pageOverflow = ""

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

interface DialogProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** True while closing would lose something the officer typed or chose. */
  dirty?: boolean
  children: React.ReactNode
}

const Dialog = ({ open, onOpenChange, dirty = false, children }: DialogProps) => {
  const reactId = React.useId()
  const containerRef = React.useRef<HTMLDivElement>(null)
  const [hasDescription, setHasDescription] = React.useState(false)
  const [mounted, setMounted] = React.useState(false)
  const [askingToDiscard, setAskingToDiscard] = React.useState(false)
  const onOpenChangeRef = React.useRef(onOpenChange)
  const dirtyRef = React.useRef(dirty)

  // Render overlays under document.body so fixed positioning is not captured
  // by animated/scrolling page containers (which otherwise clip tall dialogs).
  React.useEffect(() => setMounted(true), [])

  // Form parents often pass inline guards. Keep their latest callback without
  // treating each keystroke as a new dialog lifecycle (which reclaims focus).
  React.useEffect(() => { onOpenChangeRef.current = onOpenChange }, [onOpenChange])
  React.useEffect(() => { dirtyRef.current = dirty }, [dirty])
  const close = React.useCallback(() => {
    if (dirtyRef.current) setAskingToDiscard(true)
    else onOpenChangeRef.current?.(false)
  }, [])
  // A save that finishes while the question is up closes the form itself.
  React.useEffect(() => { if (!open) setAskingToDiscard(false) }, [open])

  // A DialogDescription tells us it exists on mount, so aria-describedby only
  // points at an element that is actually on the page.
  const registerDescription = React.useCallback(() => setHasDescription(true), [])

  React.useEffect(() => {
    if (!open || !mounted) return

    // Remember who opened this so focus can go back there on close. Without it,
    // dismissing a dialog drops the keyboard user at the top of the document.
    const previouslyFocused = document.activeElement as HTMLElement | null

    // Move focus into the dialog: the first control if there is one, otherwise
    // the panel itself, which carries tabIndex={-1} for exactly this. The
    // panel, not the wrapper around it: the wrapper has no role or name, so on
    // a phone nothing was announced and the next swipe read the page behind.
    const container = containerRef.current
    const panel = container?.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? container
    const first = container?.querySelector<HTMLElement>(FOCUSABLE)
    // On a phone, focusing a text field raises the keyboard over half the
    // sheet before the officer has read it; focus the panel there instead.
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
    ;(touch ? panel : first ?? panel)?.focus()

    const self = {}
    openDialogs.push(self)

    const onKeyDown = (event: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== self) return
      // An open menu, list or calendar inside the dialog has already used this
      // key to close itself (Radix prevents the default when it does).
      if (event.defaultPrevented) return
      if (event.key === "Escape") {
        event.stopPropagation()
        close()
        return
      }

      if (event.key !== "Tab" || !container) return

      // Keep Tab inside the dialog. Re-query every time, because the contents of
      // these dialogs change as their forms validate and reveal fields.
      const focusable = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE)
      ).filter((el) => el.offsetParent !== null || el === container)

      if (focusable.length === 0) {
        event.preventDefault()
        container.focus()
        return
      }

      const firstEl = focusable[0]
      const lastEl = focusable[focusable.length - 1]
      const active = document.activeElement

      if (event.shiftKey && (active === firstEl || active === panel || active === container)) {
        event.preventDefault()
        lastEl.focus()
      } else if (!event.shiftKey && active === lastEl) {
        event.preventDefault()
        firstEl.focus()
      }
    }

    document.addEventListener("keydown", onKeyDown)

    // Hold the page still behind the overlay, and tell globals.css a dialog is
    // up (it hides the install card; not every phone has :has()).
    if (openDialogs.length === 1) pageOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    document.documentElement.setAttribute("data-dialog-open", "")

    return () => {
      document.removeEventListener("keydown", onKeyDown)
      const at = openDialogs.indexOf(self)
      if (at !== -1) openDialogs.splice(at, 1)
      // Only the last one out: two dialogs removed together clean up parent
      // first, and the child then put "hidden" back on the page for good.
      if (openDialogs.length === 0) {
        document.body.style.overflow = pageOverflow
        document.documentElement.removeAttribute("data-dialog-open")
      }
      previouslyFocused?.focus?.()
    }
  }, [open, close, mounted])

  // On a phone the keyboard lies over the bottom of the sheet, and the sheet's
  // own scroll ends down there: the last fields and Save of a long form could
  // not be brought out from behind it. While the keyboard is up such a form can
  // scroll that much further. Only room below the content is added, so nothing
  // the officer is looking at moves. A form short enough not to scroll is left
  // alone (the page itself can be dragged), and so is the phone app, whose
  // window shrinks for the keyboard.
  React.useEffect(() => {
    const view = window.visualViewport
    if (!open || !mounted || !view || isNativeShell()) return
    const makeRoom = () => {
      const panel = containerRef.current?.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]')
      if (!panel) return
      const room = parseFloat(panel.style.getPropertyValue("--kb")) || 0
      // Less than this is a browser toolbar, and pinch-zoom is not a keyboard.
      const covered = view.scale === 1 ? Math.round(window.innerHeight - view.height) : 0
      const scrolls = panel.scrollHeight - room > panel.clientHeight
      panel.style.setProperty("--kb", `${covered >= 120 && scrolls ? covered : 0}px`)
    }
    view.addEventListener("resize", makeRoom)
    return () => view.removeEventListener("resize", makeRoom)
  }, [open, mounted])

  if (!open || !mounted) return null

  return createPortal(
    <DialogContext.Provider
      value={{
        titleId: `${reactId}-title`,
        descriptionId: `${reactId}-description`,
        hasDescription,
        registerDescription,
        onClose: close,
      }}
    >
      {/* Phones: a sheet that rises from the bottom edge, full width, within
          thumb reach. From sm up: the centred dialog. */}
      <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto overscroll-contain sm:items-center sm:p-4">
        <div
          className="dialog-overlay-in fixed inset-0 bg-black/50 backdrop-blur-sm"
          onClick={close}
          aria-hidden="true"
        />
        <div
          ref={containerRef}
          tabIndex={-1}
          className="dialog-content-in relative outline-none z-50 flex max-h-[calc(100dvh-2.5rem)] w-full max-w-full justify-center overscroll-contain sm:w-auto sm:max-h-[calc(100dvh-2rem)]"
        >
          {children}
        </div>
      </div>
      {askingToDiscard && (
        <Dialog open onOpenChange={() => setAskingToDiscard(false)}>
          <DialogContent role="alertdialog" showClose={false} className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Leave without saving?</DialogTitle>
              <DialogDescription>What you entered here has not been saved and will be lost.</DialogDescription>
            </DialogHeader>
            <DialogFooter className="mt-4">
              <Button type="button" variant="outline" onClick={() => setAskingToDiscard(false)}>
                Keep editing
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setAskingToDiscard(false)
                  onOpenChangeRef.current?.(false)
                }}
              >
                Leave without saving
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </DialogContext.Provider>,
    document.body,
  )
}

const DialogContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    /** Pass false when the dialog draws its own close control. */
    showClose?: boolean
  }
>(({ className, children, showClose = true, ...props }, ref) => {
  const ctx = React.useContext(DialogContext)

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={ctx?.titleId}
      aria-describedby={ctx?.hasDescription ? ctx.descriptionId : undefined}
      tabIndex={-1}
      className={cn(
        "relative max-h-[calc(100dvh-2.5rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-xl border bg-background p-4 shadow-elevation-xl outline-none sm:max-h-[calc(100dvh-2rem)] sm:p-6",
        // Phone sheet: edge to edge, square at the bottom, clear of the
        // phone's gesture bar. Written as max-sm so a caller's own max-w-* or
        // rounded-* (meant for desktop) cannot shrink the sheet.
        "max-sm:max-w-none max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[calc(1rem+var(--safe-bottom)+var(--kb,0px))]",
        className
      )}
      {...props}
    >
      {children}
      {/* Always one obvious way out. It comes after the content in the page
          order, so opening a dialog still puts the keyboard on its first
          field, not on Close. Some dialogs had no Cancel at all, and
          on a phone the strip of backdrop above a sheet is easy to miss. */}
      {showClose && ctx?.onClose && (
        <button
          type="button"
          aria-label="Close"
          onClick={ctx.onClose}
          className="hit-area absolute right-2 top-2 z-10 grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  )
})
DialogContent.displayName = "DialogContent"

/**
 * A Cancel button for a footer. It closes the way Escape does, so it also asks
 * first when the dialog is `dirty`.
 */
const DialogClose = ({ onClick, ...props }: React.ComponentProps<typeof Button>) => {
  const ctx = React.useContext(DialogContext)
  return (
    <Button
      type="button"
      variant="outline"
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) ctx?.onClose()
      }}
      {...props}
    />
  )
}
DialogClose.displayName = "DialogClose"

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex flex-col space-y-1.5 px-8 text-center sm:pl-0 sm:text-left", className)}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, id, ...props }, ref) => {
  const ctx = React.useContext(DialogContext)
  return (
    <h2
      ref={ref}
      id={id ?? ctx?.titleId}
      className={cn("text-title-sm font-semibold leading-tight tracking-tight", className)}
      {...props}
    />
  )
})
DialogTitle.displayName = "DialogTitle"

const DialogDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, id, ...props }, ref) => {
  const ctx = React.useContext(DialogContext)
  const register = ctx?.registerDescription

  React.useEffect(() => {
    register?.()
  }, [register])

  return (
    <p
      ref={ref}
      id={id ?? ctx?.descriptionId}
      className={cn("text-body text-muted-foreground", className)}
      {...props}
    />
  )
})
DialogDescription.displayName = "DialogDescription"

const DialogTrigger = ({
  asChild,
  children,
  ...props
}: {
  asChild?: boolean
  children: React.ReactNode
} & React.HTMLAttributes<HTMLElement>) => {
  if (asChild) {
    return <>{children}</>
  }
  return <div {...props}>{children}</div>
}
DialogTrigger.displayName = "DialogTrigger"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

export { Dialog, DialogTrigger, DialogContent, DialogClose, DialogHeader, DialogTitle, DialogDescription, DialogFooter }
