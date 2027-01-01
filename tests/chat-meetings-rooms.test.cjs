// Room lists and room members: the Oscar check is shared by requests that
// arrive together, and removing somebody asks first.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports, globals = {}) {
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { module: mod, exports: mod.exports, console, ...globals, require: name => name in imports ? imports[name] : require(name) })
  return mod.exports
}
const nodes = element => !element || typeof element !== 'object' ? [] : Array.isArray(element) ? element.flatMap(nodes) : [element, ...nodes(element.props?.children)]

test('two requests just after a server start share one Oscar check and get the same answer', async () => {
  const { oscarChatSupported } = load('lib/chat-oscar-rooms.ts', { '@/lib/unit-access': {}, '@/lib/chat-access': {} })
  let calls = 0, answer
  const db = { rpc: () => { calls += 1; return new Promise(resolve => { answer = resolve }) } }
  const both = [oscarChatSupported(db), oscarChatSupported(db)]
  answer({ error: null })
  assert.deepEqual(await Promise.all(both), [true, true])
  assert.equal(await oscarChatSupported(db), true)
  assert.equal(calls, 1)
})

test('"not supported yet" is still remembered for a while', async () => {
  const { oscarChatSupported } = load('lib/chat-oscar-rooms.ts', { '@/lib/unit-access': {}, '@/lib/chat-access': {} })
  let calls = 0
  const db = { rpc: async () => { calls += 1; return { error: { code: 'PGRST202' } } } }
  assert.equal(await oscarChatSupported(db), false)
  assert.equal(await oscarChatSupported(db), false)
  assert.equal(calls, 1)
})

function panel(agree, query = {}) {
  const requests = [], questions = [], slots = []
  let cursor = 0
  const ui = new Proxy({}, { get: (_target, name) => String(name) })
  class ChatRoomError extends Error { constructor(message, status) { super(message); this.status = status } }
  const data = { canManageMembers: true, canRemoveAutomatic: true, candidates: [], members: [{ id: 'u1', full_name: 'Ada Obi', role: 'tango_oscar', accessType: 'member' }] }
  const { ChatMembersPanel } = load('components/chat/ChatMembersPanel.tsx', {
    react: { useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value }] } },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries: async () => {} }), useQuery: () => ({ data, isPending: false, isError: false, refetch() {}, ...query, ...(query.status ? { error: new ChatRoomError('No', query.status) } : {}) }) },
    'lucide-react': ui, sonner: { toast: { success() {}, error() {} } },
    '@/lib/chat-conversation': { conversationKey: () => 'program:one' },
    '@/hooks/useChatConversation': { ChatRoomError, getChatRoomMembers() {} },
    '@/hooks/useCurrentUser': { useCurrentUser: () => ({ data: { id: 'me' } }) },
    '@/components/providers/ConfirmProvider': { useConfirm: () => async question => { questions.push(question); return agree } },
    '@/lib/utils': { privilegedAccessLabel: () => null },
    '@/components/ui/avatar': ui, '@/components/ui/button': ui, '@/components/ui/badge': ui, '@/components/ui/dialog': ui, '@/components/ui/tabs': ui,
    '@/components/route/HoodTabs': ui, '@/components/route/PageParts': ui,
  }, { fetch: async (url, init) => { requests.push(init.method); return { ok: true, json: async () => ({}) } } })
  const render = () => { cursor = 0; return nodes(ChatMembersPanel({ room: { kind: 'program', label: 'Convention', programId: 'one', papaId: null, team: null }, open: true, onOpenChange() {} })) }
  return { requests, questions, render, remove: () => render().find(node => node.props?.['aria-label'] === 'Remove Ada Obi from this chat') }
}
const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() }

test('removing a member asks first, names them, and does nothing on Cancel', async () => {
  const app = panel(false)
  assert.equal(app.remove().props.children, 'Remove', 'a word, not an X that reads as close')
  app.remove().props.onClick()
  await settle()
  assert.match(app.questions[0].message, /Ada Obi will stop seeing the messages in Convention/)
  assert.deepEqual(app.requests, [])
  const agreed = panel(true)
  agreed.remove().props.onClick()
  await settle()
  assert.deepEqual(agreed.requests, ['DELETE'])
})

test('a failed refresh keeps the members on screen; a refusal does not', () => {
  assert.ok(panel(true, { isError: true, error: new Error('Failed to fetch') }).remove())
  const refused = panel(true, { isError: true, status: 403 })
  assert.equal(refused.remove(), undefined)
  assert.ok(refused.render().find(node => node.props?.role === 'alert'))
})
