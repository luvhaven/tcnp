'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import { ClipboardList, Save, Send, Star } from 'lucide-react'
import { UserFacingError, notifyError } from '@/lib/notify'
import { useConfirm } from '@/components/providers/ConfirmProvider'
import { formatLagosDateTime } from '@/lib/lagos-date'
import { MAX_FIELD_LENGTH, type SavedReport } from '@/lib/post-op-report'

interface DOFeedbackFormProps {
    journeyId: string
    papaNme: string
    /** The trip was planned and never ran: there is a report all the same. */
    didNotTakePlace?: boolean
    onSubmit?: () => void
}

const RATING_OPTIONS = ['5 — Excellent', '4 — Good', '3 — Satisfactory', '2 — Needs Improvement', '1 — Poor']

const FEEDBACK_FIELDS = [
    { key: 'principal_wellbeing', label: 'Principal Wellbeing', placeholder: 'How was the principal throughout the journey? Any concerns?', required: true },
    { key: 'what_went_well', label: 'What Went Well', placeholder: 'What were the highlights or smooth parts of the operation?', required: false },
    { key: 'what_didnt_go_as_plan', label: 'What Didn\'t Go As Plan', placeholder: 'Were there delays, vehicle issues, or accommodation problems?', required: false },
    { key: 'team_feedback', label: 'Feedback on Team Members', placeholder: 'How did the Tango, November, or Victor Oscars perform?', required: false },
    { key: 'finance_expenses', label: 'Finance / Expenses / Gifts', placeholder: 'Any expenses incurred or monetary gifts received? State amounts.', required: false },
    { key: 'improvements', label: 'Key Recommendations (Improvements)', placeholder: 'Who? Deadline? What exactly should be improved?', required: false },
    { key: 'incidents', label: 'Additional Notes / Incidents', placeholder: 'Any Broken Arrow situations or other observations.', required: false },
]

const EMPTY_FIELDS: Record<string, string> = {
    principal_wellbeing: '',
    what_went_well: '',
    what_didnt_go_as_plan: '',
    team_feedback: '',
    finance_expenses: '',
    improvements: '',
    incidents: '',
}

// "Save" keeps the report with the app, so it opens again on any phone. What has
// been typed since then stays on this phone, so a reload, a dropped tab or a
// failed save does not lose it.
const draftKey = (journeyId: string) => `tcnp:do-feedback-draft:${journeyId}`

type Content = { rating: string; fields: Record<string, string> }
/** `basedOn` is the saved copy these changes were made to. */
type Unsaved = Content & { basedOn: string | null }

const EMPTY: Content = { rating: '', fields: EMPTY_FIELDS }
const same = (a: Content, b: Content) => a.rating === b.rating && FEEDBACK_FIELDS.every(({ key }) => a.fields[key] === b.fields[key])
const fromSaved = (saved: SavedReport): Content => ({
    rating: RATING_OPTIONS.find(option => option.startsWith(String(saved.rating))) ?? '',
    fields: { ...EMPTY_FIELDS, ...saved.fields },
})

function readUnsaved(journeyId: string): Unsaved | null {
    try {
        const raw = window.localStorage.getItem(draftKey(journeyId))
        if (!raw) return null
        const parsed = JSON.parse(raw) as Partial<Unsaved>
        return { rating: parsed.rating ?? '', fields: { ...EMPTY_FIELDS, ...(parsed.fields ?? {}) }, basedOn: parsed.basedOn ?? null }
    } catch {
        return null
    }
}

function clearUnsaved(journeyId: string) {
    try { window.localStorage.removeItem(draftKey(journeyId)) } catch { /* storage unavailable */ }
}

