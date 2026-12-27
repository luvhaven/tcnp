import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AccessUnconfirmed } from '@/components/officers/AccessUnconfirmed'
import { authUnanswered } from '@/components/officers/auth-unanswered'
import { isPlatformAdministrator } from '@/lib/utils'
import { isOfficerOnline } from '@/lib/presence'
import OfficersClient from './OfficersClient'
import { canViewOfficerParticipation } from '@/lib/officer-participation'
import { OfficerParticipationPage } from '@/components/officers/OfficerParticipationPage'

export default async function OfficersPage() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  // No answer about who this is (a dropped or slow request) is not "signed out".
  if (authUnanswered(user, authError)) return <AccessUnconfirmed />
  if (!user) redirect('/login?next=%2Fofficers')

  const { data: caller, error: callerError } = await supabase
    .from('users')
    .select('role, has_admin_access, activation_status, is_active')
    .eq('id', user.id)
    .maybeSingle()

  // A failed read says nothing about this officer's access.
  if (callerError) return <AccessUnconfirmed />
  if (!caller || caller.activation_status !== 'active' || caller.is_active === false) {
    redirect('/dashboard')
  }
  if (!isPlatformAdministrator(caller.role, caller.has_admin_access)) {
    // The Head of Command sees who took part in which programme, and nothing
    // else here: the directory below carries contact details and is not read.
    if (canViewOfficerParticipation(caller.role, caller.has_admin_access)) return <OfficerParticipationPage />
    redirect('/dashboard')
  }

  const { data: initialOfficers, error } = await supabase
    .from('users')
    .select(`
      id,
      email,
      full_name,
      role, has_admin_access,
      unit,
      phone,
      is_active,
      is_online,
      oscar,
      last_seen,
      created_at,
      current_title_id,
      activation_status,
      photo_url,
      team,
      is_team_head,
      profile_completed_at
    `)
    .eq('is_directory_hidden', false)
    .order('full_name')

  if (error) {
    console.error('Officers fetch error:', error)
  }

  // Use the same presence rule for the first paint and subsequent API refreshes.
  // eslint-disable-next-line react-hooks/purity -- Request-time snapshot in an async Server Component.
  const now = Date.now()
  const enrichedInitialOfficers = (initialOfficers || []).map((officer: any) => ({
    ...officer,
    is_online: isOfficerOnline(officer, now),
  }))

  return (
    <Suspense fallback={<div className="p-8 text-center text-muted-foreground">Loading officers directory…</div>}>
      <OfficersClient
        viewer={{ id: user.id, email: user.email ?? null, role: caller.role, has_admin_access: caller.has_admin_access === true }}
        initialOfficers={error ? undefined : enrichedInitialOfficers}
      />
    </Suspense>
  )
}
