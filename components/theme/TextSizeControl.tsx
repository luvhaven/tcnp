'use client'

import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTextSize } from '@/hooks/useTextSize'
import { DEFAULT_TEXT_SIZE, TEXT_SIZES, setTextSize, stepTextSize, type TextSize } from '@/lib/text-size'
import { cn } from '@/lib/utils'

const NAMES: Record<TextSize, string> = {
  90: 'Small', 100: 'Default', 110: 'Large', 120: 'Larger', 130: 'Largest',
}

/** The nearest box that scrolls, so the page can be moved under a control. */
function scrollerOf(element: HTMLElement) {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return box
  }
  return null
}

/**
 * Smaller, slider, larger. The whole app changes as it moves, so the page
 * itself is the preview.
 */
export function TextSizeControl({ className }: { className?: string }) {
  const size = useTextSize()
  const track = useRef<HTMLDivElement>(null)
  const held = useRef(false)
  const shift = useRef(0)
  const slider = useRef<HTMLInputElement>(null)
  const smallest = size === TEXT_SIZES[0]
  const largest = size === TEXT_SIZES[TEXT_SIZES.length - 1]

  // The page around this control grows with the text, which would slide it out
  // from under the finger or pointer. Scroll by the difference, and while a
  // pointer is on it hold its width and place, so A can be pressed again without
  // looking for it and the slider does not run away from a drag.
  const change = (next: TextSize) => {
    if (next === size) return
    const before = track.current?.getBoundingClientRect()
    setTextSize(next)
    const row = track.current
    if (!row || !before) return
    if (held.current) row.style.width = `${before.width}px`
    const after = row.getBoundingClientRect()
    if (after.top !== before.top) scrollerOf(row)?.scrollBy({ top: after.top - before.top, behavior: 'instant' })
    if (held.current) {
      shift.current += before.left - after.left
      row.style.transform = `translateX(${shift.current}px)`
    }
  }
  const release = () => {
    held.current = false
    shift.current = 0
    track.current?.style.removeProperty('width')
    track.current?.style.removeProperty('transform')
  }

  return (
    <div id="text-size" role="group" aria-labelledby="text-size-label" className={cn('scroll-mt-4', className)}>
      <div className="flex min-h-9 items-center justify-between gap-3">
        <p className="text-sm">
          <span id="text-size-label" className="font-medium">Text size</span>
          <span role="status" className="ml-2 text-muted-foreground">{NAMES[size]}</span>
        </p>
        {size !== DEFAULT_TEXT_SIZE && (
          <Button type="button" variant="ghost" size="sm" className="-mr-3" onClick={() => { slider.current?.focus({ preventScroll: true }); change(DEFAULT_TEXT_SIZE) }}>Reset</Button>
        )}
      </div>
      {/* aria-disabled, not disabled: a disabled button would drop the keyboard's place.
          Sizes in px: this row is the one thing that must not move while it is used. */}
      <div ref={track} onPointerEnter={() => { held.current = true }} onPointerLeave={release} className="mt-2 flex items-center gap-[12px]">
        <Button type="button" variant="outline" size="icon" aria-label="Smaller text" aria-disabled={smallest} className="size-[44px] aria-disabled:opacity-50 sm:size-[36px]" onClick={() => change(stepTextSize(size, -1))}>
          <span aria-hidden="true" className="text-xs font-semibold">A</span>
        </Button>
        <input
          ref={slider}
          type="range"
          min={0}
          max={TEXT_SIZES.length - 1}
          step={1}
          value={TEXT_SIZES.indexOf(size)}
          onChange={event => change(TEXT_SIZES[Number(event.target.value)])}
          aria-labelledby="text-size-label"
          aria-valuetext={`${NAMES[size]}, ${size}%`}
          className="h-[44px] min-w-0 flex-1 cursor-pointer accent-primary"
        />
        <Button type="button" variant="outline" size="icon" aria-label="Larger text" aria-disabled={largest} className="size-[44px] aria-disabled:opacity-50 sm:size-[36px]" onClick={() => change(stepTextSize(size, 1))}>
          <span aria-hidden="true" className="text-xl font-semibold leading-none">A</span>
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Applies to the whole app on this device.</p>
    </div>
  )
}
