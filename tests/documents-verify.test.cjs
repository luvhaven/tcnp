const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { zipSync, strToU8 } = require('fflate')
const { loadTs, ooxml, odf, ole, samples } = require('./helpers/documents.cjs')

const rules = loadTs('lib/documents/rules.ts')
const { verifyDocument, readCapped } = loadTs('lib/documents/verify.ts')
const ok = { ok: true }
const refused = reason => ({ ok: false, reason })

test('every allowed type is accepted with real content of that type', () => {
  for (const extension of Object.keys(rules.DOCUMENT_TYPES)) {
    assert.deepEqual(verifyDocument(samples[extension], extension), ok, extension)
  }
})

test('content that does not match the extension is refused, for every pair of types', () => {
  const textTypes = new Set(['txt', 'csv', 'md'])
  for (const extension of Object.keys(rules.DOCUMENT_TYPES)) {
    assert.equal(verifyDocument(samples.exe, extension).ok, false, `exe as ${extension}`)
    for (const other of Object.keys(rules.DOCUMENT_TYPES)) {
      if (other === extension || textTypes.has(extension)) continue
      assert.equal(verifyDocument(samples[other], extension).ok, false, `${other} as ${extension}`)
    }
  }
})

test('macro-enabled Office files are refused even when renamed', () => {
  const project = { 'word/vbaProject.bin': strToU8('x') }
  assert.deepEqual(verifyDocument(ooxml('docx', { extra: project }), 'docx'), refused('macros'))
  // The macro part can be given any name; the declared type still gives it away.
  assert.deepEqual(verifyDocument(ooxml('docx', { type: 'application/vnd.ms-word.document.macroEnabled.main+xml' }), 'docx'), refused('macros'))
  assert.deepEqual(verifyDocument(ole(['WordDocument', 'Macros', 'VBA']), 'doc'), refused('macros'))
  assert.deepEqual(verifyDocument(ole(['Workbook', '_VBA_PROJECT_CUR']), 'xls'), refused('macros'))
  assert.deepEqual(verifyDocument(odf(rules.DOCUMENT_TYPES.odt.mime, { 'Basic/Standard/Module1.xml': strToU8('x') }), 'odt'), refused('macros'))
})

test('a Windows installer renamed to .doc is refused, although it shares the signature', () => {
  const installer = ole(['Property', 'SummaryInformation'])
  for (const extension of ['doc', 'xls', 'ppt']) assert.deepEqual(verifyDocument(installer, extension), refused('content'))
})

test('ordinary archives and forged ZIPs are refused', () => {
  const plain = Buffer.from(zipSync({ 'readme.txt': strToU8('hi') }))
  assert.deepEqual(verifyDocument(plain, 'docx'), refused('content'))
  assert.deepEqual(verifyDocument(plain, 'odt'), refused('content'))
  // Data hidden after the end, or a cut-off file.
  assert.deepEqual(verifyDocument(Buffer.concat([samples.docx, Buffer.from('MZ')]), 'docx'), refused('content'))
  assert.deepEqual(verifyDocument(samples.docx.subarray(0, samples.docx.length - 10), 'docx'), refused('content'))
  assert.deepEqual(verifyDocument(Buffer.concat([samples.exe, samples.docx]), 'docx'), refused('content'))
})

test('zip bombs are refused without unpacking them', () => {
  // The one part that is read expands past its cap.
  const types = `<Types>${' '.repeat(5 * 1024 * 1024)}</Types>`
  const bomb = Buffer.from(zipSync({ '[Content_Types].xml': strToU8(types), 'word/document.xml': strToU8('x') }))
  assert.ok(bomb.length < 50_000)
  assert.deepEqual(verifyDocument(bomb, 'docx'), refused('content'))
  // A declared total far beyond any real 10 MB document.
  const huge = Buffer.from(samples.docx)
  huge.writeUInt32LE(0xfffffff0, huge.indexOf(Buffer.from('PK\x01\x02', 'latin1')) + 24)
  assert.deepEqual(verifyDocument(huge, 'docx'), refused('content'))
})

test('damaged files never crash the check or run forever', () => {
  let seed = 7
  const random = max => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % max }
  for (const extension of ['docx', 'odt', 'doc', 'xls']) {
    for (let round = 0; round < 1500; round += 1) {
      const damaged = Buffer.from(samples[extension])
      for (let hit = 0; hit < 4; hit += 1) damaged[random(damaged.length)] = random(256)
      assert.equal(typeof verifyDocument(damaged.subarray(0, 1 + random(damaged.length)), extension).ok, 'boolean')
      assert.equal(typeof verifyDocument(damaged, extension).ok, 'boolean')
    }
  }
  // A directory chain that points back at itself.
  const loop = ole(['Property'])
  loop.writeUInt32LE(1, 512 + 4)
  assert.deepEqual(verifyDocument(loop, 'doc'), refused('content'))
})

test('text must be UTF-8 without null bytes, and nothing may be empty', () => {
  assert.deepEqual(verifyDocument(Buffer.from('a\0b'), 'txt'), refused('content'))
  assert.deepEqual(verifyDocument(Buffer.from([0x63, 0x61, 0x66, 0xe9]), 'csv'), refused('text'))
  assert.deepEqual(verifyDocument(Buffer.alloc(0), 'txt'), refused('empty'))
})

test('reading stops as soon as a file passes the limit', async () => {
  let sent = 0, cancelled = false
  const endless = new ReadableStream({
    pull(controller) { sent += 1; controller.enqueue(new Uint8Array(64 * 1024)) },
    cancel() { cancelled = true },
  })
  assert.equal(await readCapped(endless, 256 * 1024), null)
  assert.equal(cancelled, true)
  assert.ok(sent <= 7, `read ${sent} chunks`)
  assert.equal((await readCapped(new Response('abc').body, 3)).toString(), 'abc')
})

