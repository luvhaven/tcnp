'use client'

/**
 * useNestETAReminder
 *
 * SOP: The November Oscar must be notified at least 30 minutes before
 * each Papa's confirmed ETA so the Nest/room is ready upon arrival.
 *
 * This hook polls active journeys to the hotels the current user is posted to
 * and fires a browser notification + toast when ETA is 30 minutes away. It runs
 * only while the Nests page is open, and the page says so. `failed` is true
 * while the last check could not be made.
 */

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { notificationService } from '@/lib/services/notificationService'
import { toast } from 'sonner'

const WARN_BEFORE_MS = 30 * 60 * 1000   // 30 minutes
const POLL_INTERVAL_MS = 2 * 60 * 1000  // check every 2 minutes
const REMINDED_KEY = 'nest-eta-reminded'

type ComingJourney = { id: string; eta: string; destination: string | null; assigned_nest_id: string | null; papa_id: string | null; papas: { full_name: string; title: string | null } | null }

/**
 * Journeys on their way to one of these hotels. A journey rarely names its
 * hotel, so one bound for a Nest also counts when its Papa is booked there.
 */
export function journeysToHotels<T extends Pick<ComingJourney, 'destination' | 'assigned_nest_id' | 'papa_id'>>(journeys: T[], hotels: readonly string[], bookedPapas: readonly string[]): T[] {
    return journeys.filter(journey => journey.assigned_nest_id
        ? hotels.includes(journey.assigned_nest_id)
        : /nest|hotel/i.test(journey.destination ?? '') && Boolean(journey.papa_id) && bookedPapas.includes(journey.papa_id as string))
}

/** Journeys already announced since the app was opened, so leaving the page and coming back does not repeat them. */
function alreadyReminded(): Set<string> {
    try {
        const saved = JSON.parse(window.sessionStorage.getItem(REMINDED_KEY) || '[]')
        return new Set(Array.isArray(saved) ? saved : [])
    } catch {
        return new Set()
    }
}

export function useNestETAReminder(nestIds: readonly string[]): { failed: boolean } {
    const [failed, setFailed] = useState(false)
    const supabase = createClient()
    // A stable text, so a new array with the same hotels does not restart the timer.
    const watched = Array.from(new Set(nestIds)).sort().join(',')

    useEffect(() => {
        if (!watched) return
        const fired = alreadyReminded()
        let stopped = false

        const check = async () => {
            try {
                // Only journeys due within the half hour, so the read stays small.
                const { data, error } = await (supabase as any)
                    .from('journeys')
                    .select('id, eta, destination, assigned_nest_id, papa_id, papas:papas!papa_id(full_name, title)')
                    .not('status', 'in', '(completed,cancelled)')
                    .gt('eta', new Date().toISOString())
                    .lte('eta', new Date(Date.now() + WARN_BEFORE_MS).toISOString())
                if (stopped) return
                if (error) throw error
                const coming = (data ?? []) as ComingJourney[]
                const hotels = watched.split(',')
                const unnamed = coming.filter(journey => !journey.assigned_nest_id && journey.papa_id).map(journey => journey.papa_id as string)
                let booked: string[] = []
                if (unnamed.length) {
                    const { data: stays, error: staysError } = await (supabase as any)
                        .from('papa_accommodations').select('papa_id').in('papa_id', unnamed).in('nest_id', hotels)
                    if (stopped) return
                    if (staysError) throw staysError
                    booked = (stays ?? []).map((stay: { papa_id: string }) => stay.papa_id)
                }
                setFailed(false)

                const now = Date.now()
                for (const journey of journeysToHotels(coming, hotels, booked)) {
                    const eta = new Date(journey.eta).getTime()
                    const diff = eta - now
                    const key = `eta-30-${journey.id}`

                    // Fire if within 30 min and hasn't been fired yet
                    if (diff > 0 && diff <= WARN_BEFORE_MS && !fired.has(key)) {
                        fired.add(key)
                        try {
                            window.sessionStorage.setItem(REMINDED_KEY, JSON.stringify([...fired]))
                        } catch {
                            // Storage is full or blocked: the reminder still shows, and may repeat on the next visit.
                        }
                        const papa = journey.papas
                            ? `${journey.papas.title || ''} ${journey.papas.full_name}`.trim()
                            : 'A Papa'
                        const minsLeft = Math.ceil(diff / 60000)

                        toast.warning(`${papa} arrives in about ${minsLeft} min`, {
                            description: 'Make sure the Nest is ready and the comfort checklist is done.',
                            duration: 30000,
                        })

                        void notificationService.showNotification({
                            title: `${papa} arrives in about ${minsLeft} min`,
                            body: 'The Nest should be ready now. Complete the comfort checklist if it is not done.',
                            tag: key,
                            requireInteraction: true,
                        })
                    }
                }
            } catch {
                // The page says the check failed; the next one is two minutes away.
                if (!stopped) setFailed(true)
            }
        }

        void check()
        const interval = setInterval(check, POLL_INTERVAL_MS)
        return () => { stopped = true; clearInterval(interval) }
    }, [watched, supabase])

    return { failed }
}
