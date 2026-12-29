import { NextResponse } from 'next/server'
import { z } from 'zod'
import { callerHeadsProgramme } from '@/lib/programme-head'
import { checkUserRateLimit } from '@/lib/security/rate-limit'
import { reportServerError } from '@/lib/monitoring/report-server-error'
import { checkDocumentRequest, DOCUMENT_LIMITS, DOCUMENT_MESSAGES } from '@/lib/documents/rules'
import {
  cleanUpDocumentsLater, documentError, getDocumentCaller, isSameOrigin, logDocumentEvent, PRIVATE_HEADERS,
} from '@/lib/documents/store'

export const runtime = 'nodejs'

const HOUR_MS = 60 * 60 * 1000

const roomId = z.string().uuid().nullish().transform(value => value ?? null)
const reserveSchema = z.object({
  room: z.object({ programId: roomId, papaId: roomId, team: z.string().min(1).max(100).nullish().transform(value => value ?? null) }),
  files: z.array(z.object({ name: z.string().min(1).max(1000), size: z.number() })).min(1).max(DOCUMENT_LIMITS.maxFilesPerUpload),
})

/**
 * Step 1 of sending a document in a chat: checks that the officer may send
 * documents (admins, HOPs and executives) and can open the chat, checks each
 * file's name and size and reserves a random storage key for it. Nothing can be
 * uploaded or attached to a message without that reservation, so this is where
 * the rule on who may send is enforced. The browser then sends the file straight to the private
 * bucket, because Vercel refuses request bodies over 4.5 MB, and calls
 * /api/documents/<id>/verify. The message that carries it is sent last.
 */
export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) return documentError('Open TCNP to send documents', 403)
    const caller = await getDocumentCaller()
    if ('error' in caller) return caller.error
    const parsed = reserveSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return documentError(DOCUMENT_MESSAGES.tooMany, 400)

    const { admin, userId } = caller
    const { room } = parsed.data
    if (!caller.canSendAnywhere && !(await callerHeadsProgramme(caller.auth, room.programId))) {
      return documentError(DOCUMENT_MESSAGES.notAllowed, 403)
    }
    const { data: canOpen, error: roomError } = await caller.auth.rpc('can_access_chat_room', {
      target_program_id: room.programId ?? undefined, target_papa_id: room.papaId ?? undefined, target_team: room.team ?? undefined,
    })
    if (roomError) throw roomError
    if (canOpen !== true) return documentError('You cannot send documents in this chat', 403)

    const results = []
    for (const file of parsed.data.files) {
      const refuse = async (reason: keyof typeof DOCUMENT_MESSAGES) => {
        await logDocumentEvent(admin, 'rejected', { userId, size: file.size, reason })
        results.push({ ok: false as const, error: DOCUMENT_MESSAGES[reason] })
      }

      const limit = await checkUserRateLimit(userId, 'document-upload', DOCUMENT_LIMITS.uploadsPerHour, HOUR_MS)
      if (!limit.success) {
        // Not written to the audit log: past the limit, that would be a way to flood it.
        results.push({ ok: false as const, error: DOCUMENT_MESSAGES.rate, limited: true })
        continue
      }
      const check = checkDocumentRequest(file)
      if (!check.ok) { await refuse(check.reason); continue }

      const { data, error } = await admin.rpc('reserve_chat_document', {
        p_owner: userId, p_program: room.programId, p_papa: room.papaId, p_team: room.team,
        p_name: check.name, p_mime: check.mime, p_size: file.size,
      })
      if (error?.hint === 'quota') { await refuse('quota'); continue }
      if (error || !data?.[0]) throw error ?? new Error('No document reservation was returned')
      results.push({ ok: true as const, id: data[0].document_id, storageKey: data[0].document_key, contentType: check.mime })
    }

    cleanUpDocumentsLater(admin)
    const limited = results.every(result => 'limited' in result)
    return NextResponse.json(
      { results, ...(limited ? { error: DOCUMENT_MESSAGES.rate } : {}) },
      { status: limited ? 429 : 200, headers: PRIVATE_HEADERS }
    )
  } catch (error) {
    reportServerError(error, { tags: { feature: 'documents', stage: 'reserve' } })
    return documentError(DOCUMENT_MESSAGES.failed, 500)
  }
}
