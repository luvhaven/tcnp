import type { ListStateQuery } from "@/components/ui/list-state"

/** Several reads that make one list, for `ListState`: loaded when all are, failed when any is. Retry asks only for the ones that failed. */
export function together(...reads: readonly ListStateQuery[]): ListStateQuery {
  return {
    data: reads.every((read) => read.data !== undefined) ? true : undefined,
    isError: reads.some((read) => read.isError),
    fetchStatus: reads.some((read) => read.fetchStatus === "paused") ? "paused"
      : reads.some((read) => read.fetchStatus === "fetching") ? "fetching" : "idle",
    refetch: () => { for (const read of reads) if (read.isError) void read.refetch() },
  }
}
