/** The pure rules behind Compliance posts. No React, no Supabase. */

type PostLike = { id: string; post_type: string; event_date: string | null; image_paths: string[] }

/**
 * What to wear today, and everything else. More than one outfit can be posted
 * for a day (men and women, morning and evening): all of them are today's, and
 * none is repeated in the list below.
 */
export function splitOutfits<T extends PostLike>(posts: readonly T[], today: string): { todays: T[]; others: T[] } {
  const outfits = posts.filter((post) => post.post_type !== 'grooming')
  const isToday = (post: T) => post.post_type === 'outfit_of_day' && post.event_date === today
  return { todays: outfits.filter(isToday), others: outfits.filter((post) => !isToday(post)) }
}

/**
 * Uploads the photos not stored yet and returns every path in the order chosen.
 * `stored` belongs to the open form: when a later step fails, saving again
 * reuses what is already up instead of uploading a second copy.
 */
export async function uploadOnce<F>(files: readonly F[], stored: Map<F, string>, upload: (file: F) => Promise<string>): Promise<string[]> {
  const paths: string[] = []
  for (const file of files) {
    let path = stored.get(file)
    if (!path) {
      path = await upload(file)
      stored.set(file, path)
    }
    paths.push(path)
  }
  return paths
}

/** The programme a new inspection opens on: the only one running, when there is just one. */
export function runningProgrammeId(programmes: readonly { id: string; status?: string | null }[], defaultId: string | null = null): string {
  const running = programmes.filter((programme) => programme.status === 'active')
  // Several running: the default programme, when it is one of them.
  return running.length === 1 ? running[0].id : running.find((programme) => programme.id === defaultId)?.id ?? ''
}
