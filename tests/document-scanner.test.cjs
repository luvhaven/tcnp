const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')

const TOKEN = 'x'.repeat(40)

/** The real service (scanner/server.mjs) in front of a stand-in for ClamAV. */
async function start(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-'))
  const socketPath = path.join(dir, 'clamd.sock')
  const state = { answer: body => (body.includes('VIRUS') ? 'stream: Test.Virus FOUND' : 'stream: OK'), bodies: [] }
  const clamd = net.createServer({ allowHalfOpen: true }, socket => {
    let data = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk])
      if (data.toString('latin1').startsWith('zPING\0')) return socket.end('PONG\0')
      const at = 'zINSTREAM\0'.length
      if (data.length < at + 4) return
      const size = data.readUInt32BE(at)
      if (data.length < at + 4 + size + 4) return
      const body = data.subarray(at + 4, at + 4 + size)
      state.bodies.push(body)
      socket.end(`${state.answer(body)}\0`)
    })
  })
  clamd.listen(socketPath)
  await once(clamd, 'listening')
  const child = spawn(process.execPath, ['scanner/server.mjs'], { env: { ...process.env, SCANNER_TOKEN: TOKEN, CLAMD_SOCKET: socketPath, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { child.kill(); clamd.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  let output = ''
  child.stderr.on('data', chunk => { output += chunk })
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => { output += chunk; const match = output.match(/listening on (\d+)/); if (match) resolve(match[1]) })
    child.on('exit', () => reject(new Error(output)))
  })
  const scan = (body, token = TOKEN) => fetch(`http://127.0.0.1:${port}/scan`, { method: 'POST', body, headers: token ? { Authorization: `Bearer ${token}` } : {} })
  return { state, clamd, scan, health: () => fetch(`http://127.0.0.1:${port}/health`), output: () => output }
}

test('the scanner service passes on what ClamAV says, and never guesses "clean"', async t => {
  const { state, clamd, scan, health, output } = await start(t)
  assert.deepEqual(await (await health()).json(), { ready: true })
  assert.deepEqual(await (await scan('a clean file')).json(), { status: 'clean' })
  assert.equal(state.bodies[0].toString(), 'a clean file')
  assert.deepEqual(await (await scan('has a VIRUS in it')).json(), { status: 'infected' })
  for (const answer of ['INSTREAM size limit exceeded. ERROR', '', 'stream: OK or something', 'stream: Can\'t allocate memory ERROR']) {
    state.answer = () => answer
    assert.equal((await scan('file')).status, 503, answer)
  }
  assert.doesNotMatch(output(), /a clean file|has a VIRUS/)

  await new Promise(resolve => clamd.close(resolve))
  assert.equal((await scan('file')).status, 503)
  assert.equal((await health()).status, 503)
})

test('the scanner service needs the token and refuses oversized or empty files', async t => {
  const { state, scan } = await start(t)
  assert.equal((await scan('file', null)).status, 401)
  assert.equal((await scan('file', 'y'.repeat(40))).status, 401)
  assert.equal((await scan('')).status, 400)
  const refused = await scan(Buffer.alloc(10 * 1024 * 1024 + 1)).then(response => response.status, () => 'closed')
  assert.ok(refused === 413 || refused === 'closed')
  assert.equal(state.bodies.length, 0)
  assert.deepEqual(await (await scan(Buffer.alloc(10 * 1024 * 1024))).json(), { status: 'clean' })
})
