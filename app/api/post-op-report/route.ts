import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { reportServerError } from '@/lib/monitoring/report-server-error'
import { didNotTakePlace } from '@/lib/journey-not-held'
import { readReportContent, reportKey, type SavedReport } from '@/lib/post-op-report'

export const dynamic = 'force-dynamic'

const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const ALREADY_SENT = { error: 'This report has already been sent, so it can no longer be changed.', code: 'already_sent' }

/** The same report always gets the same id, so two sends at once can only store one. */
function reportId(userId: string, key: string) {
  const bytes = createHash('sha256').update(`post-op-report:${userId}:${key}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Who is asking and for which report, or the refusal to send back. */
async function openReport(journeyId: unknown) {
  const supabase = await createClient() as any
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { refusal: answer({ error: 'Unauthorized' }, 401) }
  if (typeof journeyId !== 'string' || !/^[0-9a-f-]{36}$/i.test(journeyId)) return { refusal: answer({ error: 'Which journey?' }, 400) }

  // The journey is read as the officer. The database says whether it is theirs;
  // it also turns away an account that is not active.
  const [profile, assigned, journeyRead] = await Promise.all([
    supabase.from('users').select('id, full_name, email').eq('id', user.id).maybeSingle(),
    supabase.rpc('is_assigned_do_for_journey', { target_journey_id: journeyId }),
    supabase.from('journeys').select('id, status, papa_id, program_id, etd, scheduled_departure, created_at').eq('id', journeyId).or('is_deleted.is.null,is_deleted.eq.false').maybeSingle(),
  ])
  for (const read of [profile, assigned, journeyRead]) if (read.error) throw read.error
  const journey = journeyRead.data
  if (assigned.data !== true || !journey) return { refusal: answer({ error: 'You are not the Duty Officer on this journey.' }, 403) }

  const db = createAdminClient() as any
  if (journey.status !== 'completed') {
    const { data: programme, error } = journey.program_id
      ? await db.from('programs').select('status, end_date').eq('id', journey.program_id).maybeSingle()
      : { data: null, error: null }
    if (error) throw error
    if (!didNotTakePlace(journey, programme, Date.now())) return { refusal: answer({ error: 'This journey is not over yet, so its report is not open.' }, 409) }
  }

  const key = reportKey(journey)
  const mine = db.from('do_feedback_forms')
  const [sent, draft] = await Promise.all([
    journey.papa_id
      ? mine.select('id, journeys!inner(papa_id)').eq('submitted_by', user.id).eq('journeys.papa_id', journey.papa_id).limit(1)
      : mine.select('id').eq('submitted_by', user.id).eq('journey_id', journey.id).limit(1),
    db.from('do_feedback_drafts').select('content, updated_at').eq('user_id', user.id).eq('report_key', key).maybeSingle(),
  ])
  if (sent.error) throw sent.error
  const content = draft.error ? null : readReportContent(draft.data?.content)
  return {
    db, journey, key, user: { id: user.id as string, name: (profile.data?.full_name || profile.data?.email || null) as string | null },
    sent: (sent.data ?? []).length > 0,
    draft: content ? { ...content, saved_at: draft.data.updated_at } as SavedReport : null,
    draftError: draft.error,
  }
}

const sameMoment = (a: string | null | undefined, b: string | null | undefined) => (Date.parse(a ?? '') || 0) === (Date.parse(b ?? '') || 0)

function failed(error: unknown, operation: string, message: string) {
  reportServerError(error, { tags: { feature: 'operations', operation } })
  return answer({ error: message }, 503)
}

/** What the officer saved so far, and whether the report has already gone. */
export async function GET(request: NextRequest) {
  try {
    const report = await openReport(new URL(request.url).searchParams.get('journey_id'))
    if (report.refusal) return report.refusal
    if (report.draftError && !report.sent) throw report.draftError
    return answer({ sent: report.sent, draft: report.sent ? null : report.draft })
  } catch (error) {
    return failed(error, 'open_post_op_report', 'Your saved report could not be opened. Try again.')
  }
}

/**
 * Save and send start the same way. `based_on` is the saved copy the officer
 * was working from: when another phone has saved since, that copy comes back
 * instead of being written over or left out of what is sent.
 */
async function readRequest(request: NextRequest) {
  const body = await request.json().catch(() => null)
  const report = await openReport(body?.journey_id)
  if (report.refusal) return report
  if (report.sent) return { refusal: answer(ALREADY_SENT, 409) }
  const content = readReportContent(body)
  if (!content) return { refusal: answer({ error: 'Part of this report is too long or could not be read.' }, 400) }
  if (report.draft && !sameMoment(report.draft.saved_at, body.based_on)) {
    return { refusal: answer({ error: 'A newer copy of this report was saved on another phone or tab.', code: 'newer_copy', draft: report.draft }, 409) }
  }
  return { ...report, refusal: undefined, content }
}

/** Save: the officer can come back to it and keep editing. */
export async function PUT(request: NextRequest) {
  try {
    const report = await readRequest(request)
    if (report.refusal) return report.refusal
    const { db, journey, key, user, content } = report
    const savedAt = new Date().toISOString()
    const { error } = await db.from('do_feedback_drafts').upsert({
      user_id: user.id, report_key: key, papa_id: journey.papa_id ?? null, journey_id: journey.papa_id ? null : journey.id, content, updated_at: savedAt,
    }, { onConflict: 'user_id,report_key' })
    if (error) throw error
    return answer({ saved_at: savedAt })
  } catch (error) {
    return failed(error, 'save_post_op_report', 'The report was not saved. Try again.')
  }
}

/** Send: final. The report goes to Command and cannot be changed or added to. */
export async function POST(request: NextRequest) {
  try {
    const report = await readRequest(request)
    if (report.refusal) return report.refusal
    const { db, journey, key, user, content } = report
    if (!content.fields.principal_wellbeing.trim()) return answer({ error: 'Principal wellbeing notes are required.' }, 400)
    const { error } = await db.from('do_feedback_forms').insert({
      id: reportId(user.id, key), journey_id: journey.id, submitted_by: user.id, submitted_by_name: user.name,
      overall_rating: content.rating, ...content.fields, submitted_at: new Date().toISOString(),
    })
    if (error?.code === '23505') return answer(ALREADY_SENT, 409)
    if (error) throw error
    // The report is in. A draft left behind is never shown again.
    const { error: leftover } = await db.from('do_feedback_drafts').delete().eq('user_id', user.id).eq('report_key', key)
    if (leftover) console.error('Post-op draft was not removed after sending:', leftover)
    return answer({ sent: true })
  } catch (error) {
    return failed(error, 'send_post_op_report', 'The report was not sent. Try again.')
  }
}
