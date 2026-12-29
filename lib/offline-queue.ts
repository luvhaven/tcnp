// Offline Queue Manager using IndexedDB
// Stores form submissions when offline and syncs when online

import { createClient } from '@/lib/supabase/client'
import { sessionCookieUserId } from '@/lib/remembered-user'

const DB_NAME = 'tcnp_offline_queue'
const DB_VERSION = 1
const STORE_NAME = 'pending_submissions'

export interface QueuedSubmission {
    id: string
    type: 'journey' | 'incident' | 'papa' | 'program' | 'chat_message' | 'journey_update' | 'journey_event' | 'journey_report' | 'journey_sitrep'
    data: any
    isEmergency?: boolean
    timestamp: number
    retries: number
    ownerId?: string
    /** Who and where it is about ("Pastor Ade: Nest → Theatre"), so the Outbox can say so without a connection. */
    about?: string
    /** Set when the server answered and said no: it is kept, but sent again only when the officer asks. */
    refused?: { reason: string; at: number }
}

/** The phone could not tell whose saved reports to show. They are still there. */
export class OutboxOwnerUnknownError extends Error {
    constructor() {
        super('TCNP could not check who is signed in on this phone.')
        this.name = 'OutboxOwnerUnknownError'
    }
}

class OfflineQueueManager {
    private db: IDBDatabase | null = null
    private isSupported: boolean = false
    // Lets UI (e.g. the My Operations "N queued" pill) refresh the moment an
    // entry is saved or replayed instead of waiting for its next poll.
    private changeListeners: Set<() => void> = new Set()

    onChange(callback: () => void): () => void {
        this.changeListeners.add(callback)
        return () => { this.changeListeners.delete(callback) }
    }

    private notifyChange(): void {
        this.changeListeners.forEach(callback => {
            try { callback() } catch (error) { console.warn('Offline queue listener failed:', error) }
        })
    }

    constructor() {
        // Check if IndexedDB is supported and accessible (iOS Safari private mode blocks it)
        if (typeof window !== 'undefined') {
            this.isSupported = this.checkIndexedDBSupport()
        }
    }

    private checkIndexedDBSupport(): boolean {
        try {
            return 'indexedDB' in window && indexedDB !== null
        } catch {
            return false
        }
    }

    async init(): Promise<void> {
        if (!this.isSupported) {
            console.warn('IndexedDB not supported on this device or in current browsing mode.')
            return
        }

        return new Promise((resolve, reject) => {
            try {
                const request = indexedDB.open(DB_NAME, DB_VERSION)

                request.onerror = () => {
                    console.warn('IndexedDB failed to open:', request.error)
                    this.isSupported = false // Disable further IndexedDB operations
                    resolve() // Don't reject, just disable and resolve
                }
                request.onsuccess = () => {
                    this.db = request.result
                    resolve()
                }

                request.onupgradeneeded = (event) => {
                    const db = (event.target as IDBOpenDBRequest).result

                    if (!db.objectStoreNames.contains(STORE_NAME)) {
                        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
                        store.createIndex('type', 'type', { unique: false })
                        store.createIndex('timestamp', 'timestamp', { unique: false })
                    }
                }
            } catch (error) {
                console.warn('IndexedDB initialization error:', error)
                this.isSupported = false // Disable further IndexedDB operations
                resolve() // Don't crash the app, just disable and resolve
            }
        })
    }

    /**
     * The officer signed in on this phone, or null. Read from the session kept
     * on the phone, without renewing it: a renewal needs the connection, and
     * asking for one is what made a Broken Arrow saved in a dead zone fail with
     * "Sign in before saving" once the hourly session had run out.
     */
    private async currentOwner(): Promise<string | null> {
        const stored = typeof document === 'undefined' ? null : sessionCookieUserId(document.cookie)
        if (stored) return stored
        const { data: { session } } = await createClient().auth.getSession()
        return session?.user.id ?? null
    }

