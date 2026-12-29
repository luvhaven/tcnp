import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Database } from '@/types/supabase'
import { NextResponse } from 'next/server'
import { checkRateLimit, rateLimit } from '@/lib/security/rate-limit'
import { passwordProblem } from '@/app/api/auth/password-rule'
import { SIGNUP_DECLINED_MESSAGE, SIGNUP_OSCAR_OPTIONS } from '@/lib/utils'

export async function POST(request: Request) {
    try {
        const body = await request.json().catch(() => null)
        if (!body || typeof body !== 'object') {
            return NextResponse.json({ error: 'Your request could not be read. Please try again.' }, { status: 400 })
        }
        const { password, full_name, phone, oscar: custom_oscar, team } = body
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
        // Public registration is always a least-privilege request. Platform or
        // unit roles can only be assigned later by an authorized administrator.
        const role = 'viewer'

        if (typeof full_name !== 'string' || !full_name.trim()) {
            return NextResponse.json({ error: 'Enter your full name.' }, { status: 400 })
        }
        // 254 is the longest address there is, and the limit below keeps each one in memory.
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
        }
        const weakPassword = passwordProblem(password)
        if (weakPassword) {
            return NextResponse.json({ error: weakPassword }, { status: 400 })
        }

        const VALID_TEAMS = ['strength', 'wisdom', 'swift']
        if (team && !VALID_TEAMS.includes(team)) {
            return NextResponse.json({ error: 'Invalid team selection' }, { status: 400 })
        }

        // The unit is chosen from a fixed list; anything else is rejected rather than stored.
        const submittedOscar = typeof custom_oscar === 'string' ? custom_oscar.trim() : ''
        if (submittedOscar && !(SIGNUP_OSCAR_OPTIONS as readonly string[]).includes(submittedOscar)) {
            return NextResponse.json({ error: 'Invalid unit selection' }, { status: 400 })
        }

        // Counted only once the form is right, so a mistake costs nobody else.
        // New officers register together on one Wi-Fi, which is one address:
        // that limit is wide, and the tight one is on the email.
        const windowMs = 5 * 60 * 1000
        if (!rateLimit(`auth-signup-email:${email}`, 5, windowMs).success
            || !(await checkRateLimit(request, 'auth-signup', 40, windowMs)).success) {
            return NextResponse.json(
                { error: 'Too many sign-up requests just now. Wait 5 minutes, then try again.' },
                { status: 429, headers: { 'Retry-After': '300' } }
            )
        }
        const adminClient = createAdminClient()
        const db = adminClient as any

        // Create user via Supabase Admin API
        const { data: authData, error: authError } = await adminClient.auth.admin.createUser({
            email,
            password,
            email_confirm: true, // Auto-confirm email
            user_metadata: {
                full_name,
                phone,
                role
            }
        })

        // A declined signup keeps its account (the decision stays on record and
        // an admin can reopen it), so the email is taken. Say why instead of a
        // bare "already exists", and never create a second account.
        const duplicateEmailResponse = async () => {
            const { data: existing } = await db
                .from('users')
                .select('activation_status')
                .eq('email', email)
                .maybeSingle()
            if (existing?.activation_status === 'declined') {
                return NextResponse.json({ error: SIGNUP_DECLINED_MESSAGE }, { status: 403 })
            }
            return NextResponse.json({ error: 'An account already uses this email address.' }, { status: 409 })
        }

        if (authError) {
            if (authError.code === 'email_exists' || authError.code === 'user_already_exists') {
                return duplicateEmailResponse()
            }
            console.error('Auth error:', authError)
            // A refused password or address is explained in words for the person; a fault is not.
            const explained = authError.status === 400 || authError.status === 422 ? authError.message : null
            return NextResponse.json({ error: explained || 'Your request could not be sent. Please try again.' }, { status: explained ? 400 : 503 })
        }

        if (!authData.user) {
            return NextResponse.json({ error: 'Your request could not be sent. Please try again.' }, { status: 500 })
        }

        // No unit picked means no Oscar. A generated 'OSCAR-<initials>-VIEWER'
        // code could spell a unit (initials T-A-N-G-O, E-C-H-O, N-E-S-T), and the
        // membership sync reads unit names out of the Oscar, so a no-unit signup
        // would land in that unit's pending list and join it on approval.
        const oscar = submittedOscar || null

        const insertData: any = {
            id: authData.user.id,
            email,
            full_name,
            phone: phone || null,
            oscar,
            role,
            team: team || null,
            activation_status: 'pending', // Pending Admin Approval
            is_active: false,
            created_by: authData.user.id
        }

        const { error: userError } = await db
            .from('users')
            .insert([insertData] as Database['public']['Tables']['users']['Insert'][])

        if (userError) {
            console.error('User table error:', userError)
            await adminClient.auth.admin.deleteUser(authData.user.id)
            if (userError.code === '23505') {
                return duplicateEmailResponse()
            }
            return NextResponse.json({ error: 'Your request could not be sent. Please try again.' }, { status: 500 })
        }

        return NextResponse.json({
            success: true,
            message: 'Signup successful. Your account is pending admin approval.',
            user: {
                id: authData.user.id,
                email,
                full_name,
                role,
                oscar
            }
        })

    } catch (error) {
        console.error('Unexpected error:', error)
        return NextResponse.json({ error: 'Your request could not be sent. Please try again.' }, { status: 500 })
    }
}
