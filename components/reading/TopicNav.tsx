'use client'

import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

/** The topics of a long page to read: the Guide and the SOP manual. */
export interface Topic {
  id: string
  title: string
  /** A quiet second line: the SOP number. */
  detail?: string
}

interface TopicNavProps {
  /** Names the list for a screen reader. */
  label: string
  topics: Topic[]
  /** Null while search results are shown instead of a topic. */
  active: string | null
  onPick: (id: string) => void
  className?: string
}

const CHOSEN = 'bg-primary-wash shadow-[inset_4px_0_0_hsl(var(--marker))]'

/** Every topic, one under the other. */
export function TopicList({ label, topics, active, onPick, className }: TopicNavProps) {
  return (
    <nav aria-label={label} className={cn('overflow-hidden rounded-xl bg-card text-card-foreground', className)}>
      <ul role="list">
        {topics.map(topic => (
          <li key={topic.id} className="relative before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-border first:before:hidden">
            <button
              type="button"
              onClick={() => onPick(topic.id)}
              aria-current={active === topic.id ? 'page' : undefined}
              className={cn(
                'flex min-h-12 w-full flex-col justify-center px-3.5 py-2 text-left focus-visible:outline-offset-[-3px] active:bg-muted',
                active === topic.id ? CHOSEN : 'hover:bg-muted/50',
              )}
            >
              <span className={cn('break-words text-body', active === topic.id ? 'font-bold' : 'font-semibold')}>{topic.title}</span>
              {topic.detail && <span className={cn('text-caption tabular-nums', active !== topic.id && 'text-muted-foreground')}>{topic.detail}</span>}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** Phones: the topics in one row that scrolls sideways, above what is being read. */
export function TopicStrip({ label, topics, active, onPick, className }: TopicNavProps) {
  const strip = useRef<HTMLElement>(null)

  // Opened from a link, the chosen topic can be far along the row. Only the row
  // is moved: scrollIntoView would move the page as well.
  useEffect(() => {
    const row = strip.current
    const chosen = row?.querySelector<HTMLElement>('[aria-current]')
    if (!row || !chosen) return
    const from = chosen.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft
    if (from < row.scrollLeft || from + chosen.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = Math.max(0, from - 12)
  }, [active])

  return (
    <nav ref={strip} aria-label={label} className={cn('sheet-bleed flex gap-2 overflow-x-auto px-3 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', className)}>
      {topics.map(topic => (
        <button
          key={topic.id}
          type="button"
          onClick={() => onPick(topic.id)}
          aria-current={active === topic.id ? 'page' : undefined}
          className={cn(
            'min-h-11 shrink-0 whitespace-nowrap rounded-md border-[1.5px] px-3.5 text-body font-semibold active:bg-muted',
            active === topic.id ? 'border-foreground bg-foreground text-card' : 'border-input bg-card',
          )}
        >
          {topic.title}
        </button>
      ))}
    </nav>
  )
}
