'use client'

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { CheckCircle2, Circle, Car } from 'lucide-react'
import { cn } from '@/lib/utils'

// SOP: Every Cheetah must carry these prerequisites before any operation
const PREREQUISITES = [
    { item: 'Vanity Pack (tissues, wipes, extras)', category: 'Comfort' },
    { item: 'Chilled water bottles (min. 2)', category: 'Comfort' },
    { item: 'Umbrella(s) in boot', category: 'Weather' },
    { item: 'Mints / breath fresheners', category: 'Comfort' },
    { item: 'Music CD / media (Papa\'s preference)', category: 'Comfort' },
    { item: 'Radio / communication device charged', category: 'Comms' },
    { item: 'Torch (for night operations)', category: 'Safety' },
    { item: 'First aid kit is present', category: 'Safety' },
    { item: 'Cheetah interior clean (vacuumed, no odours)', category: 'Cleanliness' },
    { item: 'Air freshener / pleasant scent in cabin', category: 'Cleanliness' },
    { item: 'Temperature pre-set to Papa\'s preference', category: 'Comfort' },
]

/**
 * A reminder list only. There is no table to record it in, so it has no
 * Confirm button and never says "confirmed": the ticks live on this screen
 * until it closes, and the card says so.
 */
export default function CheetahPrerequisites({ cheetahCallSign }: { cheetahId: string; cheetahCallSign: string }) {
    const [checks, setChecks] = useState<boolean[]>(Array(PREREQUISITES.length).fill(false))

    const checkedCount = checks.filter(Boolean).length
    const allChecked = checkedCount === PREREQUISITES.length

    return (
        <Card className="border-border/50 overflow-hidden">
            <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                        <Car className="h-4 w-4 text-info" aria-hidden="true" />
                        Cheetah Prerequisites
                        <Badge variant="secondary" className="text-caption font-mono">Pre-Op</Badge>
                    </CardTitle>
                    <span className="text-caption text-muted-foreground font-mono" aria-live="polite" aria-label={`${checkedCount} of ${PREREQUISITES.length} ticked`}>{checkedCount}/{PREREQUISITES.length}</span>
                </div>
                <p className="mt-1 text-caption text-muted-foreground">
                    A reminder of what {cheetahCallSign} should carry. Your ticks are not saved and nobody else sees them.
                </p>
            </CardHeader>
            <CardContent className="p-4 space-y-2">
                {PREREQUISITES.map((p, idx) => {
                    const checked = checks[idx]
                    return (
                        <button
                            key={idx}
                            type="button"
                            aria-pressed={checked}
                            onClick={() => setChecks(prev => prev.map((v, i) => i === idx ? !v : v))}
                            className={cn('w-full min-h-11 flex items-center gap-2.5 rounded-lg border p-2.5 text-left text-caption transition-all', checked ? 'bg-success/5 border-success/30' : 'bg-muted/20 border-border/30 hover:bg-muted/50')}
                        >
                            {checked ? <CheckCircle2 className="h-4 w-4 text-success flex-shrink-0" aria-hidden="true" /> : <Circle className="h-4 w-4 text-muted-foreground flex-shrink-0" aria-hidden="true" />}
                            <span className="flex-1 flex items-start justify-between gap-2">
                                <span className={cn('leading-snug', checked ? 'text-muted-foreground line-through' : 'text-foreground')}>{p.item}</span>
                                <span className="text-caption font-mono flex-shrink-0 text-muted-foreground">{p.category}</span>
                            </span>
                        </button>
                    )
                })}

                {/* Progress */}
                <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden mt-1" aria-hidden="true">
                    <div className={cn('h-full rounded-full transition-all', allChecked ? 'bg-success' : 'bg-info')} style={{ width: `${(checkedCount / PREREQUISITES.length) * 100}%` }} />
                </div>
            </CardContent>
        </Card>
    )
}
