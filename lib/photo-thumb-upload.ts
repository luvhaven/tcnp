/**
 * Making and storing the small copy of a photo for lists, in the browser.
 * The naming rule is in lib/photo-thumb.ts, which the server shares.
 */

import { drawScaled, encodeCanvas } from "@/lib/headshot-image"
import { PHOTO_THUMB, photoName, photoThumbName } from "@/lib/photo-thumb"
import { photoExtension } from "@/lib/photo-upload"

/**
 * The small copy of a prepared photo for lists (see lib/photo-thumb.ts), or
 * null when the photo is already that small, the copy would save little, or
 * the browser cannot make one. Never throws: a photo is saved without one.
 */
export async function makePhotoThumb(photo: Blob, { maxSide, quality }: { maxSide: number; quality: number } = PHOTO_THUMB): Promise<Blob | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(photo)
  } catch {
    return null
  }
  try {
    if (Math.max(bitmap.width, bitmap.height) <= maxSide) return null
    const canvas = drawScaled(bitmap, bitmap.width, bitmap.height, maxSide, "#ffffff")
    const blob = canvas && await encodeCanvas(canvas, quality, "image/webp")
    return blob && blob.size < photo.size * 0.7 ? blob : null
  } catch {
    return null
  } finally {
    bitmap.close?.()
  }
}

/**
 * Stores a photo with its small copy. The small copy goes first: the photo is
 * named as having one ("-t") only when that upload worked, so a list never
 * asks for a small copy that is not there. `put` uploads one file and `base`
 * is the path without an extension. Returns the photo's path and its error.
 */
export async function uploadPhotoWithThumb<E>(put: (path: string, file: Blob) => PromiseLike<{ error: E | null }>, base: string, photo: Blob): Promise<{ path: string; error: E | null }> {
  const thumb = await makePhotoThumb(photo)
  let stored = false
  if (thumb) {
    try { stored = !(await put(photoThumbName(base), thumb)).error } catch { stored = false }
  }
  const path = photoName(base, photoExtension(photo), stored)
  const { error } = await put(path, photo)
  return { path, error }
}
