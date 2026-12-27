import { cn } from '@/lib/utils'

export interface NumberPlateProps {
  /** The Cheetah's call sign, e.g. "Cheetah 1". Nothing is drawn without one. */
  callSign?: string | null
  /** The registration, set beside the plate and never on it. */
  registration?: string | null
  /** Puts the registration under the plate, right-aligned, as on My Ops. */
  stacked?: boolean
  className?: string
}

/**
 * A Cheetah, drawn as a number plate. White with a near-black keyline in both
 * themes, so it uses the two hood colours that never change with the theme.
 */
export function NumberPlate({ callSign, registration, stacked = false, className }: NumberPlateProps) {
  if (!callSign) return null
  const plate = (
    <span
      className={cn(
        'inline-block whitespace-nowrap rounded-[5px] bg-hood-foreground px-[9px] pb-[3px] pt-1 text-[0.875rem] font-extrabold leading-[1.125rem] tabular-nums text-hood',
        'shadow-[inset_0_0_0_1px_hsl(var(--hood-foreground)),inset_0_0_0_2px_hsl(var(--hood)),0_0_0_1px_hsl(var(--hood)/0.3)]',
        !registration && className,
      )}
    >
      {callSign}
    </span>
  )
  if (!registration) return plate
  return (
    <span className={cn('inline-flex shrink-0', stacked ? 'flex-col items-end gap-1.5' : 'items-center gap-2', className)}>
      {plate}
      <span className="whitespace-nowrap text-[0.875rem] leading-[1.125rem] tabular-nums text-muted-foreground">{registration}</span>
    </span>
  )
}
