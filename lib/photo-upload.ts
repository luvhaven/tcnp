/**
 * Prepares a phone photo for upload: decodes it in the browser, shrinks it and
 * re-encodes it as a JPEG (a PNG or WebP that already fits is kept as it is). Phone cameras produce 3-12 MB photos and iPhones
 * (and some Samsungs) produce HEIC, which most browsers cannot display and
 * several buckets refuse. A shrunk JPEG fits every bucket and every viewer.
 * A caller whose bucket takes WebP can ask for that instead (`format`).
 *
 * Built on lib/headshot-image.ts (the headshot fix), which owns decoding,
 * the second-decoder fallback and the plain-language failure messages.
 */

import { canvasToBlob, drawScaled, encodeCanvas, looksLikeImage, photoToBlob, photoToJpeg, PHOTO_CANNOT_OPEN_MESSAGE } from "@/lib/headshot-image"
import { UserFacingError } from "@/lib/notify"

export const PHOTO_TOO_LARGE_MESSAGE =
  "This photo is too large to upload. Choose a smaller photo, or take a screenshot of it and use that."

/** "IMG_0042.HEIC" -> "IMG_0042.jpg"; an empty or odd name becomes "photo.jpg". */
export function jpegFileName(name: string | null | undefined, extension = "jpg"): string {
  const base = String(name || "").replace(/\.[^./\\]*$/, "").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "")
  return `${base || "photo"}.${extension}`
}

export type PreparePhotoOptions = {
  /** Longest edge in pixels. */
  maxSide?: number
  /** Largest acceptable JPEG; one smaller attempt is made before giving up. */
  maxBytes?: number
  /** JPEG quality from 0 to 1. Left out, the converter's own (0.92) is used. */
  quality?: number
  /** A PNG or WebP is kept as it is only up to this size (default: maxBytes). */
  keepBytes?: number
  /** Send the original JPEG when shrinking did not make it smaller. */
  keepSmallerOriginal?: boolean
  /**
   * "webp" saves a WebP where the browser can make one (about a third smaller
   * for the same look) and a JPEG where it cannot (Safari). Only for buckets
   * that accept image/webp. Left out, the result is always a JPEG.
   */
  format?: "jpeg" | "webp"
}

/**
 * The settings every photo upload shares: saved at 82% as a WebP where the
 * browser can make one (a JPEG where it cannot), a PNG or WebP kept as it is
 * only when it is small, and a JPEG that is already smaller left alone.
 * Every photo bucket accepts WebP (checked against the live buckets 2026-12-21).
 */
export const LIGHT_PHOTO = { quality: 0.82, format: "webp", keepBytes: 400 * 1024, keepSmallerOriginal: true } as const

/** Photos are stored under names that never repeat, so a phone may keep its copy for a year. */
export const PHOTO_CACHE_SECONDS = "31536000"

/** PNG and WebP can be transparent; a JPEG cannot, so these are kept when they already fit. */
const KEPT_TYPES = new Set(["image/png", "image/webp"])
/** Types that may carry transparency and must be flattened onto white, not black. */
const TRANSPARENT_TYPES = new Set(["image/png", "image/webp", "image/gif"])

/** File extension for the prepared photo's storage path ("jpg", "png" or "webp"). */
export function photoExtension(file: Pick<File, "type">): string {
  if (file.type === "image/png") return "png"
  if (file.type === "image/webp") return "webp"
  return "jpg"
}

/**
 * Draws the image onto a white background before encoding it as a JPEG, so
 * transparent areas (cut-out portraits, logos) come out white instead of black.
 * Returns null when the browser cannot decode it this way; the caller then
 * falls back to the shared converter.
 */
async function flattenOnWhite(file: File, maxSide: number, quality?: number, webp = false): Promise<Blob | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return null
  }
  try {
    const canvas = drawScaled(bitmap, bitmap.width, bitmap.height, maxSide, "#ffffff")
    if (!canvas) return null
    return webp ? await encodeCanvas(canvas, quality, "image/webp") : await canvasToBlob(canvas, "image/jpeg", quality)
  } finally {
    bitmap.close?.()
  }
}

async function toJpeg(file: File, maxSide: number, quality?: number, webp = false): Promise<Blob> {
  if (TRANSPARENT_TYPES.has(file.type)) {
    const flat = await flattenOnWhite(file, maxSide, quality, webp)
    if (flat) return flat
  }
  return webp ? photoToBlob(file, maxSide, quality, "image/webp") : photoToJpeg(file, maxSide, quality)
}

/**
 * Returns a File ready to upload. A PNG or WebP that already fits is returned
 * unchanged (so transparency survives); anything else is shrunk to a JPEG
 * (or a WebP, see `format`), with transparent areas filled white. Throws a UserFacingError with plain
 * guidance when the file is not a photo, cannot be opened, or stays too large.
 * Use `photo.type` and `photoExtension(photo)` for the upload, not "jpg".
 */
export async function preparePhotoForUpload(file: File, { maxSide = 1600, maxBytes = 4 * 1024 * 1024, quality, keepBytes, keepSmallerOriginal = false, format }: PreparePhotoOptions = {}): Promise<File> {
  if (!looksLikeImage(file)) throw new UserFacingError(PHOTO_CANNOT_OPEN_MESSAGE)
  if (KEPT_TYPES.has(file.type) && file.size <= Math.min(maxBytes, keepBytes ?? maxBytes)) return file
  const webp = format === "webp"
  let blob = await toJpeg(file, maxSide, quality, webp)
  if (blob.size > maxBytes) blob = await toJpeg(file, Math.round(maxSide * 0.6), quality, webp)
  if (blob.size > maxBytes) throw new UserFacingError(PHOTO_TOO_LARGE_MESSAGE)
  // A photo that is already small (one saved from a chat, say) can come out
  // larger when encoded again; the original is then the better file.
  if (keepSmallerOriginal && file.type === "image/jpeg" && file.size <= blob.size) return file
  // The browser decides whether a WebP was possible: the file is named for what came back.
  const type = webp && blob.type === "image/webp" ? "image/webp" : "image/jpeg"
  return new File([blob], jpegFileName(file.name, type === "image/webp" ? "webp" : "jpg"), { type, lastModified: Date.now() })
}
