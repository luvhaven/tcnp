'use client'

import { useSyncExternalStore } from 'react'
import { DEFAULT_TEXT_SIZE, readTextSize, subscribeTextSize, type TextSize } from '@/lib/text-size'

/** The text size chosen on this device, kept in step with every control and tab. */
export function useTextSize(): TextSize {
  return useSyncExternalStore(subscribeTextSize, readTextSize, () => DEFAULT_TEXT_SIZE)
}
