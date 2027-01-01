import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { isPermanentOwnerEmail } from '@/lib/platform-owner'
import { isServerFault, isTransientNetworkError, isMissingSessionError } from '@/lib/supabase/error-utils'
import { isSupabaseRequestTimeout } from '@/lib/supabase/request-timeout'
import { reportError } from '@/lib/monitoring/report-error'
import { supabaseErrorCodeTag } from '@/lib/monitoring/sentry-shared'
import { readRememberedUser, rememberUser } from '@/lib/remembered-user'

export type CurrentUser = {
    id: string
    email: string | null
    full_name: string | null
    role: string | null
    has_admin_access: boolean
    oscar: string | null
    photo_url: string | null
    is_active: boolean
    team: string | null
    is_team_head: boolean
    // Profile fields (drive completion indicator + enforcer)
    phone: string | null
    job_title: string | null
    bio: string | null
    date_of_birth: string | null
    gender: string | null
    address: string | null
    local_government_area: string | null
    state: string | null
    nearest_bus_stop_landmark: string | null
    city: string | null
    profile_completed_at: string | null
}

/**
 * Shared hook for the authenticated user's profile.
 * Uses React Query with a 5-minute stale time so every consuming
 * component shares a single cached network request — eliminates the
 * 15+ redundant `supabase.auth.getUser()` calls fired on every page mount.
 */
export function useCurrentUser() {
    const supabase = createClient()

    return useQuery<CurrentUser | null>({
        queryKey: ['currentUser'],
        // Open with the profile this device last saw for this same person, so
        // pages can start reading at once. It counts as out of date, so the
        // real profile is read straight away and replaces it.
        initialData: () => readRememberedUser<CurrentUser>(),
        initialDataUpdatedAt: 0,
        queryFn: async () => {
            const answer = await readCurrentUser()
            // Only an answer is remembered; a failed read throws above and
            // leaves the last known profile in place.
            rememberUser(answer)
            return answer
        },
        staleTime: 5 * 60 * 1000,   // 5 minutes — profile changes are not realtime-critical
        gcTime: 10 * 60 * 1000,     // keep in cache for 10 minutes after last subscriber
        // retry/retryDelay come from QueryProvider: transport failures are
        // retried with backoff, everything else fails on the first answer.
        // Everything thrown above reports through here instead of at the call
        // site, so it is filed once after the retries rather than once per
        // attempt — a spent deadline included, which is why `transient_read`
        // covers both a dropped connection and a timeout.
        meta: {
            sentry: {
                tags: { feature: 'current-user', profile_stage: 'transient_read' },
            },
        },
    })

    async function readCurrentUser(): Promise<CurrentUser | null> {
        {
            const { data: { user }, error: authError } = await supabase.auth.getUser()
            if (authError) {
                // A dropped connection says nothing about who the user is.
                // Throwing hands it to React Query to retry; returning null
                // would cache "signed out" for the full staleTime and strip
                // the user's role across every page that reads this hook.
                if (isTransientNetworkError(authError)) throw authError

                // A spent deadline is a non-answer too. It is not retried —
                // see isTransientNetworkError — but it must still reach the
                // error state rather than the null below.
                if (isSupabaseRequestTimeout(authError)) throw authError

                // Nobody is signed in. That is the honest answer to the
                // question this hook asks, not something that went wrong, so
                // report nothing and let consumers render the logged-out view.
                if (isMissingSessionError(authError)) return null

                // A busy or failing sign-in server is a non-answer as well: it
                // must not sign the officer out of every screen for five minutes.
                if (isServerFault(authError)) throw authError

                reportError(authError, {
                    tags: { feature: 'current-user', profile_stage: 'auth_user' },
                })
                return null
            }
            if (!user) return null

            const { data: profile, error } = await supabase
                .from('users')
                .select('id, full_name, role, has_admin_access, oscar, photo_url, is_active, team, is_team_head, phone, job_title, bio, date_of_birth, gender, address, local_government_area, state, nearest_bus_stop_landmark, city, profile_completed_at')
                .eq('id', user.id)
                .single()

            if (error) {
                // Same reasoning as the auth failure above: retry transport
                // failures rather than caching a profile-less user.
                if (isTransientNetworkError(error)) throw error

                // The read ran out of time, so the profile table never
                // answered. Returning null here would answer FOR it — and a
                // returned null is a success React Query caches for the full
                // staleTime below, signing the user out of all 30-odd screens
                // that read this hook for five minutes because one request was
                // slow (TCNP-2). Throwing keeps "we do not know" distinct from
                // "nobody is signed in", and a query in an error state is
                // stale, so the next mount or window focus retries it the
                // moment the network comes back. The retry policy still
                // refuses to re-run a timeout, so this costs one deadline, not
                // three. QueryProvider's cache reports it once via `meta`.
                if (isSupabaseRequestTimeout(error)) throw error

                const isPermanentOwner = isPermanentOwnerEmail(user.email)
                // The same goes for a database too busy to answer.
                if (!isPermanentOwner && isServerFault(error)) throw error
                reportError(error, {
                    level: isPermanentOwner ? 'warning' : 'error',
                    tags: {
                        feature: 'current-user',
                        profile_stage: 'profile_read',
                        supabase_error_code: supabaseErrorCodeTag(error.code),
                    },
                })

                // The canonical owner identity is established by Supabase Auth,
                // not profile metadata. This narrowly scoped fallback keeps the
                // app usable during a profile-table permission/schema incident.
                if (isPermanentOwner) {
                    const fullName = user.user_metadata?.full_name
                    const photoUrl = user.user_metadata?.avatar_url
                    return {
                        id: user.id,
                        email: user.email ?? null,
                        full_name: typeof fullName === 'string' ? fullName : null,
                        role: 'super_admin',
                        has_admin_access: false,
                        oscar: null,
                        photo_url: typeof photoUrl === 'string' ? photoUrl : null,
                        is_active: true,
                        team: null,
                        is_team_head: false,
                        phone: null,
                        job_title: null,
                        bio: null,
                        date_of_birth: null,
                        gender: null,
                        address: null,
                        local_government_area: null,
                        state: null,
                        nearest_bus_stop_landmark: null,
                        city: null,
                        profile_completed_at: null,
                    }
                }

                return null
            }
            if (!profile) return null

            const p = profile as any
            return {
                id: user.id,
                email: user.email ?? null,
                full_name: p.full_name ?? null,
                role: p.role ?? null,
                has_admin_access: p.has_admin_access === true,
                oscar: p.oscar ?? null,
                photo_url: p.photo_url ?? null,
                is_active: p.is_active ?? true,
                team: p.team ?? null,
                is_team_head: p.is_team_head === true,
                phone: p.phone ?? null,
                job_title: p.job_title ?? null,
                bio: p.bio ?? null,
                date_of_birth: p.date_of_birth ?? null,
                gender: p.gender ?? null,
                address: p.address ?? null,
                local_government_area: p.local_government_area ?? null,
                state: p.state ?? null,
                nearest_bus_stop_landmark: p.nearest_bus_stop_landmark ?? null,
                city: p.city ?? null,
                profile_completed_at: p.profile_completed_at ?? null,
            }
        }
    }
}
