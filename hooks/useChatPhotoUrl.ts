import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { CHAT_PHOTO_BUCKET, chatPhotoPath, chatPhotoThumbPath, type ChatPhoto } from '@/lib/chat-photos'
import { drawScaled, encodeCanvas } from '@/lib/headshot-image'
import { photoExtension, preparePhotoForUpload } from '@/lib/photo-upload'

/**
 * Links for chat photos. The bucket is private, so each photo needs a signed
 * link; photos that appear together are signed in one request, and a link is
 * reused for 50 minutes. A photo's small copy is asked for in the same
 * request; a photo without one is remembered, so it is not asked for again.
 */

const LINK_SECONDS = 60 * 60
const REUSE_MS = 50 * 60_000

const links = new Map<string, { url: string; at: number }>()
/** Small copies that do not exist (older photos), and when that was learnt. */
const missing = new Map<string, number>()
const waiting = new Map<string, ((url: string | null) => void)[]>()
let timer: ReturnType<typeof setTimeout> | null = null

/** Signs one group of paths. `answered` is false when the request itself failed. */
async function sign(paths: string[]): Promise<{ urls: Map<string, string>; answered: boolean }> {
  const urls = new Map<string, string>()
  if (!paths.length) return { urls, answered: true }
  try {
    const { data } = await createClient().storage.from(CHAT_PHOTO_BUCKET).createSignedUrls(paths, LINK_SECONDS)
    for (const item of (data ?? []) as { path: string | null; signedUrl: string | null }[]) {
      if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl)
    }
    return { urls, answered: Array.isArray(data) }
  } catch {
    return { urls, answered: false } // each waiting photo shows "could not load"
  }
}

const isThumb = (path: string) => path.endsWith('.thumb')

async function flush() {
  timer = null
  const paths = [...waiting.keys()]
  const callbacks = new Map(waiting)
  waiting.clear()
  // Small copies are asked for on their own: many do not exist (older
  // photos), and that must never get in the way of the photos themselves.
  const [photos, thumbs] = await Promise.all([sign(paths.filter(path => !isThumb(path))), sign(paths.filter(isThumb))])
  for (const path of paths) {
    const url = (isThumb(path) ? thumbs : photos).urls.get(path) ?? null
    if (url) links.set(path, { url, at: Date.now() })
    else if (isThumb(path) && thumbs.answered) missing.set(path, Date.now())
    callbacks.get(path)?.forEach(resolve => resolve(url))
  }
}

function linkFor(path: string): Promise<string | null> {
  const known = links.get(path)
  if (known && Date.now() - known.at < REUSE_MS) return Promise.resolve(known.url)
  if (Date.now() - (missing.get(path) ?? -Infinity) < REUSE_MS) return Promise.resolve(null)
  return new Promise(resolve => {
    waiting.set(path, [...(waiting.get(path) ?? []), resolve])
    timer ??= setTimeout(() => void flush(), 40)
  })
}

/**
 * undefined while loading, null when the photo cannot be opened. A bubble
 * keeps the link it was given; raising `turn` asks again, which signs a new
 * link only when the one held is older than 50 minutes.
 */
export function useChatPhotoUrl(path: string | null | undefined, turn = 0): string | null | undefined {
  const known = path ? links.get(path) : undefined
  const [state, setState] = useState<{ path: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!path) return
    let current = true
    void linkFor(path).then(url => { if (current) setState({ path, url }) })
    return () => { current = false }
  }, [path, turn])
  if (!path) return null
  if (state?.path === path) return state.url
  return known && Date.now() - known.at < REUSE_MS ? known.url : undefined
}

/**
 * The link the thread shows (the small copy when the photo has one, otherwise
 * the photo itself) and the link to the full photo. Both are signed in the one
 * request. undefined while loading, null when the photo cannot be opened.
 *
 * A link lasts an hour, and a chat can stay open longer than that. `renew`
 * asks for links again: call it when the photo is opened, or when a link fails
 * to load. Links that are still good are handed back unchanged, so nothing is
 * downloaded twice.
 */
export function useChatPhotoUrls(path: string): { thread: string | null | undefined; full: string | null | undefined; renew: () => void } {
  const [turn, setTurn] = useState(0)
  const full = useChatPhotoUrl(path, turn)
  const thumb = useChatPhotoUrl(chatPhotoThumbPath(path), turn)
  const renew = useCallback(() => setTurn(count => count + 1), [])
  return { thread: thumb === undefined ? undefined : thumb ?? full, full, renew }
}

