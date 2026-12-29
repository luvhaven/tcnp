/**
 * Checks what an uploaded document really is, from its bytes. The extension
 * and the browser's Content-Type are never trusted.
 *
 * Nothing is opened, rendered or unpacked. For ZIP-based formats only the
 * entry list is read, plus one small part with a hard output cap, so a zip
 * bomb has nothing to expand.
 */
import { inflateRawSync } from 'node:zlib'
import { DOCUMENT_TYPES, type DocumentExtension } from './rules'

export type VerifyFailure = 'content' | 'text' | 'macros' | 'empty' | 'size'
export type VerifyResult = { ok: true } | { ok: false; reason: VerifyFailure }

const MAX_ZIP_ENTRIES = 10_000
const MAX_UNCOMPRESSED_BYTES = 500 * 1024 * 1024
const MAX_CONTENT_TYPES_BYTES = 1024 * 1024
const OLE_SIGNATURE = Buffer.from('d0cf11e0a1b11ae1', 'hex')

const fail = (reason: VerifyFailure): VerifyResult => ({ ok: false, reason })

class Malformed extends Error {}

/**
 * Reads a stream into memory, giving up as soon as it passes `maxBytes`.
 * Returns null when it is too big; the rest is never read.
 */
export async function readCapped(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Buffer | null> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks, total)
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
}

export function verifyDocument(bytes: Buffer, extension: DocumentExtension): VerifyResult {
  if (bytes.length === 0) return fail('empty')
  try {
    switch (DOCUMENT_TYPES[extension].kind) {
      case 'pdf': return startsWith(bytes, '%PDF-') ? { ok: true } : fail('content')
      case 'rtf': return startsWith(bytes, '{\\rtf') ? { ok: true } : fail('content')
      case 'text': return verifyText(bytes)
      case 'ooxml': return verifyOoxml(bytes, extension)
      case 'odf': return verifyOdf(bytes, extension)
      case 'ole': return verifyOle(bytes, extension)
    }
  } catch (error) {
    // Out-of-range reads and bad compressed data mean a damaged or forged file.
    if (error instanceof Malformed || error instanceof RangeError || isZlibError(error)) return fail('content')
    throw error
  }
}

const isZlibError = (error: unknown) =>
  typeof (error as { code?: unknown })?.code === 'string' && /^(Z_|ERR_BUFFER_TOO_LARGE|ERR_OUT_OF_RANGE|ERR_BUFFER_OUT_OF_BOUNDS)/.test((error as { code: string }).code)

const startsWith = (bytes: Buffer, text: string) => bytes.subarray(0, text.length).equals(Buffer.from(text, 'latin1'))

function verifyText(bytes: Buffer): VerifyResult {
  if (bytes.includes(0)) return fail('content')
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { ok: true }
  } catch {
    return fail('text')
  }
}

// ─── ZIP ────────────────────────────────────────────────────────────────────

type ZipEntry = { name: string; method: number; compressedSize: number; localOffset: number }

function readZipEntries(bytes: Buffer): ZipEntry[] {
  if (!startsWith(bytes, 'PK\x03\x04') || bytes.length < 22) throw new Malformed()
  // The end record must close the file exactly, so nothing can be hidden after it.
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) { end = at; break }
  }
  if (end === -1) throw new Malformed()

  const count = bytes.readUInt16LE(end + 10)
  // 0xffff also marks ZIP64, which a 10 MB document never needs.
  if (count === 0 || count > MAX_ZIP_ENTRIES) throw new Malformed()

  const entries: ZipEntry[] = []
  let at = bytes.readUInt32LE(end + 16)
  let uncompressed = 0
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) throw new Malformed()
    const nameLength = bytes.readUInt16LE(at + 28)
    const next = at + 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32)
    if (next > end) throw new Malformed()
    uncompressed += bytes.readUInt32LE(at + 24)
    if (uncompressed > MAX_UNCOMPRESSED_BYTES) throw new Malformed()
    entries.push({
      name: bytes.toString('utf8', at + 46, at + 46 + nameLength),
      method: bytes.readUInt16LE(at + 10),
      compressedSize: bytes.readUInt32LE(at + 20),
      localOffset: bytes.readUInt32LE(at + 42),
    })
    at = next
  }
  return entries
}

function entryData(bytes: Buffer, entry: ZipEntry): Buffer {
  const at = entry.localOffset
  if (bytes.readUInt32LE(at) !== 0x04034b50) throw new Malformed()
  const nameLength = bytes.readUInt16LE(at + 26)
  // The name in front of the data must match the one in the list.
  if (bytes.toString('utf8', at + 30, at + 30 + nameLength) !== entry.name) throw new Malformed()
  const start = at + 30 + nameLength + bytes.readUInt16LE(at + 28)
  if (start + entry.compressedSize > bytes.length) throw new Malformed()
  return bytes.subarray(start, start + entry.compressedSize)
}

const OOXML = {
  docx: { folder: 'word/', main: 'wordprocessingml.document.main+xml' },
  xlsx: { folder: 'xl/', main: 'spreadsheetml.sheet.main+xml' },
  pptx: { folder: 'ppt/', main: 'presentationml.presentation.main+xml' },
} as const

