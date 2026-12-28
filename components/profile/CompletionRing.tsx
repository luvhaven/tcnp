/** How much of a profile is filled in: a still ring in the ink of the page, and the number. */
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
  const value = Math.round(Math.max(0, Math.min(100, percent)))

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} fill="none" strokeWidth={strokeWidth} className="-rotate-90" aria-hidden="true" focusable="false">
        <circle cx={size / 2} cy={size / 2} r={radius} className="stroke-border" />
        <circle
          cx={size / 2} cy={size / 2} r={radius} className="stroke-foreground"
          strokeDasharray={circumference} strokeDashoffset={circumference * (1 - value / 100)}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-0.5 text-center">
        <span className={`font-extrabold leading-none tabular-nums ${size >= 110 ? "text-title-lg" : size >= 80 ? "text-body-lg" : "text-caption"}`}>{value}%</span>
        {showLabel && !!label && size >= 80 && <span className="mt-0.5 text-caption text-muted-foreground">{label}</span>}
      </div>
    </div>
  )
}
