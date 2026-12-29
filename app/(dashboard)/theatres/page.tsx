import { redirect } from 'next/navigation'
import { movedTo, type PageSearchParams } from '@/components/units/moved-page'

// Theatres was renamed to Victor (Victor Oscar — venue operations)
export default async function TheatresRedirect({ searchParams }: { searchParams: PageSearchParams }) {
  redirect(await movedTo('/victor', searchParams))
}
