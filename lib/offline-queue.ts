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

const STORAGE_UNAVAILABLE = 'Offline storage is unavailable. Keep this form open and retry when connected.'

/** A phone can leave the request to open its storage unanswered. Nobody waits on it for longer than this. */
const OPEN_LIMIT_MS = 5000
/** The same for reading. Saving has no limit: a late success must not be called a failure. */
const READ_LIMIT_MS = 8000

/**
 * The phone dropped the connection to its storage, which iPhones do after time
 * in the background ("Connection to Indexed Database server lost"). Nothing is
 * wrong with what is saved: a new connection reads and writes it again.
 */
function connectionLost(error: unknown): boolean {
    const { name, message } = (error ?? {}) as { name?: unknown; message?: unknown }
    return name === 'InvalidStateError' || name === 'UnknownError' || name === 'AbortError'
        || /server lost|connection (?:is|was) (?:closed|closing|lost)/i.test(String(message ?? ''))
}

class OfflineQueueManager {
    private db: IDBDatabase | null = null
    /** The open that is under way, shared by everyone who needs the storage meanwhile. */
    private opening: Promise<void> | null = null
    /** What was waiting when the phone could last be read, and whose it was. */
    private lastRead: { ownerId: string; count: number; emergency: boolean } | null = null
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
        if (this.db) return
        this.opening ??= this.open().finally(() => { this.opening = null })
        return this.opening
    }

    /** Always settles. When it fails, `db` stays empty and the next caller tries again. */
    private open(): Promise<void> {
        return new Promise(resolve => {
            const limit = setTimeout(() => {
                console.warn('IndexedDB did not answer.')
                resolve()
            }, OPEN_LIMIT_MS)
            const finish = () => { clearTimeout(limit); resolve() }
            try {
                const request = indexedDB.open(DB_NAME, DB_VERSION)

                request.onerror = () => {
                    console.warn('IndexedDB failed to open:', request.error)
                    finish()
                }
                request.onsuccess = () => {
                    const db = request.result
                    // Answered after the limit, when a later try already has one.
                    if (this.db) { db.close(); finish(); return }
                    // Closed by the phone, or needed by a newer version of the
                    // app. Only this connection is let go: the news can arrive
                    // after a fresh one has taken its place.
                    db.onclose = () => { if (this.db === db) this.db = null }
                    db.onversionchange = () => { this.release(db) }
                    this.db = db
                    finish()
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
                finish()
            }
        })
    }

    private release(db: IDBDatabase): void {
        if (this.db === db) this.db = null
        try { db.close() } catch { /* It is gone already. */ }
    }

    private async connection(): Promise<IDBDatabase> {
        if (!this.db) await this.init()
        if (!this.db) throw new Error(STORAGE_UNAVAILABLE)
        return this.db
    }

    /**
     * Runs `work` on the saved reports and answers once the phone has it for
     * good. If the connection turns out to be lost it is opened again and the
     * work is done once more, so every `work` must be safe to do twice: the
     * first may have gone through without the phone being able to say so.
     */
    private async inStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (result: T) => void) => void): Promise<T> {
        const attempt = (db: IDBDatabase) => new Promise<T>((resolve, reject) => {
            let result: T
            const transaction = db.transaction([STORE_NAME], mode)
            // Unanswered, it held up every report after it until TCNP was reopened.
            const limit = mode === 'readonly' ? setTimeout(() => reject(Object.assign(new Error('The phone did not answer.'), { name: 'AbortError' })), READ_LIMIT_MS) : undefined
            const fail = (error: unknown) => { clearTimeout(limit); reject(error) }
            transaction.oncomplete = () => { clearTimeout(limit); resolve(result) }
            transaction.onerror = event => fail((event.target as IDBRequest | null)?.error ?? new Error('The phone could not read or save your reports.'))
            transaction.onabort = () => fail(transaction.error ?? Object.assign(new Error('Offline save was not committed.'), { name: 'AbortError' }))
            work(transaction.objectStore(STORE_NAME), value => { result = value })
        })
        const db = await this.connection()
        try {
            return await attempt(db)
        } catch (error) {
            if (this.db === db && !connectionLost(error)) throw error
            console.warn('IndexedDB connection lost, opening it again:', error)
            this.release(db)
            return attempt(await this.connection())
        }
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
        // The storage may already be opening for someone else, with little of that
        // wait left. A report gets a full one of its own.
        await this.connection().catch(() => this.connection())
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

        // put, not add, under the id chosen above: should the first try have been
        // saved after all, the second writes the same report over itself. With
        // add it failed, and the officer was told a saved report was not saved.
        try {
            await this.inStore<void>('readwrite', store => { store.put(submission) })
        } catch (error) {
            console.warn('Failed to add to queue:', error)
            throw error
        }
        const before = this.lastRead?.ownerId === ownerId ? this.lastRead : null
        this.lastRead = { ownerId, count: (before?.count ?? 0) + 1, emergency: Boolean(before?.emergency || isEmergency) }
        this.notifyChange()
        return submission.id
    }

    async getAllPending(): Promise<QueuedSubmission[]> {
        // No storage at all (an old private window): nothing was ever saved here.
        if (!this.isSupported) return []
        await this.connection()
        // Never answer "nothing waiting" when the phone cannot tell: a saved
        // emergency would look as if it had been sent.
        const ownerId = await this.currentOwner()
        if (!ownerId) throw new OutboxOwnerUnknownError()

        const entries = await this.inStore<QueuedSubmission[]>('readonly', (store, done) => {
            const request = store.getAll()
            request.onsuccess = () => done(request.result)
        })
        const own = entries.filter(entry => entry.ownerId === ownerId)
        this.lastRead = { ownerId, count: own.length, emergency: own.some(entry => entry.isEmergency) }
        return own
    }

    /**
     * For when the phone cannot be read just now: what was waiting the last
     * time it could. Only ever the signed-in officer's own; on a shared phone
     * the next officer is never shown someone else's.
     */
    async lastKnown(): Promise<{ count: number; emergency: boolean }> {
        const ownerId = await this.currentOwner()
        if (!ownerId || this.lastRead?.ownerId !== ownerId) {
            this.lastRead = null
            return { count: 0, emergency: false }
        }
        return { count: this.lastRead.count, emergency: this.lastRead.emergency }
    }

    async removeFromQueue(id: string): Promise<void> {
        await this.inStore<void>('readwrite', store => { store.delete(id) })
        this.notifyChange()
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
        // Done twice after a lost connection, it may count one attempt as two: harmless.
        await this.inStore<void>('readwrite', store => {
            const request = store.get(id)
            request.onsuccess = () => {
                const submission = request.result
                if (!submission) return
                change(submission)
                store.put(submission)
            }
        })
    }

    async getQueueCount(): Promise<number> {
        return (await this.getAllPending()).length
    }

    async clearQueue(): Promise<void> {
        await this.inStore<void>('readwrite', store => { store.clear() })
        this.notifyChange()
    }
}

export const offlineQueue = new OfflineQueueManager()
