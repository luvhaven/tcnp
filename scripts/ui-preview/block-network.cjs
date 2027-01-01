// Preloaded into the preview dev server (NODE_OPTIONS=--require). Any socket to
// a host other than this computer is refused, so no server route can reach a
// real service even if a variable were set by mistake.
const net = require('node:net')
const LOCAL = /^(localhost|127(?:\.\d+){3}|::1|\[::1\]|::ffff:127(?:\.\d+){3}|0\.0\.0\.0|::)$/i
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  const options = typeof first === 'object' && first !== null ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined }
  const isPipe = options.path || (typeof first === 'string' && Number.isNaN(Number(first)))
  if (!isPipe && options.host && !LOCAL.test(options.host)) {
    console.warn(`[ui-preview] blocked a connection to ${options.host}`)
    process.nextTick(() => this.destroy(Object.assign(new Error(`Preview blocked ${options.host}`), { code: 'ECONNREFUSED' })))
    return this
  }
  return connect.apply(this, args)
}