export type StagedChatPhoto = { file: File; previewUrl: string; width: number; height: number; thumb?: File | null }

type OpenedPhoto = { source: CanvasImageSource; width: number; height: number; close: () => void }

async function openPhoto(file: File): Promise<OpenedPhoto> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() }
    } catch { /* fall through to <img> */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => resolve({ source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) })
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('The photo could not be opened.')) }
    image.src = url
  })
}

/**
 * How a chat photo is shrunk, the way messaging apps do it: the long edge
 * comes down to 1600 pixels (more than a phone screen shows) and it is saved
 * at 82% as a WebP, or as a JPEG on a browser that cannot make a WebP
 * (Safari). A 3-12 MB phone photo becomes roughly 100-400 KB and looks the
 * same in a chat. A small PNG or WebP (a screenshot, a logo) is sent as it
 * is, and a JPEG that is already smaller than the result is not touched.
 */
export const CHAT_PHOTO_UPLOAD = { maxSide: 1600, maxBytes: 2.5 * 1024 * 1024, quality: 0.82, keepBytes: 400 * 1024, keepSmallerOriginal: true, format: 'webp' } as const

/**
 * The small copy the thread shows. A bubble is at most 300 by 340 points, so
 * 640 pixels on the long edge is sharp on a phone screen and weighs roughly
 * 25-60 KB. It is only made when it is well under the photo's own size.
 */
export const CHAT_PHOTO_THUMB = { maxSide: 640, quality: 0.72, worthIt: 0.7 } as const

/** The small copy of a prepared photo, or null when one is not worth having or cannot be made. */
async function thumbOf(file: File, opened: OpenedPhoto): Promise<File | null> {
  try {
    if (Math.max(opened.width, opened.height) <= CHAT_PHOTO_THUMB.maxSide) return null
    const canvas = drawScaled(opened.source, opened.width, opened.height, CHAT_PHOTO_THUMB.maxSide, '#ffffff')
    const blob = canvas && await encodeCanvas(canvas, CHAT_PHOTO_THUMB.quality, 'image/webp')
    if (!blob || blob.size > file.size * CHAT_PHOTO_THUMB.worthIt) return null
    return new File([blob], 'thumb', { type: blob.type, lastModified: Date.now() })
  } catch {
    return null // The photo is still sent; the thread shows the full photo.
  }
}

/** Shrinks the chosen photo, measures it and makes its small copy. */
export async function stageChatPhoto(picked: File): Promise<StagedChatPhoto> {
  const file = await preparePhotoForUpload(picked, CHAT_PHOTO_UPLOAD)
  const opened = await openPhoto(file)
  try {
    const thumb = await thumbOf(file, opened)
    return { file, previewUrl: URL.createObjectURL(file), width: opened.width, height: opened.height, thumb }
  } finally {
    opened.close()
  }
}

/** A phone that lost its signal half way would otherwise show "Uploading" for ever. */
const UPLOAD_WITHIN_MS = 90_000

/** Uploads a staged photo for one message and returns what the message stores. */
export async function uploadChatPhoto(roomKey: string, userId: string, messageId: string, staged: StagedChatPhoto): Promise<ChatPhoto> {
  const path = chatPhotoPath(roomKey, userId, messageId, photoExtension(staged.file))
  const thumbPath = chatPhotoThumbPath(path)
  const bucket = createClient().storage.from(CHAT_PHOTO_BUCKET)
  let limit: ReturnType<typeof setTimeout> | undefined
  const outOfTime = new Promise<never>((_, reject) => { limit = setTimeout(() => reject(new Error('The upload timed out.')), UPLOAD_WITHIN_MS) })
  const put = (to: string, file: File) => Promise.race([bucket.upload(to, file, { contentType: file.type, cacheControl: '31536000', upsert: false }), outOfTime])
  // The small copy goes up alongside. If it fails the photo is still sent: the thread shows the full photo.
  const [{ error }] = await Promise.all([
    put(path, staged.file),
    staged.thumb ? put(thumbPath, staged.thumb).catch(() => null) : null,
  ]).finally(() => clearTimeout(limit))
  // "Already exists" means an earlier try uploaded it: the same message, the same file.
  if (error && !/exists|duplicate/i.test(error.message ?? '')) throw error
  // The sender's own bubble shows the copy already on the phone: nothing to download.
  links.set(path, { url: staged.previewUrl, at: Date.now() })
  links.set(thumbPath, { url: staged.previewUrl, at: Date.now() })
  return { path, width: staged.width, height: staged.height }
}
