'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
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
        <div>
            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                aria-expanded={isOpen}
                className="flex min-h-[52px] w-full items-center justify-between gap-3 py-2 text-left text-row"
            >
                <span className="min-w-0 break-words">{title}</span>
                <ChevronDown className={cn('h-5 w-5 shrink-0', isOpen && 'rotate-180')} aria-hidden />
            </button>
            {isOpen && (
                <div className="space-y-4 pb-4">
                    {sections.map(section => (
                        <div key={section.title}>
                            <p className="mb-1 text-caption text-muted-foreground">{section.title}</p>
                            <div className="space-y-2 rounded-lg bg-muted px-3.5 py-3 text-body-lg [--sf:var(--muted)]">
                                {section.lines.map(line => <p key={line}>{line}</p>)}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

// ─── Main Panel ───────────────────────────────────────────────────────────────
// Sits inside a closed section of My Operations, so it draws no card of its own.
// The call signs are on the mission card; every one of them is in the SOP.
export default function DOHelpPanel() {
    return (
        <div>
            <dl className="space-y-3 text-body">
                {/* The SITREP timer and its All normal button are on the mission card itself. */}
                <div>
                    <dt className="font-bold">SITREP</dt>
                    <dd>Send one to Command every 3 minutes while in transit: tap All normal on your mission card, or send a call sign. The timer starts by itself and pauses at the Theatre.</dd>
                </div>
                <div>
                    <dt className="font-bold">Several journeys</dt>
                    <dd>One Papa can have several journeys. Finish each one and rate its driver. At Eagle Square, finish as soon as Papa has boarded: choose “his sessions are over” to open the post-op report, or “for another city” if he is still with us.</dd>
                </div>
                <div>
                    <dt className="font-bold">Another city</dt>
                    <dd>Going with Papa? At Eagle Square tap “I am travelling with Papa” and choose the city. Your duty stays open: report when you arrive, and finish it there once he is settled or has boarded his flight after the event.</dd>
                </div>
            </dl>

            <div className="mt-3 divide-y divide-border border-y border-border">
                <ScriptViewer title="Reception briefing script" sections={RECEPTION_SCRIPT} />
                <ScriptViewer title="Farewell and departure script" sections={DEPARTURE_SCRIPT} />
            </div>
            <Link href="/sop#delta-oscar" className="mt-1 inline-flex min-h-11 items-center text-body font-bold underline underline-offset-4">
                Full SOP, with every call sign
            </Link>
        </div>
    )
}
