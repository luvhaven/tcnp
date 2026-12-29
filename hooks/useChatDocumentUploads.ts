'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { deleteDocument, uploadDocument, type UploadRoom } from '@/lib/documents/client'
import type { ChatDocument } from '@/lib/chat-documents'
import { checkDocumentRequest, DOCUMENT_LIMITS, DOCUMENT_MESSAGES } from '@/lib/documents/rules'

export type UploadItem = {
  key: number
  name: string
  size: number
  state: 'waiting' | 'uploading' | 'checking' | 'done' | 'error'
  percent: number
  /** Known once the upload has run for a moment. */
  secondsLeft?: number
  error?: string
  /** False when sending the same file again could not help. */
  canRetry?: boolean
  /** Set once it is checked and ready to send. */
  document?: ChatDocument
}

type Job = { key: number; file: File; controller: AbortController }

/**
 * Documents chosen for a chat message: uploaded and checked as soon as they are
 * picked, then sent with the message. Files go one after another. One at a time, because each upload
 * has a five-minute window that starts when it is reserved: sending five at
 * once on a weak connection could run them all out of time.
 */
export function useChatDocumentUploads({ programId, papaId, team }: UploadRoom) {
  const [items, setItems] = useState<UploadItem[]>([])
  const [message, setMessage] = useState('')
  const jobs = useRef<Job[]>([])
  const files = useRef(new Map<number, File>())
  const running = useRef(false)
  const nextKey = useRef(1)
  /** Checked but not sent: withdrawn if the officer leaves the chat. */
  const unsent = useRef(new Map<number, string>())
  const count = useRef(0)
  useEffect(() => { count.current = items.filter(item => item.state !== 'error').length }, [items])

  const change = useCallback((key: number, patch: Partial<UploadItem>) => {
    setItems(current => current.map(item => (item.key === key ? { ...item, ...patch } : item)))
  }, [])

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    while (jobs.current.length > 0) {
      const { key, file, controller } = jobs.current[0]
      if (!controller.signal.aborted) {
        change(key, { state: 'uploading', percent: 0, secondsLeft: undefined })
        const startedAt = Date.now()
        try {
          const document = await uploadDocument(file, { programId, papaId, team }, {
            signal: controller.signal,
            onProgress: percent => {
              const elapsed = Date.now() - startedAt
              const secondsLeft = elapsed < 800 || percent === 0 ? undefined : Math.max(1, Math.round((elapsed * (100 - percent)) / percent / 1000))
              change(key, { percent, secondsLeft })
            },
            onChecking: () => change(key, { state: 'checking', percent: 100 }),
          })
          files.current.delete(key)
          unsent.current.set(key, document.id)
          change(key, { state: 'done', document })
          setMessage(`${file.name} is ready to send`)
        } catch (error) {
          if (!controller.signal.aborted) {
            const text = (error as { userFacing?: boolean }).userFacing ? (error as Error).message : DOCUMENT_MESSAGES.failed
            change(key, { state: 'error', error: text, canRetry: text === DOCUMENT_MESSAGES.failed || text === DOCUMENT_MESSAGES.scan })
          }
        }
      }
      jobs.current = jobs.current.filter(job => job.key !== key)
    }
    running.current = false
  }, [change, programId, papaId, team])

  const enqueue = useCallback((key: number, file: File) => {
    jobs.current.push({ key, file, controller: new AbortController() })
  }, [])

  const add = useCallback((chosen: File[]) => {
    if (chosen.length === 0) return null
    if (count.current + chosen.length > DOCUMENT_LIMITS.maxFilesPerUpload) return DOCUMENT_MESSAGES.tooMany
    const added = chosen.map((file): UploadItem => {
      const key = nextKey.current++
      // Quick feedback only. The server checks everything again.
      const check = checkDocumentRequest(file)
      if (!check.ok) {
        return { key, name: file.name, size: file.size, state: 'error', percent: 0, error: DOCUMENT_MESSAGES[check.reason] }
      }
      files.current.set(key, file)
      enqueue(key, file)
      return { key, name: file.name, size: file.size, state: 'waiting', percent: 0 }
    })
    setItems(current => [...current, ...added])
    void run()
    return null
  }, [enqueue, run])

  const retry = useCallback((key: number) => {
    const file = files.current.get(key)
    if (!file) return
    enqueue(key, file)
    change(key, { state: 'waiting', percent: 0, error: undefined })
    void run()
  }, [change, enqueue, run])

  /** Cancels an upload, withdraws a document that is ready, or clears a failed one. */
  const dismiss = useCallback((key: number) => {
    const job = jobs.current.find(entry => entry.key === key)
    if (job) {
      job.controller.abort()
      setMessage(`${job.file.name} cancelled`)
    }
    const ready = unsent.current.get(key)
    if (ready) void deleteDocument(ready).catch(() => undefined)
    unsent.current.delete(key)
    files.current.delete(key)
    setItems(current => current.filter(item => item.key !== key))
  }, [])

  /** The message has taken them: clear the list without withdrawing anything. */
  const sent = useCallback(() => {
    unsent.current.clear()
    files.current.clear()
    setItems([])
    setMessage('')
  }, [])

  // Leaving the chat cancels what is uploading and withdraws what was not sent.
  useEffect(() => {
    const waiting = unsent.current
    return () => {
      for (const job of jobs.current) job.controller.abort()
      for (const id of waiting.values()) void deleteDocument(id).catch(() => undefined)
      waiting.clear()
    }
  }, [])

  return {
    items, message, add, retry, dismiss, sent,
    ready: items.flatMap(item => (item.document ? [item.document] : [])),
    busy: items.some(item => item.state === 'waiting' || item.state === 'uploading' || item.state === 'checking'),
  }
}
