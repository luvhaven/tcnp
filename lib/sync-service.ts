// Background Sync Service
// Automatically syncs queued submissions when online

import { createClient } from '@/lib/supabase/client'
import { offlineQueue, type QueuedSubmission } from './offline-queue'
import { stripPapaPrivateFields } from '@/lib/papa-privacy'
import { databaseRefusal } from '@/lib/notify'
import { toast } from 'sonner'
import { replayJourneyReport, replaySitrep, type QueuedJourneyReport, type QueuedSitrep } from '@/lib/journey-report'

/**
 * The database answered and will give the same answer next time: a rule, a
 * permission or a constraint said no. Anything else (no answer, a busy server,
 * an unknown failure) is worth trying again.
 */
const REFUSED = /^(P0001|P0002|22...|23...|42501)$/
function refusalReason(error: unknown): string | null {
    const code = String((error as { code?: unknown } | null)?.code ?? '')
    if (!REFUSED.test(code)) return null
    return databaseRefusal(error)?.message
        ?? (code === '42501' ? 'Your account is not allowed to send this any more.' : 'The server did not accept it.')
}

class SyncService {
    private isSyncing = false
    private syncListeners: Set<() => void> = new Set()
    // The entry the loop is sending right now, entries it has sent, and entries
    // the officer discarded on this page. Each is checked and set without an
    // await in between, so a discard and a send can never both win for one entry.
    private sendingId: string | null = null
    private sentIds: Set<string> = new Set()
    private discardedIds: Set<string> = new Set()
    /** Refused, and why, on a phone that could not write that down (it may be full). */
    private unmarked: Map<string, string> = new Map()

    // Removes a queued entry unless it has already gone to the server.
    // 'sent' means the background sync delivered it before the discard;
    // 'sending' means it is in flight now.
    async discard(id: string): Promise<'discarded' | 'sent' | 'sending'> {
        if (this.sendingId === id) return 'sending'
        if (this.sentIds.has(id)) return 'sent'
        this.discardedIds.add(id)
        try {
            await offlineQueue.removeFromQueue(id)
            this.unmarked.delete(id)
            return 'discarded'
        } catch (error) {
            // Nothing was removed, so the entry must stay sendable.
            this.discardedIds.delete(id)
            throw error
        }
    }

    /** `refused`: also send again what the server has already refused (the officer asked). */
    async syncAll(options: { quiet?: boolean; refused?: boolean } = {}): Promise<void> {
        if (this.isSyncing) return
        // Not held back by what the phone says about its connection: with nothing
        // saved this costs no request, and a try that gets through is the proof.

        this.isSyncing = true
        let processed = 0
        let errors = 0
        const refusals: string[] = []

        try {
            // Check queue availability first (safeguard for iOS private mode)
            let pending: QueuedSubmission[] = []
            try {
                const count = await offlineQueue.getQueueCount()
                if (count === 0) {
                    this.isSyncing = false
                    return
                }
                pending = await offlineQueue.getAllPending()
                // A refused entry waits for the officer: sent every 30 seconds
                // for ever, it was a request and a failure each time.
                if (!options.refused) {
                    pending = pending.filter(entry => !entry.refused && !this.unmarked.has(entry.id))
                    // Written down as soon as the phone can, or the Outbox would
                    // go on saying that it is waiting to be sent.
                    for (const [id, reason] of [...this.unmarked]) {
                        try { await offlineQueue.markRefused(id, reason); this.unmarked.delete(id) } catch { /* Next time. */ }
                    }
                }
                if (pending.length === 0) return
            } catch (e) {
                console.warn('Sync skipped - queue not available', e)
                this.isSyncing = false
                return
            }

            console.log(`Sending ${pending.length} saved submissions...`)

            const supabase = createClient()
            const { data: { user }, error: authError } = await supabase.auth.getUser()
            if (authError || !user) {
                // The officer tapped "Send now": silence would look like nothing happened.
                if (options.refused) toast.error('Not sent yet', { description: 'TCNP could not be reached just now. Your reports are still saved on this phone.' })
                return
            }

            // Replay distress first (a queued Broken Arrow must reach Ops before a
            // routine Cocktail queued earlier), then everything else in the order
            // the officer sent it so the final status matches their last tap.
            const ordered = [...pending].sort((a, b) =>
                Number(!!b.isEmergency) - Number(!!a.isEmergency) || (a.timestamp ?? 0) - (b.timestamp ?? 0))

            for (const submission of ordered) {
                // Legacy entries without ownership remain recoverable but must
                // never be replayed under an unrelated account.
                if (submission.ownerId !== user.id) continue
                try {
                    const { data: { user: currentUser }, error: currentAuthError } = await supabase.auth.getUser()
                    if (currentAuthError || currentUser?.id !== submission.ownerId) break
                    // The snapshot may be stale: skip anything discarded since it was taken.
                    if (this.discardedIds.has(submission.id)) continue
                    // Received earlier, but the phone could not take it off the
                    // list then: it only has to be removed, never sent again.
                    if (!this.sentIds.has(submission.id)) {
                        this.sendingId = submission.id
                        await this.syncSubmission(supabase, submission)
                        this.sentIds.add(submission.id)
                        this.unmarked.delete(submission.id)
                    }
                    await offlineQueue.removeFromQueue(submission.id)
                    processed++
                } catch (error) {
                    console.error(`Failed to sync ${submission.type}:`, error)
                    // Preserve failed submissions; never discard data.
                    const reason = refusalReason(error)
                    // A phone that cannot write this down must not hold up the
                    // reports behind it, which may still go out.
                    if (reason) {
                        await offlineQueue.markRefused(submission.id, reason).catch(() => { this.unmarked.set(submission.id, reason) })
                        refusals.push(reason)
                    } else {
                        this.unmarked.delete(submission.id)
                        await offlineQueue.incrementRetry(submission.id).catch(() => undefined)
                        errors++
                    }
                } finally {
                    this.sendingId = null
                }
            }

            if (processed > 0) {
                toast.success(processed > 1 ? `${processed} saved reports sent` : 'Saved report sent')
            }

            if (errors > 0 && !options.quiet) {
                toast.error(errors > 1 ? `${errors} saved reports are still waiting to be sent` : 'A saved report is still waiting to be sent')
            }

            // Said even in the background: it will not be tried again by itself.
            if (refusals.length > 0) {
                toast.error(refusals.length > 1 ? `${refusals.length} saved reports were not accepted` : 'A saved report was not accepted', {
                    description: `${refusals[0]} It is kept in your Outbox.`,
                    duration: 15000,
                })
            }

            this.notifyListeners()
        } catch (error) {
            console.error('Sync error:', error)
        } finally {
            this.isSyncing = false
        }
    }

