const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/chat-links.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { module: mod, exports: mod.exports, require, URL })
const { splitChatLinks } = mod.exports
const split = text => JSON.parse(JSON.stringify(splitChatLinks(text)))
const links = text => split(text).filter(s => s.type === 'link').map(s => s.href)

test('a pasted meeting invitation gets a tappable link and keeps every other character', () => {
  const invite = 'TCNP Prayer Meeting \nMonday, December 14 · 8:00 – 9:00pm\nTime zone: West Africa Time - Lagos\nGoogle Meet joining info\nVideo call link: https://meet.google.com/usm-igdo-cct'
  const parts = split(invite)
  assert.deepEqual(parts[parts.length - 1], { type: 'link', text: 'https://meet.google.com/usm-igdo-cct', href: 'https://meet.google.com/usm-igdo-cct' })
  assert.equal(parts.map(p => p.text).join(''), invite)
  assert.equal(parts.length, 2)
})

test('zoom links with a query, and www addresses, become links', () => {
  assert.deepEqual(links('Join https://us02web.zoom.us/j/8123456789?pwd=AbC.1 now'), ['https://us02web.zoom.us/j/8123456789?pwd=AbC.1'])
  assert.deepEqual(links('see www.example.org/page'), ['https://www.example.org/page'])
  assert.deepEqual(links('two: http://a.example/x and https://b.example/y'), ['http://a.example/x', 'https://b.example/y'])
})

test('punctuation that ends the sentence is not part of the address', () => {
  assert.deepEqual(split('Go to https://example.com/a.'), [{ type: 'text', text: 'Go to ' }, { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a' }, { type: 'text', text: '.' }])
  assert.deepEqual(links('(see https://example.com/a)'), ['https://example.com/a'])
  assert.deepEqual(links('https://en.wikipedia.org/wiki/Lagos_(state), yes'), ['https://en.wikipedia.org/wiki/Lagos_(state)'])
  assert.deepEqual(links('Is it https://example.com/a?!'), ['https://example.com/a'])
})

test('only web addresses become links', () => {
  for (const text of ['javascript:alert(1)', 'mail me at ada@www.example.com', 'data:text/html,hi', 'file:///etc/passwd', 'https://', 'www.', 'no links here @Ada Obi', 'xhttps://example.com']) {
    assert.deepEqual(links(text), [], text)
    assert.equal(split(text).map(p => p.text).join(''), text)
  }
})

test('links next to each other, on new lines and after brackets are all found', () => {
  assert.deepEqual(links('https://a.example/x\nhttps://b.example/y'), ['https://a.example/x', 'https://b.example/y'])
  assert.deepEqual(links('https://a.example/x https://b.example/y'), ['https://a.example/x', 'https://b.example/y'])
  assert.deepEqual(links('<https://a.example/x>(www.b.example)'), ['https://a.example/x', 'https://www.b.example/'])
  const text = 'a https://a.example/x, b'
  assert.equal(split(text).map(p => p.text).join(''), text)
})

test('a mention inside an address stays part of the link, and mentions outside it still render', () => {
  const parts = split('@Ada see https://example.com/@team/page thanks')
  assert.deepEqual(parts.map(p => p.type), ['text', 'link', 'text'])
  assert.equal(parts[1].text, 'https://example.com/@team/page')
})

test('the bubble opens links in a new tab without toggling the message actions', () => {
  const bubble = fs.readFileSync('components/chat/MessageBubble.tsx', 'utf8')
  assert.match(bubble, /splitChatLinks\(content\)\.map/)
  assert.match(bubble, /target="_blank"\s+rel="noopener noreferrer"/)
  assert.match(bubble, /onClick=\{event => event\.stopPropagation\(\)\}/)
  assert.match(bubble, /href=\{segment\.href\}/)
})
