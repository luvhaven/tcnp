'use client'

import * as React from 'react'
import { HoodFrame, type HoodBarProps } from '@/components/route/Hood'

/** The same props as `PageHeader` (components/ui/page-header.tsx), so a page changes only the name. */
export interface PageHoodProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'>, Pick<HoodBarProps, 'title' | 'titleId' | 'actions' | 'quick' | 'leading'> {
  /** Accepted for the swap and not drawn: the hood has no icon tile. */
  icon?: React.ComponentType<{ className?: string }>
  /** Accepted for the swap and not used: red is only for Broken Arrow, delete and a failed send. */
  tone?: 'primary' | 'destructive' | 'neutral'
  /** Beside the title. A string becomes a quiet tag; a node is rendered as given. */
  badge?: React.ReactNode
  /** One line. Longer text is cut with an ellipsis, so say the most useful thing first. */
  description?: React.ReactNode
  /** A `HoodTabs`. The `Tabs` root then goes around both this hood and the page's content. */
  tabs?: React.ReactNode
}

/** The short hood: the title strip of every page that is not My Ops or the dashboard. */
export function PageHood({ icon: _icon, tone: _tone, badge, tabs, ...props }: PageHoodProps) {
  return (
    <HoodFrame
      {...props}
      status={typeof badge === 'string'
        ? badge && <span className="inline-block rounded-[6px] bg-hood-2 px-2 py-0.5 text-[0.875rem] font-semibold leading-[1.125rem] text-hood-muted">{badge}</span>
        : badge}
    >
      {tabs && <div className="pb-1.5">{tabs}</div>}
    </HoodFrame>
  )
}
