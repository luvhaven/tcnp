/**
 * What documents may be sent in chats, and who may send them. Shared by the
 * browser (quick feedback only) and the server (the real check). Content is
 * checked in lib/documents/verify.ts.
 */

import { isPlatformAdministrator } from '@/lib/utils'

const MB = 1024 * 1024

/**
 * Admins, executives and the Head of Operations, in every chat they can open.
 * A programme's own HOP (programs.hop_user_id) may also send them in that
 * programme's chats: see POST /api/documents and useCanSendDocuments.
 */
export function canSendDocumentsAnywhere(user: { role?: string | null; has_admin_access?: boolean | null } | null | undefined): boolean {
  return isPlatformAdministrator(user?.role, user?.has_admin_access) || user?.role === 'head_of_operations' || user?.role === 'hop'
}

/** Mirrors the chat-documents bucket and reserve_chat_document(). */
export const DOCUMENT_LIMITS = {
  maxFileBytes: 10 * MB,
  maxFilesPerUpload: 5,
  /** In any 24 hours, so regular senders never run out for good. */
  maxDailyBytes: 100 * MB,
  uploadsPerHour: 20,
} as const

export const DOCUMENT_TYPES = {
  pdf: { mime: 'application/pdf', label: 'PDF', kind: 'pdf' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word', kind: 'ooxml' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel', kind: 'ooxml' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'PowerPoint', kind: 'ooxml' },
  doc: { mime: 'application/msword', label: 'Word', kind: 'ole' },
  xls: { mime: 'application/vnd.ms-excel', label: 'Excel', kind: 'ole' },
  ppt: { mime: 'application/vnd.ms-powerpoint', label: 'PowerPoint', kind: 'ole' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', label: 'OpenDocument', kind: 'odf' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', label: 'OpenDocument', kind: 'odf' },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', label: 'OpenDocument', kind: 'odf' },
  rtf: { mime: 'application/rtf', label: 'Rich text', kind: 'rtf' },
  txt: { mime: 'text/plain', label: 'Text', kind: 'text' },
  csv: { mime: 'text/csv', label: 'CSV', kind: 'text' },
  md: { mime: 'text/markdown', label: 'Markdown', kind: 'text' },
} as const

export type DocumentExtension = keyof typeof DOCUMENT_TYPES

/** `accept` value for the file picker. */
export const DOCUMENT_ACCEPT = Object.keys(DOCUMENT_TYPES).map(ext => `.${ext}`).join(',')

export const DOCUMENT_MESSAGES = {
  type: 'File type not allowed',
  size: 'File too large (max 10 MB)',
  empty: 'This file is empty',
  content: "This file's content doesn't match its type",
  text: "This text file couldn't be read. Save it as UTF-8 and try again",
  macros: "Files with macros aren't allowed",
  infected: "This file didn't pass the virus check",
  scan: "The virus check isn't available right now, please try again",
  quota: 'You have sent 100 MB of documents in the last 24 hours. Please try again later',
  tooMany: 'Choose up to 5 files at a time',
  rate: 'Too many uploads. Please try again later',
  failed: 'Upload failed, please try again',
  notAllowed: 'Only admins, HOPs and executives can send documents',
} as const

/**
 * Extensions that must not appear anywhere in a name, so `invoice.pdf.exe`
 * and `report.exe.pdf` are both refused. Ordinary dots ("v1.2 notes.pdf") and
 * scans named "photo.jpg.pdf" are fine.
 */
const BLOCKED_PARTS = new Set([
  'docm', 'dotm', 'xlsm', 'xltm', 'xlam', 'xlsb', 'pptm', 'potm', 'ppsm', 'ppam',
  'html', 'htm', 'xhtml', 'mht', 'mhtml', 'shtml', 'hta', 'svg', 'xml', 'xsl',
  'exe', 'dll', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'msi', 'msp', 'sh', 'ps1', 'psm1',
  'vbs', 'vbe', 'js', 'jse', 'mjs', 'wsf', 'wsh', 'lnk', 'reg', 'apk', 'jar', 'app', 'dmg',
  'pkg', 'deb', 'rpm', 'php', 'phtml', 'phar', 'py', 'rb', 'pl', 'asp', 'aspx', 'jsp', 'cgi',
  'zip', 'rar', '7z', 'tar', 'gz', 'iso',
])

const MAX_NAME_LENGTH = 255

/** A name safe to store and show: no folders, control characters or text-direction tricks. */
export function sanitiseDocumentName(raw: string): string {
  const cleaned = raw
    .normalize('NFC')
    // Control characters (null bytes included), invisible and
    // direction-changing characters, and broken surrogate halves.
    .replace(/[\p{Cc}\p{Cs}\u00AD\u061C\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/gu, '')
    .split(/[\\/]/).pop()!
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim()
  const characters = Array.from(cleaned)
  if (characters.length <= MAX_NAME_LENGTH) return cleaned
  const dot = cleaned.lastIndexOf('.')
  const extension = dot === -1 ? [] : Array.from(cleaned.slice(dot)).slice(0, 10)
  return characters.slice(0, MAX_NAME_LENGTH - extension.length).join('') + extension.join('')
}

/** The allowed extension of a sanitised name, or null when it must be refused. */
export function documentExtension(name: string): DocumentExtension | null {
  const parts = name.toLowerCase().split('.').map(part => part.trim())
  if (parts.length < 2 || !parts[0]) return null
  if (parts.slice(1).some(part => BLOCKED_PARTS.has(part))) return null
  const extension = parts[parts.length - 1]
  return Object.prototype.hasOwnProperty.call(DOCUMENT_TYPES, extension) ? (extension as DocumentExtension) : null
}

export type DocumentRequestCheck =
  | { ok: true; name: string; extension: DocumentExtension; mime: string }
  | { ok: false; reason: 'type' | 'size' | 'empty' }

/** Name and size checks, before any content exists to look at. */
export function checkDocumentRequest(file: { name: string; size: number }): DocumentRequestCheck {
  const name = sanitiseDocumentName(file.name)
  const extension = documentExtension(name)
  if (!extension) return { ok: false, reason: 'type' }
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return { ok: false, reason: 'empty' }
  if (file.size > DOCUMENT_LIMITS.maxFileBytes) return { ok: false, reason: 'size' }
  return { ok: true, name, extension, mime: DOCUMENT_TYPES[extension].mime }
}

export function documentTypeLabel(mime: string): string {
  return Object.values(DOCUMENT_TYPES).find(type => type.mime === mime)?.label ?? 'Document'
}

export function formatDocumentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / MB).toFixed(1)} MB`
}

/** Attachment header with a plain fallback name and the real one (RFC 6266). */
export function attachmentDisposition(name: string): string {
  const safe = sanitiseDocumentName(name) || 'document'
  const ascii = safe.normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/["\\%;]/g, '_').trim() || 'document'
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
