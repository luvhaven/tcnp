"use client"

import * as React from "react"
import * as SwitchPrimitives from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"

const Switch = React.forwardRef<
    React.ElementRef<typeof SwitchPrimitives.Root>,
    React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
    <SwitchPrimitives.Root
        className={cn(
            // On: a dark track with a piece of the line and the orange marker at its end. Off: hollow.
            "peer hit-area relative inline-flex h-[30px] w-[52px] shrink-0 cursor-pointer items-center rounded-full border-[1.5px] transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-60",
            "data-[state=checked]:border-foreground data-[state=checked]:bg-foreground data-[state=unchecked]:border-input data-[state=unchecked]:bg-card",
            "before:absolute before:left-2 before:top-1/2 before:-mt-px before:h-0.5 before:w-4 before:rounded-full before:bg-card data-[state=unchecked]:before:hidden",
            className
        )}
        {...props}
        ref={ref}
    >
        <SwitchPrimitives.Thumb
            className={cn(
                "pointer-events-none relative block h-[22px] w-[22px] rounded-full transition-transform duration-200 ease-out data-[state=checked]:translate-x-[25px] data-[state=checked]:bg-primary data-[state=unchecked]:translate-x-[2.5px] data-[state=unchecked]:bg-input motion-reduce:transition-none"
            )}
        />
    </SwitchPrimitives.Root>
))
Switch.displayName = SwitchPrimitives.Root.displayName

export { Switch }
