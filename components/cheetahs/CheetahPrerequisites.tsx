'use client'

import { useState } from 'react'
import { TickBox } from '@/components/units/panel-parts'
import { cn } from '@/lib/utils'

// SOP: Every Cheetah must carry these prerequisites before any operation
const PREREQUISITES = [
    { item: 'Vanity pack: tissues, wipes, extras', category: 'Comfort' },
    { item: 'Chilled water, two bottles or more', category: 'Comfort' },
    { item: 'Umbrellas in the boot', category: 'Weather' },
    { item: 'Mints or breath fresheners', category: 'Comfort' },
    { item: 'Music Papa likes', category: 'Comfort' },
    { item: 'Radio or phone, charged', category: 'Contact' },
    { item: 'Torch, for night operations', category: 'Safety' },
    { item: 'First aid kit', category: 'Safety' },
    { item: 'Clean inside: vacuumed, no odours', category: 'Cleanliness' },
    { item: 'Air freshener, or a pleasant scent', category: 'Cleanliness' },
    { item: 'Temperature set the way Papa likes it', category: 'Comfort' },
]

/**
 * A reminder list only. There is no table to record it in, so it has no
 * Confirm button and never says "confirmed": the ticks live on this screen
 * until it closes, and the card says so.
 */
export default function CheetahPrerequisites({ cheetahCallSign, flat = false }: { cheetahId: string; cheetahCallSign: string; /** Without its own panel, for a dialog that already is one. */ flat?: boolean }) {
    const [checks, setChecks] = useState<boolean[]>(Array(PREREQUISITES.length).fill(false))

    const checkedCount = checks.filter(Boolean).length

    return (
        <section aria-label="What the Cheetah carries" className={cn('min-w-0', !flat && 'rounded-xl bg-card p-4 text-card-foreground [--sf:var(--card)]')}>
            <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-title-sm">What it carries</h3>
                <span className="text-caption tabular-nums text-muted-foreground" aria-live="polite">{checkedCount} of {PREREQUISITES.length}<span className="sr-only"> ticked</span></span>
            </div>
            <p className="mt-1 text-caption text-muted-foreground">
                A reminder of what {cheetahCallSign} should carry. Your ticks are not saved and nobody else sees them.
            </p>
            <ul role="list" className="mt-2 divide-y divide-border">
                {PREREQUISITES.map((p, idx) => (
                    <li key={idx}>
                        <button
                            type="button"
                            aria-pressed={checks[idx]}
                            onClick={() => setChecks(prev => prev.map((v, i) => i === idx ? !v : v))}
                            className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left"
                        >
                            <TickBox ticked={checks[idx]} />
                            <span className="min-w-0 flex-1 text-body font-semibold">{p.item}</span>
                            <span className="shrink-0 text-caption text-muted-foreground">{p.category}</span>
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    )
}