test('names: double extensions and blocked types are refused, ordinary names are not', () => {
  for (const name of ['report.pdf.exe', 'report.exe.pdf', 'a.docm', 'a.xlsm', 'a.pptm', 'a.dotm', 'a.html', 'a.htm', 'a.svg', 'a.xml',
    'a.zip', 'a.png', 'a.mp4', 'a.js', 'a', '.pdf', 'a.', 'a.pdf.', 'A.EXE.PDF', 'a.exe .pdf', 'a.constructor', 'a.pdf\0.exe', 'a.\u202Efdp.exe']) {
    assert.equal(rules.documentExtension(rules.sanitiseDocumentName(name)), null, JSON.stringify(name))
  }
  for (const name of ['Report.PDF', 'v1.2 notes.pdf', 'photo.jpg.pdf', 'Ọjọ́ Àìkú.docx', 'a.b.c.csv']) {
    assert.ok(rules.documentExtension(rules.sanitiseDocumentName(name)), name)
  }
})

test('names are made safe to store and show', () => {
  const clean = rules.sanitiseDocumentName
  assert.equal(clean('../../etc/passwd.pdf'), 'passwd.pdf')
  assert.equal(clean('C:\\Users\\me\\plan.docx'), 'plan.docx')
  assert.equal(clean('a\0b\r\nc.pdf'), 'abc.pdf')
  assert.equal(clean('inv\u202Efdp.pdf'), 'invfdp.pdf')
  assert.equal(clean('<b>"x"</b>.pdf'), 'b_.pdf')
  assert.equal(clean('...hidden.pdf'), 'hidden.pdf')
  const long = clean(`${'é'.repeat(400)}.pdf`)
  assert.equal(Array.from(long).length, 255)
  assert.match(long, /\.pdf$/)
})

test('the download header cannot be broken out of', () => {
  assert.equal(rules.attachmentDisposition('plan.pdf'), `attachment; filename="plan.pdf"; filename*=UTF-8''plan.pdf`)
  const header = rules.attachmentDisposition('a"; x=\r\nSet-Cookie: b;é.pdf')
  assert.doesNotMatch(header, /[\r\n]/)
  assert.equal(header.split('"').length, 3)
  assert.doesNotThrow(() => new Headers({ 'Content-Disposition': rules.attachmentDisposition('Ọjọ́ 📄.pdf') }))
})

test('scanning: off lets files through; once required, only a clear "clean" does', async t => {
  const reported = []
  const { scanDocument } = loadTs('lib/documents/scan.ts', { '@/lib/monitoring/report-server-error': { reportServerError: error => reported.push(error.message) } })
  const names = ['DOCUMENT_SCAN_MODE', 'DOCUMENT_SCAN_URL', 'DOCUMENT_SCAN_TOKEN']
  const before = names.map(name => process.env[name])
  t.after(() => names.forEach((name, index) => { if (before[index] === undefined) delete process.env[name]; else process.env[name] = before[index] }))
  const calls = []
  let answer = () => Response.json({ status: 'clean' })
  t.mock.method(globalThis, 'fetch', async (url, init) => { calls.push({ url: String(url), init }); return answer() })

  names.forEach(name => delete process.env[name])
  assert.equal(await scanDocument(samples.pdf), 'clean')
  // Required but not set up, or set up without https: locked, and nothing is sent anywhere.
  for (const mode of ['required', 'REQUIRED', 'typo']) {
    process.env.DOCUMENT_SCAN_MODE = mode
    assert.equal(await scanDocument(samples.pdf), 'unavailable')
  }
  process.env.DOCUMENT_SCAN_TOKEN = 'secret-token'
  process.env.DOCUMENT_SCAN_URL = 'http://scanner.example/scan'
  assert.equal(await scanDocument(samples.pdf), 'unavailable')
  assert.equal(calls.length, 0)

  process.env.DOCUMENT_SCAN_URL = 'https://scanner.example/scan'
  assert.equal(await scanDocument(samples.pdf), 'clean')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-token')
  assert.deepEqual(Buffer.from(calls[0].init.body), samples.pdf)
  answer = () => Response.json({ status: 'infected' })
  assert.equal(await scanDocument(samples.pdf), 'infected')
  for (const bad of [() => Response.json({ status: 'clean' }, { status: 503 }), () => Response.json({}), () => new Response('<html>'), () => { throw new Error('offline') }]) {
    answer = bad
    assert.equal(await scanDocument(samples.pdf), 'unavailable')
  }
  assert.doesNotMatch(reported.join(), /secret-token/)
})

test('the bucket, the database and the code agree on types and limits', () => {
  const sql = fs.readFileSync('supabase/migrations/20261229130000_chat_documents.sql', 'utf8')
  const bucket = sql.slice(sql.indexOf('INSERT INTO storage.buckets'), sql.indexOf('ON CONFLICT'))
  const mimes = Object.values(rules.DOCUMENT_TYPES).map(type => type.mime).sort()
  assert.deepEqual([...bucket.matchAll(/'([a-z]+\/[^']+)'/g)].map(match => match[1]).sort(), mimes)
  assert.ok(bucket.includes(`false, ${rules.DOCUMENT_LIMITS.maxFileBytes}`))
  const daily = fs.readFileSync('supabase/migrations/20261229140000_chat_document_daily_limit.sql', 'utf8')
  assert.ok(daily.includes(`> ${rules.DOCUMENT_LIMITS.maxDailyBytes} THEN`))
})
