import { useQuery } from '@tanstack/react-query'
import { DEFAULT_PLATFORM_STATE, PLATFORM_STATE_QUERY_KEY, fetchMyPlatformState, type MyPlatformState } from '@/lib/platform-controls'

/**
 * The signed-in officer's view of the Super Admin platform controls: whether
 * their alerts are silenced, whether they are in a test, and (Super Admin
 * only) whether test mode and app-wide notifications are on.
 *
 * One small read, shared by every consumer and kept for two minutes.
 */
export function usePlatformState(enabled = true): MyPlatformState {
  const { data } = useQuery({
    queryKey: PLATFORM_STATE_QUERY_KEY,
    queryFn: fetchMyPlatformState,
    enabled,
    staleTime: 2 * 60_000,
    retry: false,
  })
  return data ?? DEFAULT_PLATFORM_STATE
}
