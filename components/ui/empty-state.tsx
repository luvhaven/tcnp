import * as React from "react"
import type { LucideIcon } from "lucide-react"
import { RoadMessage, type RoadState } from "@/components/route/EmptyRoad"

export interface EmptyStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  /** Accepted and not drawn: every empty list shows the empty road. */
  icon?: LucideIcon
  title: React.ReactNode
  description?: React.ReactNode
  /** Usually a <Button> that creates the first item or clears the filters. */
  action?: React.ReactNode
  /** `finished` when the list is empty because everything in it is done. */
  road?: Exclude<RoadState, "failed">
}

/**
 * "There is genuinely nothing here." Only render this once data has loaded
 * successfully — while loading show a skeleton, on failure an ErrorState.
 */
export function EmptyState({ icon: _icon, title, description, action, road = "empty", className, ...props }: EmptyStateProps) {
  return (
    <div className={className} {...props}>
      <RoadMessage state={road} title={title} action={action}>{description}</RoadMessage>
    </div>
  )
}
