import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * A short tag. Amber is for late, blocked or offline; red for Broken Arrow and
 * a failed send. Good news is a green tick and the word, without a ground.
 */
const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-transparent px-2 py-[3px] text-caption font-semibold [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary-wash text-primary-text",
        secondary: "bg-secondary text-secondary-foreground",
        destructive: "bg-destructive text-destructive-foreground",
        outline: "border-input text-foreground",
        success: "px-0 text-foreground [&_svg]:text-success-text",
        warning: "bg-warning-wash text-warning-text",
        info: "bg-info-wash text-info-text",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
  VariantProps<typeof badgeVariants> { }

function Badge({ className, variant, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {variant === "success" && typeof children === "string" && <Check className="h-4 w-4" aria-hidden="true" />}
      {children}
    </span>
  )
}

export { Badge, badgeVariants }
