"use client"

import { useEffect } from "react"
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "framer-motion"

/**
 * Animated circular progress ring for profile completion.
 * The stroke springs to `percent` and the number counts up in sync.
 * Colour shifts from red to gold to green as completeness rises.
 */
export function CompletionRing({
  percent,
  size = 120,
  strokeWidth = 10,
  label = "Complete",
  showLabel = true,
}: {
  percent: number
  size?: number
  strokeWidth?: number
  label?: string | null
  showLabel?: boolean
}) {
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius

  const reduceMotion = useReducedMotion()
  const progress = useMotionValue(0)
  const spring = useSpring(progress, { stiffness: 90, damping: 20 })
  const dashOffset = useTransform(spring, (v) => circumference - (v / 100) * circumference)

  useEffect(() => {
    const value = Math.max(0, Math.min(100, percent))
    progress.set(value)
    if (reduceMotion) spring.jump(value)
  }, [percent, progress, spring, reduceMotion])

  // Colour by completion band
  const color = `hsl(var(--${percent >= 100 ? "success" : percent >= 60 ? "warning" : "destructive"}-text))`

  const fontSizeClass =
    size >= 110
      ? "text-2xl font-bold"
      : size >= 80
      ? "text-base font-bold"
      : size >= 55
      ? "text-xs font-bold"
      : "text-xs font-bold"

  const showInnerLabel = showLabel && !!label && size >= 80

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: `${size / 16}rem`, height: `${size / 16}rem` }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          className="stroke-muted/40"
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          stroke={color}
          strokeDasharray={circumference}
          style={{ strokeDashoffset: dashOffset }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center p-0.5 text-center pointer-events-none">
        <AnimatedPercent spring={spring} className={fontSizeClass} />
        {showInnerLabel && (
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground leading-none mt-0.5">
            {label}
          </span>
        )}
      </div>
    </div>
  )
}

function AnimatedPercent({ spring, className }: { spring: ReturnType<typeof useSpring>; className?: string }) {
  const rounded = useTransform(spring, (v) => `${Math.round(v)}%`)
  return <motion.span className={`stat-figure leading-none ${className || "text-2xl font-bold"}`}>{rounded}</motion.span>
}
