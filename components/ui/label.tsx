import * as React from "react"
import { cn } from "@/lib/utils"

const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn(
      // font-semibold is part of text-label; stated so a caller's own text size keeps it.
      "text-label font-semibold peer-disabled:cursor-not-allowed peer-disabled:text-muted-foreground",
      className
    )}
    {...props}
  />
))
Label.displayName = "Label"

export { Label }
