/**
 * Photos in team chats.
 *
 * A photo message is an ordinary chat message whose `attachments` holds one
 * entry: { type: 'image', path, width, height }. The file is in the private
 * `chat-photos` bucket at <team>/<uploader id>/<message id>.<ext>. The
 * database decides who may post one (can_post_chat_photo); `canPostChatPhoto`
 * mirrors it so the button only shows to officers it will work for.
 */

import { isPlatformAdministrator, OFFICER_TEAMS } from '@/lib/utils'

export const CHAT_PHOTO_BUCKET = 'chat-photos'

/** The text of a photo sent without a caption: what previews, alerts and replies show. */
export const CHAT_PHOTO_PLACEHOLDER = '📷 Photo'

export type ChatPhoto = { path: string; width: number; height: number }

type Poster = {
  id?: string | null
  role?: string | null
  has_admin_access?: boolean | null
  team?: string | null
  is_team_head?: boolean | null
}

/** A team chat value: photos are not offered in program, Papa or Oscar rooms. */
export function isPhotoRoom(team: string | null | undefined): team is string {
  return typeof team === 'string' && OFFICER_TEAMS.some(item => item.value === team)
}

/**
 * Admins and executives in any team chat; the Head of Command and a team's
 * head in their own team's chat (the only team chat they can open).
 */
export function canPostChatPhoto(user: Poster | null | undefined, team: string | null | undefined): boolean {
  if (!user?.id || !isPhotoRoom(team)) return false
  if (isPlatformAdministrator(user.role, user.has_admin_access)) return true
  if (user.team !== team) return false
  return user.role === 'head_of_command' || user.is_team_head === true
}

export function chatPhotoPath(team: string, userId: string, messageId: string, extension: string): string {
  return `${team}/${userId}/${messageId}.${extension}`
}

const PATH = /^(strength|wisdom|swift)\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/

/** The photo a message carries, or null. Anything malformed is treated as no photo. */
export function chatPhotoOf(attachments: unknown): ChatPhoto | null {
  if (!Array.isArray(attachments) || attachments.length !== 1) return null
  const entry = attachments[0] as Record<string, unknown> | null
  if (!entry || typeof entry !== 'object' || entry.type !== 'image') return null
  const { path, width, height } = entry
  if (typeof path !== 'string' || !PATH.test(path)) return null
  if (typeof width !== 'number' || typeof height !== 'number' || !(width >= 1) || !(height >= 1)) return null
  return { path, width, height }
}

/** The caption to show under a photo: nothing when it was sent without one. */
export function chatPhotoCaption(content: string | null | undefined): string {
  const text = (content ?? '').trim()
  return text === CHAT_PHOTO_PLACEHOLDER ? '' : text
}

/**
 * The size to draw a photo at inside a bubble: never wider or taller than the
 * limits, never upscaled, and a very tall or very wide photo is cropped to a
 * sensible frame (the full photo opens on tap).
 */
export function chatPhotoBox(photo: Pick<ChatPhoto, 'width' | 'height'>, maxWidth = 300, maxHeight = 340): { width: number; height: number } {
  const ratio = Math.min(Math.max(photo.width / photo.height, 0.6), 1.9)
  let width = Math.min(maxWidth, Math.max(160, photo.width))
  let height = width / ratio
  if (height > maxHeight) { height = maxHeight; width = height * ratio }
  return { width: Math.round(width), height: Math.round(height) }
}
