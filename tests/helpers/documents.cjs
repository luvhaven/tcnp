// Loads the documents code and builds sample files for its tests.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { zipSync, strToU8 } = require('fflate')

/** Loads a TypeScript module and what it imports from '@/' or './', except the stubs. */
function loadTs(file, stubs = {}, cache = new Map()) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const mod = { exports: {} }
  cache.set(full, mod)
  const source = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const load = name => {
    if (name in stubs) return stubs[name]
    if (name.startsWith('@/')) return loadTs(`${name.slice(2)}.ts`, stubs, cache)
    if (name.startsWith('.')) return loadTs(`${path.join(path.dirname(full), name)}.ts`, stubs, cache)
    return require(name)
  }
  vm.runInThisContext(`(function (module, exports, require) {${source}\n})`, { filename: full })(mod, mod.exports, load)
  return mod.exports
}

const MAIN = {
  docx: ['word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'],
  xlsx: ['xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'],
  pptx: ['ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'],
}

function ooxml(kind, { extra = {}, type } = {}) {
  const [part, contentType] = MAIN[kind]
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8(`<Types><Override PartName="/${part}" ContentType="${type ?? contentType}"/></Types>`),
    [part]: strToU8('<x/>'),
    ...extra,
  }))
}

const odf = (mime, extra = {}) => Buffer.from(zipSync({ mimetype: [strToU8(mime), { level: 0 }], 'content.xml': strToU8('<x/>'), ...extra }))

/** A minimal compound file: header, one allocation-table sector, one directory chain. */
function ole(names) {
  const entries = ['Root Entry', ...names]
  const directorySectors = Math.ceil(entries.length / 4)
  const bytes = Buffer.alloc(512 * (2 + directorySectors), 0)
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(bytes)
  bytes.writeUInt16LE(9, 30)
  bytes.writeUInt32LE(1, 44)
  bytes.writeUInt32LE(1, 48)
  bytes.writeUInt32LE(0xfffffffe, 68)
  bytes.fill(0xff, 76, 512)
  bytes.writeUInt32LE(0, 76)
  bytes.fill(0xff, 512, 1024)
  bytes.writeUInt32LE(0xfffffffd, 512)
  for (let index = 1; index <= directorySectors; index += 1) {
    bytes.writeUInt32LE(index === directorySectors ? 0xfffffffe : index + 1, 512 + index * 4)
  }
  entries.forEach((name, index) => {
    const at = 1024 + index * 128
    bytes.write(name, at, 'utf16le')
    bytes.writeUInt16LE((name.length + 1) * 2, at + 64)
    bytes.writeUInt8(index === 0 ? 5 : 2, at + 66)
  })
  return bytes
}

const samples = {
  pdf: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF'),
  docx: ooxml('docx'), xlsx: ooxml('xlsx'), pptx: ooxml('pptx'),
  doc: ole(['WordDocument', '1Table']), xls: ole(['Workbook']), ppt: ole(['Current User', 'PowerPoint Document']),
  odt: odf('application/vnd.oasis.opendocument.text'),
  ods: odf('application/vnd.oasis.opendocument.spreadsheet'),
  odp: odf('application/vnd.oasis.opendocument.presentation'),
  rtf: Buffer.from('{\\rtf1 Hello}'),
  txt: Buffer.from('Ẹ káàárọ̀, Lagos'), csv: Buffer.from('name,unit\nAda,Alpha\n'), md: Buffer.from('# Notes\n'),
  exe: Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), Buffer.alloc(200)]),
}

module.exports = { loadTs, ooxml, odf, ole, samples }