    async addToQueue(type: QueuedSubmission['type'], data: any, about?: string): Promise<string> {
        if (!this.db) await this.init()
        if (!this.db) throw new Error('Offline storage is unavailable. Keep this form open and retry when connected.')
        const ownerId = await this.currentOwner()
        if (!ownerId) throw new Error('Sign in before saving an offline submission.')

        const isEmergency = data?.isEmergency || data?.status === 'broken_arrow' || data?.type === 'BROKEN ARROW' || data?.updates?.status === 'broken_arrow';
        const { isEmergency: _queueOnlyFlag, ...record } = data

        const submission: QueuedSubmission = {
            id: `${type}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            type,
            data: type === 'journey_update' ? record : { ...record, id: record.id || crypto.randomUUID() },
            ownerId,
            ...(about ? { about } : {}),
            isEmergency,
            timestamp: Date.now(),
            retries: 0
        }

        return new Promise((resolve, reject) => {
            try {
                const transaction = this.db!.transaction([STORE_NAME], 'readwrite')
                const store = transaction.objectStore(STORE_NAME)
                const request = store.add(submission)

                transaction.oncomplete = () => {
                    resolve(submission.id)
                    this.notifyChange()
                }
                transaction.onabort = () => reject(new Error('Offline save was not committed.'))
                request.onerror = () => {
                    console.warn('Failed to add to queue:', request.error)
                    reject(request.error || new Error('Offline save failed.'))
                }
            } catch (error) {
                console.warn('Queue add error:', error)
                reject(error)
            }
        })
    }

    async getAllPending(): Promise<QueuedSubmission[]> {
        if (!this.db) await this.init()
        if (!this.db) return []
        // Never answer "nothing waiting" when the phone cannot tell: a saved
        // emergency would look as if it had been sent.
        const ownerId = await this.currentOwner()
        if (!ownerId) throw new OutboxOwnerUnknownError()

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readonly')
            const store = transaction.objectStore(STORE_NAME)
            const request = store.getAll()

            request.onsuccess = () => resolve(request.result.filter((entry: QueuedSubmission) => entry.ownerId === ownerId))
            request.onerror = () => reject(request.error)
        })
    }

    async removeFromQueue(id: string): Promise<void> {
        if (!this.db) await this.init()

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readwrite')
            const store = transaction.objectStore(STORE_NAME)
            const request = store.delete(id)

            request.onsuccess = () => {
                resolve()
                this.notifyChange()
            }
            request.onerror = () => reject(request.error)
        })
    }

    /**
     * Another failed attempt that is worth repeating. An entry refused before,
     * which the officer has asked to send again, goes back to waiting: he tapped
     * Send, and it was the connection that failed this time, not the server's answer.
     */
    async incrementRetry(id: string): Promise<void> {
        let wasRefused = false
        await this.changeEntry(id, submission => {
            submission.retries += 1
            wasRefused = Boolean(submission.refused)
            delete submission.refused
        })
        if (wasRefused) this.notifyChange()
    }

    /** The server said no. Kept with the reason; see QueuedSubmission.refused. */
    async markRefused(id: string, reason: string): Promise<void> {
        await this.changeEntry(id, submission => {
            submission.retries += 1
            submission.refused = { reason, at: Date.now() }
        })
        this.notifyChange()
    }

    private async changeEntry(id: string, change: (submission: QueuedSubmission) => void): Promise<void> {
        if (!this.db) await this.init()

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readwrite')
            const store = transaction.objectStore(STORE_NAME)
            const getRequest = store.get(id)

            getRequest.onsuccess = () => {
                const submission = getRequest.result
                if (submission) {
                    change(submission)
                    const putRequest = store.put(submission)
                    putRequest.onsuccess = () => resolve()
                    putRequest.onerror = () => reject(putRequest.error)
                } else {
                    resolve()
                }
            }
            getRequest.onerror = () => reject(getRequest.error)
        })
    }

    async getQueueCount(): Promise<number> {
        return (await this.getAllPending()).length
    }

    async clearQueue(): Promise<void> {
        if (!this.db) await this.init()

        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction([STORE_NAME], 'readwrite')
            const store = transaction.objectStore(STORE_NAME)
            const request = store.clear()

            request.onsuccess = () => {
                resolve()
                this.notifyChange()
            }
            request.onerror = () => reject(request.error)
        })
    }
}

export const offlineQueue = new OfflineQueueManager()
