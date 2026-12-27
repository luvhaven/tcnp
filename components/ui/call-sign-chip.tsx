"use client"

import * as React from "react"
import { CallSignGlyph, signToneClass } from "@/components/route/CallSignGlyph"
import { getCallSignLabel, getCallSignVisual } from "@/lib/constants/call-signs"
import { routeSign } from "@/lib/route/signs"
import { cn } from "@/lib/utils"

export interface CallSignChipProps extends React.HTMLAttributes<HTMLSpanElement> {
    /** Underscored call sign key, e.g. 'first_course', or a lifecycle status. */
    callSign: string | null | undefined
    /** 'solid' puts Broken Arrow on red; every other call sign looks the same in both. */
    variant?: "solid" | "soft"
    size?: "sm" | "md"
    /** Accepted for older callers and not used: a call sign is always its drawing and its word. */
    hideIcon?: boolean
    /** Override the visible text (defaults to the SOP label). */
    label?: string
}

/**
 * A journey call sign in a line of text or a tag: the drawing, then the word.
 * For a call sign with its meaning under it, use CallSignLabel (components/route/CallSignGlyph).
 */
export function CallSignChip({
    callSign,
    variant = "solid",
    size = "md",
    hideIcon: _hideIcon,
    label,
    className,
    ...props
}: CallSignChipProps) {
    const text = label ?? (callSign ? getCallSignLabel(callSign) : "Not set")
    const isCritical = getCallSignVisual(callSign).severity === "critical"
    const onRed = isCritical && variant === "solid"

    return (
        <span
            className={cn(
                "inline-flex max-w-full items-center gap-2 whitespace-nowrap text-caption font-bold",
                onRed ? "rounded-sm bg-destructive px-2 py-1 text-destructive-foreground" : signToneClass(routeSign(callSign)),
                className
            )}
            // Screen readers get the severity, not just the radio jargon
            aria-label={isCritical ? `${text}, emergency` : text}
            {...props}
        >
            <CallSignGlyph sign={callSign} width={size === "sm" ? 34 : 40} white={onRed} />
            <span className="truncate">{text}</span>
        </span>
    )
}

export default CallSignChip
