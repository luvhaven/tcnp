// Mentions: only officers who were really mentioned look mentioned, and a name
// typed without choosing it from the list is noticed before sending.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/chat-mention-text.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: mod, exports: mod.exports })
const { splitMentions, unpickedMention, plainName, withMention } = mod.exports
const parts = (text, names = []) => Array.from(splitMentions(text, names), part => `${part.type}:${part.text}`)
const members = [{ full_name: 'John Obi' }, { full_name: 'Adé Nwosu-Eze' }, { full_name: null }]
const plain = value => value && { ...value }

test('a typed "@John" nobody picked is plain text; a picked name is a mention', () => {
  assert.deepEqual(parts('@John please come'), ['text:@John please come'])
  assert.deepEqual(parts('@John Obi please come', ['John Obi']), ['mention:@John Obi', 'text: please come'])
  assert.deepEqual(parts('ask @@John Obi, now', ['John Obi']), ['text:ask ', 'restricted:@@John Obi', 'text:, now'])
})

test('accents, hyphens and a longer name are matched whole', () => {
  assert.deepEqual(parts('@Adé Nwosu-Eze!', ['Adé Nwosu-Eze']), ['mention:@Adé Nwosu-Eze', 'text:!'])
  assert.deepEqual(parts('@Ada Obi and @Ada', ['Ada', 'Ada Obi']), ['mention:@Ada Obi', 'text: and ', 'mention:@Ada'])
  assert.deepEqual(parts('@Adaeze', ['Ada']), ['text:@Adaeze'])
  assert.deepEqual(parts('mail ada@all.com', ['all.com']), ['text:mail ada@all.com'])
  assert.deepEqual(parts('@Mr. (A) said', ['Mr. (A)']), ['mention:@Mr. (A)', 'text: said'], 'signs in a name are taken literally')
})

test('nothing is lost or repeated', () => {
  const text = 'Hi @all\n@John Obi @@John Obi @nobody'
  assert.equal(Array.from(splitMentions(text, ['John Obi']), part => part.text).join(''), text)
})

test('a name typed but not picked is found, with where it ends', () => {
  assert.deepEqual(plain(unpickedMention('Please @John come', [], members)), { word: 'John', end: 12 })
  assert.deepEqual(plain(unpickedMention("@john's car", [], members)), { word: 'john', end: 5 })
  assert.deepEqual(plain(unpickedMention('@ade', [], members)), { word: 'ade', end: 4 }, 'accents need not be typed')
  assert.equal(plainName('Adé'), 'ade')
})

test('picked names, @all, @@, addresses and unknown names are left alone', () => {
  assert.equal(unpickedMention('@John Obi come', ['John Obi'], members), null)
  for (const text of ['@all muster', '@@John', 'me@John.com', '@nobody', 'no mention', '@J']) assert.equal(unpickedMention(text, [], members), null, text)
  assert.equal(unpickedMention('@John Obi and @ade', ['John Obi'], members).word, 'ade', 'a second name is still noticed')
})

// Opening the chat on a person from "Online now".
const ada = { id: 'ada', name: 'Ada Obi' }
const seeded = (draft, mentions = []) => { const next = withMention(draft, mentions, ada); return { draft: next.draft, mentions: Array.from(next.mentions, item => ({ ...item })) } }

test('an officer picked from Online now is mentioned in an empty box, ready to type after', () => {
  assert.deepEqual(seeded(''), { draft: '@Ada Obi ', mentions: [{ id: 'ada', name: 'Ada Obi', restricted: false }] })
})

test('a saved draft is kept, and the mention goes after it', () => {
  assert.equal(seeded('Car is ready').draft, 'Car is ready @Ada Obi ')
  assert.equal(seeded('Car is ready\n').draft, 'Car is ready\n@Ada Obi ')
  const kept = seeded('@John Obi wait', [{ id: 'john', name: 'John Obi', restricted: false }])
  assert.deepEqual(kept.mentions.map(item => item.id), ['john', 'ada'])
})

test('somebody already mentioned in the box is not mentioned twice', () => {
  const picked = [{ id: 'ada', name: 'Ada Obi', restricted: false }]
  assert.deepEqual(seeded('@Ada Obi are you there', picked), { draft: '@Ada Obi are you there', mentions: picked })
  // Typed but never picked from the list: now it counts.
  assert.deepEqual(seeded('@Ada Obi are you there'), { draft: '@Ada Obi are you there', mentions: picked })
  // A longer name that only starts the same is somebody else.
  assert.equal(seeded('@Ada Obika hello').draft, '@Ada Obika hello @Ada Obi ')
})

test('a restricted draft stays restricted', () => {
  const restricted = [{ id: 'ada', name: 'Ada Obi', restricted: true }]
  assert.deepEqual(seeded('@@Ada Obi private', restricted), { draft: '@@Ada Obi private', mentions: restricted })
  assert.deepEqual(seeded('@@Ada Obi private'), { draft: '@@Ada Obi private', mentions: restricted })
  // Left over from a name since deleted: the new mention is an ordinary one.
  assert.deepEqual(seeded('hello', restricted), { draft: 'hello @Ada Obi ', mentions: [{ id: 'ada', name: 'Ada Obi', restricted: false }] })
})
