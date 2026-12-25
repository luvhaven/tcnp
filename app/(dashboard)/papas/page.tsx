import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import PapasClient from './PapasClient'
import { papaColumns, withMusicMinisterMark } from '@/lib/music-ministers'

export default async function PapasPage() {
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

  // Explicit columns: the server-rendered payload never carries anything
  // private (passports live in papa_private_details and are fetched on
  // demand, only for people allowed to see them).
  const { data: initialPapas, error: papasError } = await withMusicMinisterMark(hasMark => supabase
    .from('papas')
    .select(papaColumns(hasMark))
    .order('full_name'))

  return (
    <PapasClient 
      initialPapas={(initialPapas || []) as any}
      initialPapasError={Boolean(papasError)}
    />
  )
}
