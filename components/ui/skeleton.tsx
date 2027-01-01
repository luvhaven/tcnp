import { cn } from "@/lib/utils"

function Skeleton({
    className,
    ...props
}: React.HTMLAttributes<HTMLDivElement>) {
    return (
        // Still grey blocks in the shape of what is coming (.skeleton in globals.css).
        <div
            className={cn("skeleton rounded-md", className)}
            {...props}
        />
    )
}

export { Skeleton }
