const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const mod = { exports: {} }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/chat-reaction-names.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { module: mod, exports: mod.exports })
const { reactionNames } = mod.exports
const names = new Map([['a', 'Ada Obi'], ['b', 'Bola Ade'], ['c', 'Chidi Eze']])

test('an emoji names the people who chose it, with the reader first as You', () => {
  assert.equal(reactionNames(['a'], names, 'me'), 'Ada Obi')
  assert.equal(reactionNames(['b', 'a'], names, 'me'), 'Ada Obi and Bola Ade')
  assert.equal(reactionNames(['c', 'me', 'a'], names, 'me'), 'You, Ada Obi and Chidi Eze')
  assert.equal(reactionNames(['me'], names, 'me'), 'You')
})

test('people who left the room, and long lists, are counted rather than dropped', () => {
  assert.equal(reactionNames(['a', 'gone'], names, 'me'), 'Ada Obi and 1 other')
  assert.equal(reactionNames(['gone', 'gone2'], names, 'me'), '2 officers')
  assert.equal(reactionNames(['gone'], names, null), '1 officer')
  const many = new Map(Array.from({ length: 12 }, (_, i) => [`u${i}`, `Officer ${String(i).padStart(2, '0')}`]))
  assert.equal(reactionNames([...many.keys()], many, 'me'), `${[...many.values()].slice(0, 8).join(', ')} and 4 others`)
})

test('names show on hover, on focus and on press and hold, from members the chat already has', () => {
  const bubble = fs.readFileSync('components/chat/MessageBubble.tsx', 'utf8')
  assert.match(bubble, /const who = reactionNames\(r\.userIds, memberNames, currentUserId\)/)
  assert.match(bubble, /group-hover\/react:block group-focus-within\/react:block/)
  assert.match(bubble, /event\.pointerType !== 'touch'/)
  assert.match(bubble, /if \(heldJustNow\.current\) \{ heldJustNow\.current = false; return \}/, 'a hold does not also toggle the reaction')
  const system = fs.readFileSync('components/chat/ChatSystem.tsx', 'utf8')
  assert.match(system, /const memberNames = useMemo\(\(\) => new Map\(chat\.members/)
  assert.doesNotMatch(fs.readFileSync('lib/chat-reaction-names.ts', 'utf8'), /supabase|fetch\(|\.rpc\(/)
})
