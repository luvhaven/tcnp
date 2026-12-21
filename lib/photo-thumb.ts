/**
 * Small copies of officer and Papa photos, for lists.
 *
 * A list of officers shows each face in a circle about 40 points across, but
 * the stored photo is 512 to 1024 pixels. A photo uploaded with a small copy
 * is given a name that ends "-t" (headshot-123-t.webp), and the small copy
 * sits beside it as headshot-123-t.thumb. The name alone says whether a small
 * copy exists, so nothing is stored in the database and a photo uploaded
 * before this existed is simply shown as it always was.
 */

/** 192 pixels is sharp for a circle up to 64 points across on a phone screen. */
export const PHOTO_THUMB = { maxSide: 192, quality: 0.75 } as const

const MARKED = /-t\.(?:jpg|png|webp)$/

/** The file name for a photo: "-t" is added only when its small copy was stored. */
export function photoName(base: string, extension: string, hasThumb: boolean): string {
  return `${base}${hasThumb ? '-t' : ''}.${extension}`
}

/** Where the small copy of `base` is stored. */
export function photoThumbName(base: string): string {
  return `${base}-t.thumb`
}

/** The small copy of a stored photo (a path or a link), or null when it has none. */
export function photoThumbOf(photo: string | null | undefined): string | null {
  return photo && MARKED.test(photo) ? photo.replace(MARKED, '-t.thumb') : null
}

type ImageError = { currentTarget: { getAttribute(name: string): string | null; src: string } }

/**
 * What an <img> in a list needs: the small copy when the photo has one, and a
 * fall back to the photo itself if the small copy does not load.
 */
export function thumbImgProps(url: string): { src: string; onError?: (event: ImageError) => void } {
  const thumb = photoThumbOf(url)
  if (!thumb) return { src: url }
  return {
    src: thumb,
    onError: event => {
      const img = event.currentTarget
      if (img.getAttribute('src') !== url) img.src = url
    },
  }
}
