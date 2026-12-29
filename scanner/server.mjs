/**
 * Virus scan service for documents sent in TCNP chats.
 *
 * A thin HTTP front for ClamAV: POST /scan with the file as the body and
 * `Authorization: Bearer <SCANNER_TOKEN>` answers {"status":"clean"} or
 * {"status":"infected"}. Anything it is not sure about is a 503, never
 * "clean". Files are passed through and never written down or logged by this
 * service; ClamAV itself may use its own temporary folder while it reads one.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { connect } from 'node:net'

const TOKEN = process.env.SCANNER_TOKEN ?? ''
const SOCKET = process.env.CLAMD_SOCKET ?? '/tmp/clamd.sock'
const PORT = Number(process.env.PORT ?? 8080)
const MAX_BYTES = 10 * 1024 * 1024
const CLAMD_TIMEOUT_MS = 35_000
const MAX_AT_ONCE = 4

if (TOKEN.length < 32) {
  console.error('Set SCANNER_TOKEN to a random value of at least 32 characters.')
  process.exit(1)
}

const digest = value => createHash('sha256').update(value).digest()
const expected = digest(`Bearer ${TOKEN}`)
const authorised = request => timingSafeEqual(digest(request.headers.authorization ?? ''), expected)

/** Sends one command to clamd and returns its answer. */
function askClamd(command, body) {
  return new Promise((resolve, reject) => {
    const socket = connect(SOCKET)
    let answer = ''
    socket.setTimeout(CLAMD_TIMEOUT_MS, () => socket.destroy(new Error('clamd timed out')))
    socket.on('error', reject)
    socket.on('data', chunk => { answer += chunk })
    socket.on('close', () => resolve(answer.replace(/\0/g, '').trim()))
    socket.on('connect', () => {
      socket.write(`z${command}\0`)
      if (!body) return
      const length = Buffer.alloc(4)
      length.writeUInt32BE(body.length)
      socket.write(length)
      socket.write(body)
      socket.write(Buffer.alloc(4))
    })
  })
}

/** Reads the body, stopping as soon as it is too big (null). */
async function readBody(request) {
  const chunks = []
  let total = 0
  for await (const chunk of request) {
    total += chunk.length
    if (total > MAX_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

let scanning = 0

const server = createServer(async (request, response) => {
  const reply = (status, body) => {
    if (response.headersSent || response.destroyed) return
    // After an early refusal the rest of the upload is not read.
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(status >= 400 ? { Connection: 'close' } : {}) })
    response.end(JSON.stringify(body))
  }
  let counted = false
  try {
    if (request.method === 'GET' && request.url === '/health') {
      const ready = (await askClamd('PING')) === 'PONG'
      return reply(ready ? 200 : 503, { ready })
    }
    if (request.method !== 'POST' || request.url !== '/scan') return reply(404, { error: 'Not found' })
    if (!authorised(request)) return reply(401, { error: 'Unauthorised' })
    if (Number(request.headers['content-length'] ?? 0) > MAX_BYTES) return reply(413, { error: 'Too large' })
    if (scanning >= MAX_AT_ONCE) return reply(503, { error: 'Busy' })
    scanning += 1
    counted = true

    const body = await readBody(request)
    if (!body) return reply(413, { error: 'Too large' })
    if (body.length === 0) return reply(400, { error: 'Empty' })
    const answer = await askClamd('INSTREAM', body)
    if (answer === 'stream: OK') return reply(200, { status: 'clean' })
    const found = answer.match(/^stream: (.+) FOUND$/)
    if (found) {
      console.log(JSON.stringify({ event: 'infected', signature: found[1], size: body.length }))
      return reply(200, { status: 'infected' })
    }
    console.error(JSON.stringify({ event: 'scan_failed', answer: answer.slice(0, 200) }))
    return reply(503, { error: 'Scan unavailable' })
  } catch (error) {
    console.error(JSON.stringify({ event: 'scan_failed', error: error.message }))
    return reply(503, request.url === '/health' ? { ready: false } : { error: 'Scan unavailable' })
  } finally {
    if (counted) scanning -= 1
  }
})
server.requestTimeout = 60_000
server.listen(PORT, () => console.log(`Scanner listening on ${server.address().port}`))
