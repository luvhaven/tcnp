// Background Sync Service
// Automatically syncs queued submissions when online

import { createClient } from '@/lib/supabase/client'
import { offlineQueue, type QueuedSubmission } from './offline-queue'
import { stripPapaPrivateFields } from '@/lib/papa-privacy'
import { toast } from 'sonner'
import { replayJourneyReport, replaySitrep, type QueuedJourneyReport, type QueuedSitrep } from '@/lib/journey-report'

class SyncService {
    private isSyncing = false
    private syncListeners: Set<() => void> = new Set()
    // The entry the loop is sending right now, entries it has sent, and entries
    // the officer discarded on this page. Each is checked and set without an
    // await in between, so a discard and a send can never both win for one entry.
    private sendingId: string | null = null
    private sentIds: Set<string> = new Set()
    private discardedIds: Set<string> = new Set()

    // Removes a queued entry unless it has already gone to the server.
    // 'sent' means the background sync delivered it before the discard;
    // 'sending' means it is in flight now.
    async discard(id: string): Promise<'discarded' | 'sent' | 'sending'> {
        if (this.sendingId === id) return 'sending'
        if (this.sentIds.has(id)) return 'sent'
        this.discardedIds.add(id)
        try {
            await offlineQueue.removeFromQueue(id)
            return 'discarded'
        } catch (error) {
            // Nothing was removed, so the entry must stay sendable.
            this.discardedIds.delete(id)
            throw error
        }
    }

    async syncAll(options: { quiet?: boolean } = {}): Promise<void> {
        if (this.isSyncing) return
        if (!navigator.onLine) return

        this.isSyncing = true
        let processed = 0
        let errors = 0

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
            } catch (e) {
                console.warn('Sync skipped - queue not available', e)
                this.isSyncing = false
                return
            }

            console.log(`🔄 Syncing ${pending.length} queued submissions...`)

            const supabase = createClient()
            const { data: { user }, error: authError } = await supabase.auth.getUser()
            if (authError || !user) return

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
                    this.sendingId = submission.id
                    await this.syncSubmission(supabase, submission)
                    this.sentIds.add(submission.id)
                    await offlineQueue.removeFromQueue(submission.id)
                    processed++
                } catch (error) {
                    console.error(`Failed to sync ${submission.type}:`, error)
                    await offlineQueue.incrementRetry(submission.id)
                    errors++

                    // Preserve failed submissions for retry; never discard data.
                } finally {
                    this.sendingId = null
                }
            }

            if (processed > 0) {
                toast.success(`✅ Synced ${processed} submission${processed > 1 ? 's' : ''}`)
            }

            if (errors > 0 && !options.quiet) {
                toast.error(`❌ ${errors} submission${errors > 1 ? 's' : ''} failed to sync`)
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
                await checked(supabase.from('incidents').upsert([submission.data], { onConflict: 'id', ignoreDuplicates: true }))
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
                await replaySitrep(submission.data as QueuedSitrep)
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
        } catch (e) {
            return 0
        }
    }

    async hasPendingEmergency(): Promise<boolean> {
        try {
            const pending = await offlineQueue.getAllPending()
            return pending.some(sub => sub.isEmergency)
        } catch (e) {
            return false
        }
    }
}

export const syncService = new SyncService()

// Auto-sync when coming online
if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
        console.log('📡 Network reconnected, syncing...')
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
