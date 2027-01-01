import * as React from "react"
import { cn } from "@/lib/utils"

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> { }

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          // 56px on a phone, 44 with a mouse. A toolbar passes h-11 for 44 on both. Never under
          // 16px: a smaller field makes an iPhone zoom the page.
          "flex h-14 w-full rounded-md border-[1.5px] border-input bg-card px-3 py-2 text-body-lg file:border-0 file:bg-transparent file:text-row placeholder:text-muted-foreground aria-[invalid=true]:border-warning-edge disabled:cursor-not-allowed disabled:border-transparent disabled:bg-muted disabled:text-muted-foreground sm:h-11",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
