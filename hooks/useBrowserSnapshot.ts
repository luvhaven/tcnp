'use client'
import { useSyncExternalStore } from 'react'
import { isConnected, subscribeConnection } from '@/lib/connection'

const subscribe = () => () => {}
/** Hydration-safe snapshot of a stable browser value (return a primitive). */
export function useBrowserSnapshot<T>(read: () => T, serverValue: T): T {
  return useSyncExternalStore(subscribe, read, () => serverValue)
}

/** False only once nothing has answered this phone: see lib/connection.ts. */
export function useOnlineStatus() {
  return useSyncExternalStore(subscribeConnection, isConnected, () => true)
}
