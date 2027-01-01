'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import { Check } from 'lucide-react'
import { UserFacingError, notifyError } from '@/lib/notify'
import { useCurrentUser } from '@/hooks/useCurrentUser'

interface DOFeedbackFormProps {
    journeyId: string
    papaNme: string
    onSubmit?: () => void
}

const RATING_OPTIONS = ['5, excellent', '4, good', '3, satisfactory', '2, needs improvement', '1, poor']

const FEEDBACK_FIELDS = [
    { key: 'principal_wellbeing', label: 'Principal wellbeing', placeholder: 'How was the principal throughout the journey? Any concerns?', required: true },
    { key: 'what_went_well', label: 'What went well', placeholder: 'What were the highlights or smooth parts of the operation?', required: false },
    { key: 'what_didnt_go_as_plan', label: 'What did not go as planned', placeholder: 'Were there delays, vehicle issues, or accommodation problems?', required: false },
    { key: 'team_feedback', label: 'Feedback on team members', placeholder: 'How did the Tango, November, or Victor Oscars perform?', required: false },
    { key: 'finance_expenses', label: 'Finance, expenses and gifts', placeholder: 'Any expenses incurred or monetary gifts received? State amounts.', required: false },
    { key: 'improvements', label: 'What should be improved', placeholder: 'Who? Deadline? What exactly should be improved?', required: false },
    { key: 'incidents', label: 'Other notes and incidents', placeholder: 'Any Broken Arrow situations or other observations.', required: false },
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

// Reports are long and written on a phone after a shift — a reload, a dropped
// tab or an accidental navigation must not lose them. Drafts stay on this
// device only and are cleared once the report is accepted.
const draftKey = (journeyId: string) => `tcnp:do-feedback-draft:${journeyId}`

type Draft = { rating: string; fields: Record<string, string> }

function readDraft(journeyId: string): Draft | null {
    try {
        const raw = window.localStorage.getItem(draftKey(journeyId))
        if (!raw) return null
        const parsed = JSON.parse(raw) as Partial<Draft>
        return { rating: parsed.rating ?? '', fields: { ...EMPTY_FIELDS, ...(parsed.fields ?? {}) } }
    } catch {
        return null
    }
}

function clearDraft(journeyId: string) {
    try { window.localStorage.removeItem(draftKey(journeyId)) } catch { /* storage unavailable */ }
}

export default function DOFeedbackForm({ journeyId, papaNme, onSubmit }: DOFeedbackFormProps) {
    const supabase = createClient()
    const { data: currentUser } = useCurrentUser()
    const [saving, setSaving] = useState(false)
    const [submitted, setSubmitted] = useState(false)
    // Only ever rendered client-side after the page's data load, so reading
    // storage in the initializer cannot cause a hydration mismatch.
    const [initialDraft] = useState(() => (typeof window === 'undefined' ? null : readDraft(journeyId)))
    const [rating, setRating] = useState(RATING_OPTIONS.find(option => option[0] === initialDraft?.rating[0]) ?? '')
    const [fields, setFields] = useState<Record<string, string>>(initialDraft?.fields ?? EMPTY_FIELDS)

    useEffect(() => {
        if (submitted) return
        const hasContent = rating || Object.values(fields).some(v => v.trim())
        try {
            if (hasContent) window.localStorage.setItem(draftKey(journeyId), JSON.stringify({ rating, fields }))
            else window.localStorage.removeItem(draftKey(journeyId))
        } catch { /* storage unavailable — the form still works, just without a draft */ }
    }, [journeyId, rating, fields, submitted])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!fields.principal_wellbeing.trim()) {
            toast.error('Principal wellbeing notes are required')
            return
        }
        setSaving(true)
        try {
            if (!currentUser?.id) throw new UserFacingError('Your sign-in could not be checked. Your draft is kept on this phone. Try again when you have a connection.')

            const { error } = await (supabase as any).from('do_feedback_forms').insert([{
                journey_id: journeyId,
                submitted_by: currentUser.id,
                submitted_by_name: currentUser.full_name || currentUser.email,
                overall_rating: rating ? parseInt(rating[0]) : null,
                ...fields,
                submitted_at: new Date().toISOString(),
            }])
            // 23505 = a report for this journey already exists (double submit or
            // another device) — the officer's obligation is met either way.
            if (error && error.code !== '23505') throw error

            clearDraft(journeyId)
            setSubmitted(true)
            toast.success('Post-op report submitted', { description: 'Command can read it in After-Op Reports.' })
            onSubmit?.()
        } catch (err) {
            notifyError(err, 'The report was not submitted. Your draft is kept on this phone. Try again.')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Card className="max-w-3xl">
            <h3 className="break-words text-title font-extrabold">Post-op report, {papaNme}</h3>
            <p className="mb-4 mt-0.5 text-caption text-muted-foreground">Duty Officer report, SOP TCNP.01.08</p>
                {submitted ? (
                    <p role="status" className="flex items-center gap-2 text-body"><Check className="h-5 w-5 shrink-0 text-success-text" aria-hidden />Your report has been submitted.</p>
                ) : <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Overall Rating */}
                    <div className="space-y-1.5">
                        <Label htmlFor={`${journeyId}-rating`} >
                            Overall rating
                        </Label>
                        <Select value={rating} onValueChange={setRating}>
                            <SelectTrigger id={`${journeyId}-rating`}>
                                <SelectValue placeholder="Select rating…" />
                            </SelectTrigger>
                            <SelectContent>
                                {RATING_OPTIONS.map(r => (
                                    <SelectItem key={r} value={r}>{r}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    {/* Feedback fields */}
                    {FEEDBACK_FIELDS.map(({ key, label, placeholder, required }) => (
                        <div key={key} className="space-y-1.5">
                            <Label htmlFor={`${journeyId}-${key}`}>
                                {label}
                                {required && <span className="font-normal text-muted-foreground"> (required)</span>}
                            </Label>
                            <Textarea
                                id={`${journeyId}-${key}`}
                                placeholder={placeholder}
                                value={fields[key]}
                                onChange={e => setFields(prev => ({ ...prev, [key]: e.target.value }))}
                                className="min-h-[88px]"
                                required={required}
                            />
                        </div>
                    ))}

                    <p className="text-caption text-muted-foreground">Your draft is saved on this phone as you type.</p>
                    <Button type="submit" variant="dark" size="lg" pending={saving} className="w-full sm:w-auto">
                        {saving ? 'Sending' : 'Send report'}
                    </Button>
                </form>}
        </Card>
    )
}
