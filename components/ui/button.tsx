import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  // The focus ring is the page's own (:focus-visible in globals.css).
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-row transition-[color,background-color,border-color,transform] duration-fast ease-out disabled:pointer-events-none active:scale-[0.98] motion-reduce:transform-none [&_svg]:pointer-events-none [&_svg]:size-[1.125rem] [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        /** The orange action: the next thing to do. One on a screen. */
        default: "bg-primary text-primary-foreground hover:bg-primary-press active:bg-primary-press",
        /** Any other main action: Accept, Start check, Save beside an orange one. */
        dark: "bg-foreground text-card hover:bg-foreground/90 active:bg-foreground/80",
        /** Delete, and nothing else. */
        destructive: "border-[1.5px] border-destructive-text bg-transparent text-destructive-text hover:bg-destructive-wash active:bg-destructive-wash",
        outline: "border-[1.5px] border-input bg-card text-foreground hover:bg-accent active:bg-accent [.hood_&]:bg-transparent [.hood_&]:hover:bg-hood-2",
        secondary: "bg-secondary text-secondary-foreground hover:bg-accent active:bg-accent",
        ghost: "text-foreground hover:bg-accent active:bg-accent",
        link: "text-foreground underline underline-offset-4",
      },
      size: {
        // 44px everywhere; only `sm` is lower with a mouse, for tables and toolbars.
        default: "h-11 px-4",
        sm: "h-11 px-3 sm:h-9",
        /** The main button of a form: 56px on a phone. */
        lg: "h-14 px-6 sm:h-11",
        icon: "size-11 hit-area",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  /**
   * The action this button started is in flight: disables the button (so a
   * second tap cannot submit twice), marks it aria-busy and shows a spinner.
   */
  pending?: boolean
}

// A caller that sets its own height/size (dense table cells, `h-auto` list
// rows) keeps that size at every breakpoint. tailwind-merge only removes the
// unprefixed base class it conflicts with, so the `sm:` half of the
// mobile-first size would otherwise still win on desktop.
const EXPLICIT_SIZE = /(?:^|\s)!?(?:h|size)-\S+/
const RESPONSIVE_SIZE = /(?:^|\s)sm:(?:h|w|size)-\S+/g

/** Not ready: grey, whatever the button is. A pending button keeps its colour. */
const NOT_READY = "disabled:border-transparent disabled:bg-muted disabled:text-muted-foreground"
const NOT_READY_BARE = "disabled:text-muted-foreground"

function buttonClassName(
  variant: ButtonProps["variant"],
  size: ButtonProps["size"],
  className: string | undefined,
  pending: boolean
) {
  let base = buttonVariants({ variant, size })
  if (!pending) base = `${base} ${variant === "ghost" || variant === "link" ? NOT_READY_BARE : NOT_READY}`
  if (className && EXPLICIT_SIZE.test(className)) base = base.replace(RESPONSIVE_SIZE, "")
  return cn(base, className)
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, pending = false, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={buttonClassName(variant, size, className, pending)}
        ref={ref}
        disabled={disabled || pending}
        aria-busy={pending || undefined}
        {...props}
      >
        {/* Slot needs exactly one child, so asChild buttons skip the spinner. */}
        {pending && !asChild ? (
          <>
            <Loader2 className="animate-spin" aria-hidden="true" />
            {children}
          </>
        ) : children}
      </Comp>
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
