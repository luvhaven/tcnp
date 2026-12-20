import WatchClient from './WatchClient'
import { parseWatchOrigin, parseWatchView } from '@/lib/watch-view'

/** Operations Monitor and the live map on one screen, for Command. */
export default async function WatchPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const params = await searchParams
  return <WatchClient initialView={parseWatchView(params.view)} from={parseWatchOrigin(params.from)} />
}
