import { PageHood } from '@/components/route/PageHood'
import { ListSkeleton } from '@/components/journeys/ListSkeleton'

export default function OfficersLoading() {
  return (
    <>
      <PageHood title="Officers" />
      <ListSkeleton label="Loading officers" />
    </>
  )
}
