import { PageHood } from '@/components/route/PageHood'
import { ListSkeleton } from '@/components/journeys/ListSkeleton'

export default function AuditLogsLoading() {
  return (
    <>
      <PageHood title="Audit logs" />
      <ListSkeleton label="Loading the audit log" />
    </>
  )
}
