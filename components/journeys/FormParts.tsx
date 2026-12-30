import type { ComponentProps, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/* What the planning forms (Papas, Journeys, Programmes) share. */

/** The phone's own list, drawn as the app's fields are. */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <span className="relative block">
      <select {...props} className={cn('block h-14 w-full appearance-none rounded-md border-[1.5px] border-input bg-card pl-3 pr-10 text-body-lg disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground aria-[invalid=true]:border-warning-edge sm:h-11', className)} />
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-[1.125rem] w-[1.125rem] -translate-y-1/2" aria-hidden="true" />
    </span>
  )
}

/**
 * Cancel and Save, always in reach: these forms are several screens long on a
 * phone. Two buttons too wide for one row stack, the main one on top. Large words
 * always stack on a phone, or the spinner would put Cancel under the finger that
 * pressed Save. The bottom margin has to win over the form's own spacing.
 */
export function FormFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky -bottom-4 z-[1] -mx-4 !-mb-4 mt-6 flex flex-wrap-reverse justify-end gap-2 border-t border-border bg-card px-4 py-3 max-sm:-bottom-[calc(1rem+var(--safe-bottom))] max-sm:!-mb-[calc(1rem+var(--safe-bottom))] max-sm:pb-[calc(0.75rem+var(--safe-bottom))] sm:-bottom-6 sm:-mx-6 sm:!-mb-6 sm:px-6 max-sm:[&>*]:flex-1 large-text:max-sm:[&>*]:min-w-full">
      {children}
    </div>
  )
}

/** Something is late, missing or did not load: a sentence, and the button that puts it right. */
export function Notice({ role = 'status', action, className, children }: { role?: 'status' | 'alert'; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div role={role} className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body', className)}>
      <span className="min-w-0 flex-[1_1_14rem] break-words">{children}</span>
      {action}
    </div>
  )
}
