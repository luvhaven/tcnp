import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { RouteForm } from '@/lib/route/geometry'
import { subscribeTextSize } from '@/lib/text-size'

export interface Size {
  width: number
  height: number
  /** 1 at the normal text size, 1.5 where the reader's text is half as large again. */
  text?: number
}

/** From here on, words no longer fit beside each other where the drawing would put them. */
export const LARGE_TEXT = 1.05

const textScale = () => (parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16) / 16

/**
 * The size of an element, so a drawing can be made of whole dashes at any
 * width. `initial` is used until the first measurement, which happens before
 * the first paint. Pass `watch` "width" where the height does not matter, so a
 * list that grows by a row is not drawn twice.
 */
export function useSize(initial: Size, watch: 'both' | 'width' = 'both') {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<Size>(initial)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const read = () => {
      const width = element.clientWidth, height = element.clientHeight, text = textScale()
      // Hidden or not laid out yet: keep the last real size.
      if (width > 0) setSize(last => (last.width === width && last.text === text && (watch === 'width' || last.height === height) ? last : { width, height, text }))
    }
    read()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read)
      return () => window.removeEventListener('resize', read)
    }
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [watch])
  return [ref, size] as const
}

const TALL = '(min-height: 840px)'
const subscribe = (changed: () => void) => {
  const query = window.matchMedia(TALL)
  // One listener on resize as well: a browser's larger text setting reaches the page as one.
  query.addEventListener('change', changed)
  window.addEventListener('resize', changed)
  // The app's own text size setting does not.
  const stop = subscribeTextSize(changed)
  return () => { stop(); query.removeEventListener('change', changed); window.removeEventListener('resize', changed) }
}
const roomForTall = () => window.matchMedia(TALL).matches && textScale() < LARGE_TEXT

/**
 * Which form of the route My Ops has room for. It asks about the page you can
 * see, not the screen: in a browser tab the address bar takes its share. Pass
 * true when something else needs the room, such as an assignment to accept.
 */
export function useRouteForm(roomNeeded = false): RouteForm {
  const tall = useSyncExternalStore(subscribe, roomForTall, () => false)
  return tall && !roomNeeded ? 'tall' : 'line'
}
