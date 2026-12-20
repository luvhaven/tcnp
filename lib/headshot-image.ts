/**
 * Helpers for headshot photos (the officer's own profile page and the
 * Officers page). Phones hand us photos the browser cannot always open:
 * iPhone HEIC files in Chrome, Android or Windows, cloud-only gallery items
 * that never downloaded, or damaged files. These helpers decode what the
 * browser can, convert it to a plain JPEG, and turn every failure into a
 * sentence the officer can act on.
 */

import { UserFacingError } from "@/lib/notify"

/** Shown whenever the browser cannot open the chosen photo. */
export const PHOTO_CANNOT_OPEN_MESSAGE =
  "This photo can't be opened here. Choose a JPG or PNG, or take a screenshot of the photo and use that."

/** Shown when the photo opened but could not be turned into a headshot file. */
export const PHOTO_CANNOT_PREPARE_MESSAGE =
  "This photo couldn't be prepared. Try again, or choose a different JPG or PNG photo."

const IMAGE_EXTENSIONS = /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp)$/i

/**
 * True when the file is a photo. Some Android and Windows pickers give HEIC
 * files an empty type, so the file name is checked as well.
 */
export function looksLikeImage(file: Pick<File, "type" | "name">): boolean {
  if (file.type) return file.type.startsWith("image/")
  return IMAGE_EXTENSIONS.test(file.name || "")
}

/**
 * A plain sentence for a failed Storage upload, or null when the error is not
 * one we recognise (the caller then falls back to notifyError's handling,
 * which covers permissions, offline and expired sessions).
 */
export function describeStorageUploadError(err: unknown): string | null {
  if (!err || typeof err !== "object") return null
  const message = String((err as { message?: unknown }).message ?? "")
  const status = String((err as { statusCode?: unknown; status?: unknown }).statusCode ?? (err as { status?: unknown }).status ?? "")
  if (status === "413" || /exceeded the maximum allowed size|payload too large|too large/i.test(message)) {
    return "This photo is too large to upload. Choose a smaller photo, or take a screenshot of it and use that."
  }
  if (status === "415" || /mime type|not supported|invalid_mime/i.test(message)) {
    return "This type of photo isn't accepted. Choose a JPG or PNG photo."
  }
  if (/bucket not found/i.test(message)) {
    return "Photo storage isn't available right now. Please tell an administrator."
  }
  return null
}

/** Wraps an upload error so notifyError shows the real reason when we know it. */
export function uploadErrorForUser(err: unknown): unknown {
  const sentence = describeStorageUploadError(err)
  return sentence ? new UserFacingError(sentence) : err
}

/** canvas.toBlob as a promise; resolves null when the browser could not encode. */
export function canvasToBlob(canvas: HTMLCanvasElement, type = "image/jpeg", quality = 0.92): Promise<Blob | null> {
  return new Promise(resolve => {
    try {
      canvas.toBlob(blob => resolve(blob), type, quality)
    } catch {
      resolve(null)
    }
  })
}

/** What a prepared photo is saved as. */
export type PhotoType = "image/jpeg" | "image/webp"

/**
 * Saves a canvas as WebP where the browser can (Chrome, Android, Firefox) and
 * as a JPEG everywhere else. A WebP is about a third smaller than a JPEG that
 * looks the same. Safari answers a WebP request with a PNG, which is several
 * times larger, so the type that came back is checked.
 */
export async function encodeCanvas(canvas: HTMLCanvasElement, quality?: number, type: PhotoType = "image/jpeg"): Promise<Blob | null> {
  if (type === "image/webp") {
    const webp = await canvasToBlob(canvas, "image/webp", quality)
    if (webp?.type === "image/webp") return webp
  }
  return canvasToBlob(canvas, "image/jpeg", quality)
}

/**
 * Draws a photo onto a new canvas no larger than `maxSide` on its longest
 * edge (never enlarged). A photo more than twice the size wanted is halved in
 * steps first: one big jump skips pixels, which leaves jagged edges and
 * shimmering fine detail. `background` is painted first, for photos with
 * transparent areas. Returns null when the browser gives no canvas.
 */
export function drawScaled(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, maxSide: number, background?: string): HTMLCanvasElement | null {
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight))
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  let from: CanvasImageSource = source
  let fromWidth = sourceWidth
  for (;;) {
    const last = fromWidth <= width * 2
    const canvas = document.createElement("canvas")
    canvas.width = last ? width : Math.ceil(fromWidth / 2)
    canvas.height = last ? height : Math.max(1, Math.round(canvas.width * sourceHeight / sourceWidth))
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    if (background && from === source) {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(from, 0, 0, canvas.width, canvas.height)
    // A step canvas is no longer needed: give its memory back now (phones are tight).
    if (from !== source) (from as HTMLCanvasElement).width = 0
    if (last) return canvas
    from = canvas
    fromWidth = canvas.width
  }
}

/**
 * Decodes `file` with createImageBitmap (a second decoder some browsers have
 * for formats an <img> refuses) and re-encodes it no larger than `maxSide` on
 * its longest edge. Returns null when the browser cannot decode the file at all.
 */
export async function convertWithImageBitmap(file: Blob, maxSide = 2048, quality?: number, type: PhotoType = "image/jpeg"): Promise<Blob | null> {
  if (typeof createImageBitmap !== "function") return null
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    if (!bitmap.width || !bitmap.height) return null
    const canvas = drawScaled(bitmap, bitmap.width, bitmap.height, maxSide)
    if (!canvas) return null
    return await encodeCanvas(canvas, quality, type)
  } catch {
    return null
  } finally {
    bitmap?.close?.()
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => (img.naturalWidth && img.naturalHeight ? resolve(img) : reject(new Error("empty image")))
    img.onerror = () => reject(new Error("decode failed"))
    img.src = url
  })
}

/**
 * Turns any photo the browser can open into a JPEG no larger than `maxSide`,
 * for buckets that only accept common types and small files. Throws a
 * UserFacingError with plain guidance when the photo cannot be opened.
 */
export async function photoToJpeg(file: File, maxSide = 1024, quality?: number): Promise<Blob> {
  return photoToBlob(file, maxSide, quality, "image/jpeg")
}

/** photoToJpeg with the type named: "image/webp" gives a WebP where the browser can make one. */
export async function photoToBlob(file: File, maxSide: number, quality: number | undefined, type: PhotoType): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    let img: HTMLImageElement | null = null
    try {
      img = await loadImage(url)
    } catch {
      const converted = await convertWithImageBitmap(file, maxSide, quality, type)
      if (converted) return converted
      throw new UserFacingError(PHOTO_CANNOT_OPEN_MESSAGE)
    }
    const canvas = drawScaled(img, img.naturalWidth, img.naturalHeight, maxSide)
    if (!canvas) throw new UserFacingError(PHOTO_CANNOT_PREPARE_MESSAGE)
    const blob = await encodeCanvas(canvas, quality, type)
    if (!blob) throw new UserFacingError(PHOTO_CANNOT_PREPARE_MESSAGE)
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
