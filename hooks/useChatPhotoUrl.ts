import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { CHAT_PHOTO_BUCKET, chatPhotoPath, type ChatPhoto } from '@/lib/chat-photos'
import { photoExtension, preparePhotoForUpload } from '@/lib/photo-upload'

/**
 * Links for chat photos. The bucket is private, so each photo needs a signed
 * link; photos that appear together are signed in one request, and a link is
 * reused for 50 minutes.
 */

const LINK_SECONDS = 60 * 60
const REUSE_MS = 50 * 60_000

const links = new Map<string, { url: string; at: number }>()
const waiting = new Map<string, ((url: string | null) => void)[]>()
let timer: ReturnType<typeof setTimeout> | null = null

async function flush() {
  timer = null
  const paths = [...waiting.keys()]
  const callbacks = new Map(waiting)
  waiting.clear()
  let signed: { path: string | null; signedUrl: string | null }[] = []
  try {
    const { data } = await createClient().storage.from(CHAT_PHOTO_BUCKET).createSignedUrls(paths, LINK_SECONDS)
    signed = (data ?? []) as typeof signed
  } catch { /* each waiting photo shows "could not load" */ }
  const byPath = new Map(signed.filter(item => item.path && item.signedUrl).map(item => [item.path as string, item.signedUrl as string]))
  for (const path of paths) {
    const url = byPath.get(path) ?? null
    if (url) links.set(path, { url, at: Date.now() })
    callbacks.get(path)?.forEach(resolve => resolve(url))
  }
}

function linkFor(path: string): Promise<string | null> {
  const known = links.get(path)
  if (known && Date.now() - known.at < REUSE_MS) return Promise.resolve(known.url)
  return new Promise(resolve => {
    waiting.set(path, [...(waiting.get(path) ?? []), resolve])
    timer ??= setTimeout(() => void flush(), 40)
  })
}

/** undefined while loading, null when the photo cannot be opened. */
export function useChatPhotoUrl(path: string | null | undefined): string | null | undefined {
  const known = path ? links.get(path) : undefined
  const [state, setState] = useState<{ path: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!path) return
    let current = true
    void linkFor(path).then(url => { if (current) setState({ path, url }) })
    return () => { current = false }
  }, [path])
  if (!path) return null
  if (state?.path === path) return state.url
  return known && Date.now() - known.at < REUSE_MS ? known.url : undefined
}

export type StagedChatPhoto = { file: File; previewUrl: string; width: number; height: number }

async function sizeOf(file: File): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      const size = { width: bitmap.width, height: bitmap.height }
      bitmap.close?.()
      return size
    } catch { /* fall through to <img> */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => { URL.revokeObjectURL(url); resolve({ width: image.naturalWidth, height: image.naturalHeight }) }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('The photo could not be opened.')) }
    image.src = url
  })
}

/**
 * How a chat photo is shrunk, the way messaging apps do it: the long edge
 * comes down to 1600 pixels (more than a phone screen shows) and it is saved
 * as a JPEG at 82%. A 3-12 MB phone photo becomes roughly 150-400 KB and looks
 * the same in a chat. A small PNG or WebP (a screenshot, a logo) is sent as it
 * is, and a JPEG that is already smaller than the result is not touched.
 */
export const CHAT_PHOTO_UPLOAD = { maxSide: 1600, maxBytes: 2.5 * 1024 * 1024, quality: 0.82, keepBytes: 400 * 1024, keepSmallerOriginal: true } as const

/** Shrinks the chosen photo and measures it. */
export async function stageChatPhoto(picked: File): Promise<StagedChatPhoto> {
  const file = await preparePhotoForUpload(picked, CHAT_PHOTO_UPLOAD)
  const { width, height } = await sizeOf(file)
  return { file, previewUrl: URL.createObjectURL(file), width, height }
}

/** Uploads a staged photo for one message and returns what the message stores. */
export async function uploadChatPhoto(roomKey: string, userId: string, messageId: string, staged: StagedChatPhoto): Promise<ChatPhoto> {
  const path = chatPhotoPath(roomKey, userId, messageId, photoExtension(staged.file))
  const { error } = await createClient().storage.from(CHAT_PHOTO_BUCKET)
    .upload(path, staged.file, { contentType: staged.file.type, cacheControl: '31536000', upsert: false })
  // "Already exists" means an earlier try uploaded it: the same message, the same file.
  if (error && !/exists|duplicate/i.test(error.message ?? '')) throw error
  links.set(path, { url: staged.previewUrl, at: Date.now() })
  return { path, width: staged.width, height: staged.height }
}
