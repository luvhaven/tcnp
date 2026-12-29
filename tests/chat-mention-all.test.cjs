const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(read('lib/chat-mention-all.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: mod.exports, module: mod, Set })
const { ALL_MENTION_ID, mentionsEveryone, everyoneOptionMatches, mentionedIds } = mod.exports

test('@all is recognised as its own word, picked or typed', () => {
  for (const text of ['@all', '@all please report', 'Good morning @all', 'Briefing at 5, @all.', '@ALL muster now', 'hello\n@all']) {
    assert.equal(mentionsEveryone(text), true, text)
  }
  // A name, an email address, a restricted mention and plain words are not @all.
  for (const text of ['@allison is here', 'mail me@all.com', '@@all', 'all of you', 'call@all', '', null]) {
    assert.equal(mentionsEveryone(text), false, String(text))
  }
})

test('the picker offers @all first while it could still be what is being typed', () => {
  for (const query of ['', 'a', 'al', 'all', 'ALL', 'e', 'every', 'everyone']) assert.equal(everyoneOptionMatches(query), true, query)
  for (const query of ['ad', 'alle', 'bola', 'everyone else']) assert.equal(everyoneOptionMatches(query), false, query)
})

test('a message with @all is stored with every other room member mentioned', () => {
  const memberIds = ['me', 'ada', 'bola', 'chidi']
  assert.deepEqual([...mentionedIds({ picked: [ALL_MENTION_ID], everyone: true, memberIds, senderId: 'me' })], ['ada', 'bola', 'chidi'])
  // Typed without picking, and together with a name: nobody is listed twice.
  assert.deepEqual([...mentionedIds({ picked: ['bola'], everyone: true, memberIds, senderId: 'me' })], ['bola', 'ada', 'chidi'])
  // Without @all, only the people picked; the picker's own row is never stored.
  assert.deepEqual([...mentionedIds({ picked: ['ada', ALL_MENTION_ID], everyone: false, memberIds, senderId: 'me' })], ['ada'])
  assert.deepEqual([...mentionedIds({ picked: [], everyone: false, memberIds, senderId: 'me' })], [])
})

test('the composer offers @all, explains it, and keeps it out of restricted messages', () => {
  const composer = read('components/chat/ChatSystem.tsx')
  // Offered for "@", never for "@@", and only when there is somebody else in the room.
  assert.match(composer, /const everyone = !restrictedToken && others\.length > 0 && everyoneOptionMatches\(mentionQuery\)/)
  assert.match(composer, /Mention everyone in this chat \(\{othersInRoom\}\)/)
  assert.match(read('components/chat/ChatWorkspace.tsx'), /or @all to alert everyone in the room/)
  assert.match(composer, /Everyone in this chat will be mentioned/)
  assert.match(composer, /if \(everyone && activeMentions\.some\(mention => mention\.restricted\)\) \{\n\s+toast\.error\('A restricted message is only for the people named with @@\./)
  // The stored list is built from the room's members at the moment of sending.
  assert.match(composer, /mentions: mentionedIds\(\{ picked: activeMentions\.map\(item => item\.id\), everyone, memberIds: chat\.members\.map\(member => member\.id\), senderId: chat\.me\?\.id \}\)/)
})

test('the existing send path and alert route carry it, within a bound', () => {
  // The send still keeps only current room members, and never the sender.
  const hook = read('hooks/useChatConversation.ts')
  assert.match(hook, /const mentions = \[\.\.\.new Set\(draft\.mentions\)\]\.filter\(id => memberIds\.has\(id\) && id !== me\.id\)/)
  // The alert route still checks room membership for every recipient, and is capped.
  const route = read('app/api/chat/mention-notifications/route.ts')
  assert.match(route, /const MAX_RECIPIENTS = 200\n/)
  assert.match(route, /\.slice\(0, MAX_RECIPIENTS\)/)
  assert.match(route, /const recipients = candidates\.filter\(recipient => permitted\.has\(recipient\.id\)\)/)
})

test('"@all" is shown as one mention, without swallowing the next word', () => {
  // The bubble cuts its text with lib/chat-mention-text, given the names really mentioned.
  assert.match(read('components/chat/MessageBubble.tsx'), /splitMentions\(content, mentioned\)/)
  const text = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read('lib/chat-mention-text.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports: text.exports, module: text })
  const parts = (content, names = []) => Array.from(text.exports.splitMentions(content, names), part => part.text)
  assert.deepEqual(parts('@all please report'), ['@all', ' please report'])
  assert.deepEqual(parts('Morning @All.'), ['Morning ', '@All', '.'])
  // Names still work as before.
  assert.deepEqual(parts('thanks @Ada Obi and @@Bola Ade', ['Ada Obi', 'Bola Ade']), ['thanks ', '@Ada Obi', ' and ', '@@Bola Ade'])
  assert.deepEqual(parts('@Allison Smith', ['Allison Smith']), ['@Allison Smith'])
})
