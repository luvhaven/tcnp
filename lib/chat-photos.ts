/**
 * Photos in team chats, programme chats and a programme's Papa and Music Ministers rooms.
 *
 * A photo message is an ordinary chat message whose `attachments` holds one
 * entry: { type: 'image', path, width, height }. The file is in the private
 * `chat-photos` bucket at <team>/<uploader id>/<message id>.<ext> for a team
 * chat and program/<programme id>/<uploader id>/<message id>.<ext> for a
 * programme chat; papa/<papa id>/… and music/<programme id>/… hold those
 * rooms' photos. A small copy for the thread sits beside it (see
 * chatPhotoThumbPath). The database decides who may post one (can_post_chat_photo,
 * can_post_program_chat_photo, can_post_programme_room_photo); `canPostChatPhoto` mirrors it so the button
 * only shows to officers it will work for.
 */

import { isPlatformAdministrator, OFFICER_TEAMS } from '@/lib/utils'

/** Same value as MUSIC_CHAT_TEAM (lib/chat-access). */
const MUSIC_TEAM = 'music_ministers'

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

/** A team chat value. */
export function isPhotoRoom(team: string | null | undefined): team is string {
  return typeof team === 'string' && OFFICER_TEAMS.some(item => item.value === team)
}

export type PhotoRoom = { team?: string | null; programId?: string | null; papaId?: string | null }

const PROGRAM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * The folder a room's photos are stored under: the team for a team chat,
 * "program/<id>" for a programme chat, "papa/<id>" for a Papa's room,
 * "music/<programme id>" for a Music Ministers room, and null for a room that
 * takes no photos (an Oscar room).
 */
export function photoRoomKey(room: PhotoRoom | string | null | undefined): string | null {
  const { team, programId, papaId } = typeof room === 'string' || room == null ? { team: room, programId: null, papaId: null } : room
  if (team && team !== MUSIC_TEAM) return isPhotoRoom(team) ? team : null
  if (!programId || !PROGRAM_ID.test(programId)) return null
  if (team) return papaId ? null : `music/${programId}`
  if (papaId) return PROGRAM_ID.test(papaId) ? `papa/${papaId}` : null
  return `program/${programId}`
}

/**
 * Team chats: admins and executives in any; the Head of Command and a team's
 * head in their own team's chat (the only team chat they can open).
 * Programme chats: everyone who can open the chat.
 * Papa and Music Ministers rooms: admins, executives, the Head of Command, the
 * Head of Operations and the programme's own HOP (`headsProgramme`).
 */
export function canPostChatPhoto(user: Poster | null | undefined, room: PhotoRoom | string | null | undefined, headsProgramme = false): boolean {
  const key = photoRoomKey(room)
  if (!user?.id || !key) return false
  if (key.startsWith('program/')) return true
  if (isPlatformAdministrator(user.role, user.has_admin_access)) return true
  if (/^(?:papa|music)\//.test(key)) return headsProgramme || ['head_of_command', 'head_of_operations', 'hop'].includes(user.role ?? '')
  if (user.team !== key) return false
  return user.role === 'head_of_command' || user.is_team_head === true
}

/** `roomKey` is what photoRoomKey returns. */
export function chatPhotoPath(roomKey: string, userId: string, messageId: string, extension: string): string {
  return `${roomKey}/${userId}/${messageId}.${extension}`
}

/**
 * Where a photo's small copy is stored: beside the photo, as
 * <message id>.thumb. The thread shows this copy (a tenth of the size) and the
 * full photo is fetched only when it is opened. The message does not name it,
 * so older photos, and photos whose small copy failed to upload, simply have
 * none and the thread shows the full photo.
 */
export function chatPhotoThumbPath(path: string): string {
  return `${path.replace(/\.[a-z]+$/, '')}.thumb`
}

const PATH = /^(?:strength|wisdom|swift|(?:program|papa|music)\/[0-9a-f-]{36})\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/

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
