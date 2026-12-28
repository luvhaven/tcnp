import { PageHood } from '@/components/route/PageHood'
import { ListSkeleton } from '@/components/journeys/ListSkeleton'

export default function ProgramsLoading() {
  return (
    <>
      <PageHood title="Programmes" />
      <ListSkeleton label="Loading programmes" />
    </>
  )
}
