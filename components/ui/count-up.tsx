"use client"

import { useLayoutEffect, useRef } from "react"
import { cn } from "@/lib/utils"

const COUNT_MS = 500

/**
 * A figure that counts to its new value when it changes (a live update).
 *
 * The page always holds the real number: it used to start at 0 and wait until
 * it was scrolled into view, so a figure near the bottom of a phone screen read
 * "0" for as long as it stayed there, and with reduced motion too.
 */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const shown = useRef(value)

  useLayoutEffect(() => {
    const from = shown.current
    const element = ref.current
    if (from === value || !element) return
    const settle = () => { shown.current = value; element.textContent = value.toLocaleString() }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { settle(); return }

    let frame = 0
    const started = performance.now()
    const step = (now: number) => {
      const done = Math.min(1, Math.max(0, (now - started) / COUNT_MS))
      if (done === 1) { settle(); return }
      shown.current = Math.round(from + (value - from) * (1 - (1 - done) ** 3))
      element.textContent = shown.current.toLocaleString()
      frame = requestAnimationFrame(step)
    }
    step(started)
    return () => cancelAnimationFrame(frame)
  }, [value])

  return <span ref={ref} className={cn("stat-figure", className)}>{value.toLocaleString()}</span>
}
