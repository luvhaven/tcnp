import { redirect } from 'next/navigation'
import { movedTo, type PageSearchParams } from '@/components/units/moved-page'

// Cheetahs was renamed to Tango (Tango Oscar — transport operations)
export default async function CheetahsRedirect({ searchParams }: { searchParams: PageSearchParams }) {
  redirect(await movedTo('/tango', searchParams))
}
