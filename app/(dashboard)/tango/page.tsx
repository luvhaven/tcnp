import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import CheetahsClient from './CheetahsClient'

export default async function CheetahsPage() {
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return cookieStore.get(name)?.value
        },
      },
    }
  )

  const { data: initialCheetahs, error: cheetahsError } = await supabase
    .from('cheetahs')
    // The same read as CheetahsClient, so the list does not reorder on its
    // first refresh. It used to join vehicle_locations, which nothing here uses.
    .select('*, programs(name, status)')
    .order('call_sign')
    .limit(100)

  return (
    <CheetahsClient 
      initialCheetahs={initialCheetahs || []}
      initialCheetahsError={Boolean(cheetahsError)}
    />
  )
}