function verifyOoxml(bytes: Buffer, extension: DocumentExtension): VerifyResult {
  const rule = OOXML[extension as keyof typeof OOXML]
  const entries = readZipEntries(bytes)
  const typeLists = entries.filter(entry => entry.name.toLowerCase() === '[content_types].xml')
  if (typeLists.length !== 1 || typeLists[0].name !== '[Content_Types].xml') return fail('content')
  if (!entries.some(entry => entry.name.startsWith(rule.folder))) return fail('content')
  if (entries.some(entry => /vbaproject|vbadata/i.test(entry.name))) return fail('macros')

  const data = entryData(bytes, typeLists[0])
  if (typeLists[0].method !== 0 && typeLists[0].method !== 8) return fail('content')
  const xml = (typeLists[0].method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_CONTENT_TYPES_BYTES })).toString('utf8')
  // A .docm renamed to .docx still calls itself macro-enabled here.
  if (/macroenabled|vbaproject/i.test(xml)) return fail('macros')
  return xml.includes(rule.main) ? { ok: true } : fail('content')
}

function verifyOdf(bytes: Buffer, extension: DocumentExtension): VerifyResult {
  const entries = readZipEntries(bytes)
  const mimetype = entries.find(entry => entry.localOffset === 0)
  if (mimetype?.name !== 'mimetype' || mimetype.method !== 0) return fail('content')
  if (entryData(bytes, mimetype).toString('latin1') !== DOCUMENT_TYPES[extension].mime) return fail('content')
  if (entries.some(entry => /^(basic|scripts)\/./i.test(entry.name))) return fail('macros')
  return { ok: true }
}

// ─── Legacy Office (OLE compound file) ──────────────────────────────────────

/** The stream every real file of the type has. Windows installers (.msi) share the signature but not these. */
const OLE_STREAMS: Partial<Record<DocumentExtension, readonly string[]>> = {
  doc: ['worddocument'],
  xls: ['workbook', 'book'],
  ppt: ['powerpoint document'],
}
const OLE_MACROS = new Set(['vba', 'macros', '_vba_project', '_vba_project_cur'])
const LAST_REGULAR_SECTOR = 0xfffffffa

function verifyOle(bytes: Buffer, extension: DocumentExtension): VerifyResult {
  if (!bytes.subarray(0, 8).equals(OLE_SIGNATURE)) return fail('content')
  const names = readOleNames(bytes)
  if (names.some(name => OLE_MACROS.has(name))) return fail('macros')
  return OLE_STREAMS[extension]?.some(stream => names.includes(stream)) ? { ok: true } : fail('content')
}

function readOleNames(bytes: Buffer): string[] {
  const shift = bytes.readUInt16LE(30)
  if (shift !== 9 && shift !== 12) throw new Malformed()
  const sectorSize = 1 << shift
  const maxSectors = Math.ceil(bytes.length / sectorSize)
  const sectorAt = (sector: number) => {
    if (sector > LAST_REGULAR_SECTOR || sector >= maxSectors) throw new Malformed()
    return (sector + 1) * sectorSize
  }

  // Which sectors hold the allocation table: 109 in the header, then a chain.
  const tableSectors: number[] = []
  for (let index = 0; index < 109; index += 1) {
    const sector = bytes.readUInt32LE(76 + index * 4)
    if (sector <= LAST_REGULAR_SECTOR) tableSectors.push(sector)
  }
  const perSector = sectorSize / 4
  let extra = bytes.readUInt32LE(68)
  for (let steps = 0; extra <= LAST_REGULAR_SECTOR; steps += 1) {
    if (steps > maxSectors) throw new Malformed()
    const at = sectorAt(extra)
    for (let index = 0; index < perSector - 1; index += 1) {
      const sector = bytes.readUInt32LE(at + index * 4)
      if (sector <= LAST_REGULAR_SECTOR) tableSectors.push(sector)
    }
    extra = bytes.readUInt32LE(at + sectorSize - 4)
  }

  const names: string[] = []
  let sector = bytes.readUInt32LE(48)
  for (let steps = 0; sector <= LAST_REGULAR_SECTOR; steps += 1) {
    if (steps > maxSectors) throw new Malformed()
    const at = sectorAt(sector)
    for (let entry = at; entry < at + sectorSize; entry += 128) {
      const nameBytes = bytes.readUInt16LE(entry + 64)
      const type = bytes.readUInt8(entry + 66)
      // 1 = folder, 2 = stream; the rest are unused or the root.
      if ((type === 1 || type === 2) && nameBytes >= 2 && nameBytes <= 64) {
        names.push(bytes.toString('utf16le', entry, entry + nameBytes - 2).toLowerCase())
      }
    }
    const table = tableSectors[Math.floor(sector / perSector)]
    if (table === undefined) throw new Malformed()
    sector = bytes.readUInt32LE(sectorAt(table) + (sector % perSector) * 4)
  }
  return names
}