    private async syncSubmission(supabase: any, submission: QueuedSubmission): Promise<void> {
        const checked = async (operation: any) => {
            const { error } = await operation
            if (error) throw error
        }
        switch (submission.type) {
            case 'journey':
                await checked(supabase.from('journeys').upsert([submission.data], { onConflict: 'id', ignoreDuplicates: true }))
                break

            case 'incident':
                // An older version of the app saved some reports without their author.
                await checked(supabase.from('incidents').upsert([submission.data.reported_by || submission.data.created_by ? submission.data : { ...submission.data, reported_by: submission.ownerId }], { onConflict: 'id', ignoreDuplicates: true }))
                break

            case 'papa':
                // Passports live in papa_private_details (restricted); an
                // offline Papa payload never writes them into papas.
                await checked(supabase.from('papas').upsert([stripPapaPrivateFields(submission.data)], { onConflict: 'id', ignoreDuplicates: true }))
                break

            case 'program':
                await checked(supabase.from('programs').upsert([submission.data], { onConflict: 'id', ignoreDuplicates: true }))
                break

            case 'chat_message':
                await checked(supabase.from('chat_messages').upsert([submission.data], { onConflict: 'id', ignoreDuplicates: true }))
                break

            case 'journey_update': {
                // A status update queued offline must not clobber a newer one
                // another officer (or this one, from another device) sent while
                // this device was disconnected. Dropping it is correct: the
                // journey_event queued alongside still records what was reported.
                const queuedAt = submission.data.updates?.status_updated_at
                if (queuedAt) {
                    const current = await supabase.from('journeys').select('status_updated_at').eq('id', submission.data.id).maybeSingle()
                    if (current.error) throw current.error
                    const serverAt = current.data?.status_updated_at
                    if (serverAt && new Date(serverAt).getTime() > new Date(queuedAt).getTime()) {
                        console.info(`Skipping stale queued status for journey ${submission.data.id}`)
                        break
                    }
                }
                const result = await supabase.from('journeys').update(submission.data.updates).eq('id', submission.data.id).select('id').single()
                if (result.error || !result.data) throw result.error || new Error('Journey update was not applied.')
                break
            }

            case 'journey_report':
                // One transaction on the server, keyed by the report id the phone
                // chose: a replay can never record the same call sign twice, and
                // Command is alerted as soon as it lands.
                await replayJourneyReport(submission.data as QueuedJourneyReport)
                break

            case 'journey_sitrep':
                // An "All normal" check-in, recorded once under its own id.
                // An old check-in is no use to anyone later, so a refused one
                // is dropped, but the officer is told it did not count.
                if (!await replaySitrep(submission.data as QueuedSitrep)) {
                    toast.error('An “All normal” check-in was not accepted', {
                        description: 'You may no longer be on that journey, or it is closed. Check with Command.',
                    })
                }
                break

            case 'journey_event':
                await checked(supabase.from('journey_events').upsert([submission.data], { onConflict: 'id', ignoreDuplicates: true }))
                break

            default:
                throw new Error(`Unknown submission type: ${submission.type}`)
        }
    }

    onSync(callback: () => void): () => void {
        this.syncListeners.add(callback)
        return () => this.syncListeners.delete(callback)
    }

    private notifyListeners(): void {
        this.syncListeners.forEach(callback => callback())
    }

    async getPendingCount(): Promise<number> {
        try {
            return await offlineQueue.getQueueCount()
        } catch {
            // "Could not read" is not "nothing waiting": 0 took the "not sent"
            // notice away, and let an officer log out without a warning.
            return (await offlineQueue.lastKnown().catch(() => null))?.count ?? 0
        }
    }

    async hasPendingEmergency(): Promise<boolean> {
        try {
            const pending = await offlineQueue.getAllPending()
            return pending.some(sub => sub.isEmergency)
        } catch {
            return (await offlineQueue.lastKnown().catch(() => null))?.emergency ?? false
        }
    }
}

export const syncService = new SyncService()

// Auto-sync when coming online
if (typeof window !== 'undefined') {
    // Heard for every return, also one the phone never announced (lib/connection).
    window.addEventListener('online', () => {
        setTimeout(() => syncService.syncAll(), 1000)
    })

    // A weak signal never fires 'offline'/'online', so queued updates would sit
    // until a reload. Retry in the background, on app start, and whenever the
    // officer returns to the app. syncAll is a no-op when the queue is empty.
    const retry = () => { void syncService.syncAll({ quiet: true }).catch(() => undefined) }
    setTimeout(retry, 5000)
    setInterval(retry, 30000)
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') retry()
    })
}
