'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
    Radio, Timer, BookOpen, ChevronDown, ChevronUp,
    Play, Pause, RotateCcw, ClipboardList, PhoneCall, Plane } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SITREP_CODES } from '@/lib/constants/call-signs'
import Link from 'next/link'

// ─── Script viewer ────────────────────────────────────────────────────────────
type ScriptSection = { title: string; lines: string[] }

const RECEPTION_SCRIPT: ScriptSection[] = [
    {
        title: 'Arrival Welcome',
        lines: [
            '"Good [morning/evening/afternoon], [Sir/Ma], welcome to [City/Hotel Name]."',
            '"I\'m [Your Name], your Duty Officer for this visit."',
            '"Your room is ready. May I escort you?"',
        ]
    },
    {
        title: 'Room Briefing',
        lines: [
            '"Your room is on the [X] floor. Here is your key card."',
            '"Wi-Fi: [Network] / Password: [Password] — already loaded on your device."',
            '"Meals will be served at [time]. Room service is available."',
            '"I am stationed [location] and reachable at all times."',
        ]
    },
    {
        title: 'Schedule Update',
        lines: [
            '"Tomorrow\'s schedule: Breakfast at [time], departure at [time]."',
            '"I will be here [X] minutes before pickup. Please let me know your needs."',
        ]
    },
]

const DEPARTURE_SCRIPT: ScriptSection[] = [
    {
        title: 'Farewell at Eagle Square',
        lines: [
            '"[Sir/Ma], your flight [Flight No.] departs at [time]."',
            '"Check-in is open. Your bags have been tagged."',
            '"It has been an honour serving you. Safe travels!"',
        ]
    },
    {
        title: 'Closing',
        lines: [
            '"Please send my regards to [family/leadership]."',
            '"We await your next visit — God bless!"',
        ]
    },
]

function ScriptViewer({ title, sections }: { title: string; sections: ScriptSection[] }) {
    const [isOpen, setIsOpen] = useState(false)

    return (
        <div className={cn('overflow-hidden rounded-xl border', isOpen ? 'border-primary/30' : 'border-border')}>
            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                aria-expanded={isOpen}
                className="flex min-h-12 w-full items-center justify-between p-3 transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
                <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-primary" aria-hidden />
                    <span className="text-sm font-medium">{title}</span>
                </div>
                {isOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden /> : <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />}
            </button>
            {isOpen && (
                <div className="px-4 pb-4 space-y-4 border-t border-border/40">
                    {sections.map((section, si) => (
                        <div key={si} className="mt-3">
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{section.title}</p>
                            <div className="space-y-2">
                                {section.lines.map((line, li) => (
                                    <p key={li} className="rounded-md border border-border/40 bg-muted/30 px-3 py-2 text-sm italic leading-relaxed text-foreground/90">
                                        {line}
                                    </p>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

// ─── Main Panel ───────────────────────────────────────────────────────────────
export default function DOHelpPanel() {
    return (
        <Card>
            <CardHeader className="pb-3">
                <CardTitle className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-base">
                        <Radio className="h-4 w-4 text-primary" aria-hidden />
                        DO Quick Reference
                    </div>
                    <Link href="/sop#delta-oscar" className="flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline">
                        <ClipboardList className="h-4 w-4" aria-hidden />Full SOP
                    </Link>
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                {/* The SITREP timer and its All normal button are on the mission card itself. */}
                <p className="flex items-start gap-2 rounded-lg border border-border/40 bg-muted/30 p-3 text-sm text-muted-foreground">
                    <Timer className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                    Send a SITREP to Command every 3 minutes while in transit: tap All normal on your mission card, or send a call sign. The timer starts by itself and pauses at the Theatre.
                </p>
                <p className="flex items-start gap-2 rounded-lg border border-border/40 bg-muted/30 p-3 text-sm text-muted-foreground">
                    <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                    One Papa can have several journeys. Finish each one and rate its driver. At Eagle Square, finish as soon as Papa has boarded: choose “his sessions are over” to open the post-op report, or “for another city” if he is still with us.
                </p>
                <p className="flex items-start gap-2 rounded-lg border border-border/40 bg-muted/30 p-3 text-sm text-muted-foreground">
                    <Plane className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                    Going with Papa to another city? At Eagle Square tap “I am travelling with Papa” and choose the city. Your duty stays open: report when you arrive, and finish it there once he is settled or has boarded his flight after the event.
                </p>

                <div className="border-t border-border/30 pt-3 space-y-2">
                    {/* Reception Script */}
                    <ScriptViewer title="Reception Briefing Script" sections={RECEPTION_SCRIPT} />
                    {/* Departure Script */}
                    <ScriptViewer title="Farewell / Departure Script" sections={DEPARTURE_SCRIPT} />
                </div>

                {/* SITREP Codes quick ref — complete glossary per SOP TCNP.01.05 */}
                <div className="rounded-xl border border-border/40 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <PhoneCall className="h-4 w-4 text-muted-foreground" aria-hidden />
                            <span className="text-sm font-semibold">Call signs</span>
                        </div>
                        <Badge variant="outline" className="font-mono text-xs">SOP TCNP.01.05</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                        {SITREP_CODES.map(({ code, meaning, kind }) => (
                            <div
                                key={code}
                                className={cn(
                                    'flex flex-col rounded-lg px-2 py-1.5 border',
                                    kind === 'emergency'
                                        ? 'bg-destructive/10 border-destructive/40'
                                        : kind === 'broadcast' || kind === 'position'
                                            ? 'bg-info/10 border-info/30'
                                            : 'bg-muted/30 border-border/30'
                                )}
                            >
                                <span className={cn(
                                    'font-mono text-xs font-bold',
                                    kind === 'emergency' ? 'text-destructive' : kind === 'broadcast' || kind === 'position' ? 'text-info' : 'text-primary'
                                )}>
                                    {code}
                                </span>
                                <span className="text-xs leading-snug text-muted-foreground">{meaning}</span>
                            </div>
                        ))}
                    </div>
                </div>
            </CardContent>
        </Card>
    )
}
