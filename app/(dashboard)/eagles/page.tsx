import { redirect } from 'next/navigation'
import { movedTo, type PageSearchParams } from '@/components/units/moved-page'

// Eagle Square was renamed to Alpha (Alpha Oscar — airport operations)
export default async function EaglesRedirect({ searchParams }: { searchParams: PageSearchParams }) {
  redirect(await movedTo('/alpha', searchParams))
}