export default function DOFeedbackForm({ journeyId, papaNme, didNotTakePlace = false, onSubmit }: DOFeedbackFormProps) {
    const confirm = useConfirm()
    const [busy, setBusy] = useState<'save' | 'send' | null>(null)
    const [submitted, setSubmitted] = useState(false)
    // Only ever rendered client-side after the page's data load, so reading
    // storage in the initializer cannot cause a hydration mismatch.
    const [unsaved] = useState(() => (typeof window === 'undefined' ? null : readUnsaved(journeyId)))
    const [content, setContent] = useState<Content>(() => unsaved ? { rating: unsaved.rating, fields: unsaved.fields } : EMPTY)
    // The copy last saved, and when. An empty form counts as saved: there is nothing to keep.
    const [saved, setSaved] = useState<{ content: Content; at: string | null }>(() => ({ content: EMPTY, at: unsaved?.basedOn ?? null }))
    const [opening, setOpening] = useState(true)
    const [newer, setNewer] = useState<SavedReport | null>(null)
    const { rating, fields } = content
    const dirty = !same(content, saved.content)

    const openSaved = useCallback((copy: SavedReport) => {
        setContent(fromSaved(copy))
        setSaved({ content: fromSaved(copy), at: copy.saved_at })
        setNewer(null)
    }, [])
    const finish = useCallback(() => {
        clearUnsaved(journeyId)
        setSubmitted(true)
        onSubmit?.()
    }, [journeyId, onSubmit])

    // Once, when the form opens. The form waits for it, so nothing is typed over
    // a copy that is still on its way.
    useEffect(() => {
        let current = true
        fetch(`/api/post-op-report?journey_id=${journeyId}`, { cache: 'no-store', signal: AbortSignal.timeout?.(12_000) })
            .then(async response => {
                if (!response.ok) throw new Error(`The saved report could not be opened (${response.status})`)
                const { sent, draft } = await response.json() as { sent: boolean; draft: SavedReport | null }
                if (!current) return
                if (sent) { setSubmitted(true); clearUnsaved(journeyId) }
                else if (draft && !unsaved) openSaved(draft)
                else if (draft && Date.parse(draft.saved_at) === Date.parse(unsaved?.basedOn ?? '')) setSaved({ content: fromSaved(draft), at: draft.saved_at })
                else if (draft) setNewer(draft)
            })
            // Not fatal: he can write, and saving checks again for a newer copy.
            .catch(err => { if (current) console.warn('Saved post-op report could not be opened:', err) })
            .finally(() => { if (current) setOpening(false) })
        return () => { current = false }
    }, [journeyId, openSaved, unsaved])

    useEffect(() => {
        if (submitted || opening) return
        try {
            if (dirty) window.localStorage.setItem(draftKey(journeyId), JSON.stringify({ ...content, basedOn: saved.at } satisfies Unsaved))
            else window.localStorage.removeItem(draftKey(journeyId))
        } catch { /* storage unavailable: the form still works, and Save still saves */ }
    }, [journeyId, content, saved.at, dirty, submitted, opening])

    /** The server's answer, or null when the officer has something to settle first. */
    const deliver = async (method: 'PUT' | 'POST') => {
        const response = await fetch('/api/post-op-report', {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ journey_id: journeyId, rating: rating ? parseInt(rating[0]) : null, fields, based_on: saved.at }),
        })
        const body = await response.json().catch(() => ({}))
        if (response.ok) return body
        if (body.code === 'already_sent') {
            toast.info('This report was already sent, so it can no longer be changed.')
            finish()
            return null
        }
        if (body.code === 'newer_copy') { setNewer(body.draft); return null }
        throw response.status >= 500 || !body.error ? new Error(`Post-op report ${method} failed (${response.status})`) : new UserFacingError(body.error)
    }

    const handleSave = async () => {
        if (busy) return
        setBusy('save')
        try {
            const answer = await deliver('PUT')
            if (!answer) return
            setSaved({ content, at: answer.saved_at })
            toast.success('Report saved', { description: 'You can keep editing it until you send it.' })
        } catch (err) {
            notifyError(err, 'The report was not saved. What you wrote is kept on this phone. Try again.')
        } finally {
            setBusy(null)
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (busy) return
        if (!fields.principal_wellbeing.trim()) {
            toast.error('Principal wellbeing notes are required')
            return
        }
        if (!await confirm({ title: 'Send this report?', message: `This is your final report on ${papaNme}. Once it is sent you cannot change it or add to it.`, confirmText: 'Send report', cancelText: 'Keep editing', variant: 'default' })) return
        setBusy('send')
        try {
            if (!await deliver('POST')) return
            toast.success('Post-op report sent', { description: 'Command can read it in After-Op Reports.' })
            finish()
        } catch (err) {
            notifyError(err, 'The report was not sent. What you wrote is kept on this phone. Try again.')
        } finally {
            setBusy(null)
        }
    }

    const locked = opening || busy !== null

    return (
        <Card className="border-amber-500/20 overflow-hidden">
            <CardHeader className="pb-3 bg-gradient-to-r from-amber-500/5 to-transparent">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                    <ClipboardList className="h-4 w-4 text-amber-500" />
                    Post-Operation DO Report
                    <Badge variant="secondary" className="text-xs font-mono">TCNP.01.08</Badge>
                </CardTitle>
                <p className="text-sm text-muted-foreground mt-0.5">
                    Papa: <span className="font-medium text-foreground">{papaNme}</span>
                </p>
                {didNotTakePlace && <p className="text-sm text-muted-foreground">This trip did not take place. Say what happened, then send the report to close your assignment.</p>}
            </CardHeader>
            <CardContent className="p-4">
                {submitted ? (
                    <p role="status" className="rounded-md border border-success/30 bg-success/5 p-3 text-sm text-success">Your report has been sent. It can no longer be changed.</p>
                ) : <form onSubmit={handleSubmit} className="space-y-4" aria-busy={opening}>
                    {opening && <p role="status" className="text-sm text-muted-foreground">Opening your report…</p>}
                    {newer && (
                        <div role="alert" className="space-y-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                            <p>A different copy of this report was saved on {formatLagosDateTime(newer.saved_at)}, on another phone or tab. Which one do you want to keep?</p>
                            <div className="flex flex-wrap gap-2">
                                <Button type="button" variant="outline" className="min-h-11" onClick={() => openSaved(newer)}>Open the saved copy</Button>
                                <Button type="button" variant="outline" className="min-h-11" onClick={() => { setSaved({ content: fromSaved(newer), at: newer.saved_at }); setNewer(null) }}>Keep what is here</Button>
                            </div>
                        </div>
                    )}
                    {/* Overall Rating */}
                    <div className="space-y-1.5">
                        <Label htmlFor={`${journeyId}-rating`} className="text-sm flex items-center gap-1.5">
                            <Star className="h-3 w-3 text-warning" aria-hidden />
                            Overall Operation Rating
                        </Label>
                        <Select value={rating} onValueChange={value => setContent(prev => ({ ...prev, rating: value }))} disabled={locked}>
                            <SelectTrigger id={`${journeyId}-rating`} className="text-base min-h-11">
                                <SelectValue placeholder="Select rating…" />
                            </SelectTrigger>
                            <SelectContent>
                                {RATING_OPTIONS.map(r => (
                                    <SelectItem key={r} value={r} className="text-base min-h-11">{r}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    {/* Feedback fields */}
                    {FEEDBACK_FIELDS.map(({ key, label, placeholder, required }) => (
                        <div key={key} className="space-y-1.5">
                            <Label htmlFor={`${journeyId}-${key}`} className="text-sm flex items-center gap-1">
                                {label}
                                {required && <span className="text-destructive text-sm" aria-hidden>*</span>}
                            </Label>
                            <Textarea
                                id={`${journeyId}-${key}`}
                                placeholder={didNotTakePlace && key === 'principal_wellbeing' ? 'Did he travel another way, or not come? How was he when you last spoke?' : placeholder}
                                value={fields[key]}
                                onChange={e => setContent(prev => ({ ...prev, fields: { ...prev.fields, [key]: e.target.value } }))}
                                maxLength={MAX_FIELD_LENGTH}
                                disabled={locked}
                                className="text-base min-h-[88px]"
                                required={required}
                            />
                        </div>
                    ))}

                    <p className="text-sm text-muted-foreground">
                        {dirty
                            ? 'You have changes that are not saved yet. They are kept on this phone.'
                            : saved.at ? `Saved ${formatLagosDateTime(saved.at)}. You can keep editing until you send it.` : 'Save as often as you like. Send it when your assignment with this Papa is complete.'}
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <Button type="button" variant="outline" disabled={locked || newer !== null || !dirty} onClick={() => { void handleSave() }} className="min-h-12 flex-1 gap-2 text-base">
                            <Save className="h-4 w-4" aria-hidden />
                            {busy === 'save' ? 'Saving…' : 'Save'}
                        </Button>
                        <Button type="submit" disabled={locked || newer !== null} className="min-h-12 flex-1 gap-2 text-base">
                            <Send className="h-4 w-4" aria-hidden />
                            {busy === 'send' ? 'Sending…' : 'Completed / Send'}
                        </Button>
                    </div>
                </form>}
            </CardContent>
        </Card>
    )
}
