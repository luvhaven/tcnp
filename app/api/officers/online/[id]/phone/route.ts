import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCESS_NOT_CHECKED, isServerFault } from '@/lib/supabase/error-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { CHAT_UUID_PATTERN } from '@/lib/chat-access'
import { isOfficerOnline } from '@/lib/presence'

/**
 * The phone number of one officer who is online right now, for the Call
 * button of the dashboard's "Online now" card.
 *
 * The card's list carries no contact details. A number is read one officer at
 * a time, when somebody taps them, and only while that officer is online and
 * listed: the same people the card already shows. Nothing but the number
 * leaves the server.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!id || !CHAT_UUID_PATTERN.test(id)) return NextResponse.json({ error: 'Choose a valid officer.' }, { status: 400 })

    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && isServerFault(authError)) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data: caller, error: callerError } = await supabase
      .from('users')
      .select('activation_status, is_active')
      .eq('id', user.id)
      .maybeSingle()
    if (callerError) return NextResponse.json({ error: ACCESS_NOT_CHECKED }, { status: 503 })
    if (!caller || caller.activation_status !== 'active' || caller.is_active === false) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { data: officer, error } = await (createAdminClient() as any)
      .from('users')
      .select('phone, is_online, last_seen, activation_status, is_active, is_directory_hidden')
      .eq('id', id)
      .maybeSingle()
    if (error) {
      console.error('Error loading an online officer\'s phone number:', error)
      return NextResponse.json({ error: 'The phone number could not be loaded.' }, { status: 500 })
    }
    if (!officer || officer.is_directory_hidden || !isOfficerOnline(officer)) {
      return NextResponse.json({ error: 'This officer is no longer online.' }, { status: 404 })
    }

    const phone = typeof officer.phone === 'string' ? officer.phone.trim() : ''
    return NextResponse.json({ phone: phone || null }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error: any) {
    console.error('Unexpected error in /api/officers/online/[id]/phone:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
