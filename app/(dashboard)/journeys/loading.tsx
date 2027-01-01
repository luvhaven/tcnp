import { PageHood } from '@/components/route/PageHood'
import { ListSkeleton } from '@/components/journeys/ListSkeleton'

export default function JourneysLoading() {
  return (
    <>
      <PageHood title="Journeys" />
      <ListSkeleton label="Loading journeys" />
    </>
  )
}
