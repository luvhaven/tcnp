const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
let PGlite
try { ({ PGlite } = require(process.env.CHAT_POSTGRES_RUNTIME || path.resolve('.next/chat-sql-qa/node_modules/@electric-sql/pglite'))) } catch {}

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const MIGRATION = 'supabase/migrations/20261220150000_chat_feed_hint_carries_message.sql'
const BEFORE = 'supabase/migrations/20261203160000_chat_feed_hints.sql'
const uuid = n => `53000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const functionOf = sql => {
  const from = sql.indexOf('CREATE OR REPLACE FUNCTION public.broadcast_chat_message_hint()')
  return sql.slice(from, sql.indexOf('$$;', from) + 3)
}

test('PostgreSQL: a saved or edited message travels with its hint; restricted and deleted ones do not', { skip: !PGlite }, async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA realtime;
    CREATE TABLE realtime.sent(n serial, payload jsonb, event text, topic text, private boolean);
    CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      IF payload->>'message_id' = '${uuid(99)}' THEN RAISE EXCEPTION 'realtime is down'; END IF;
      INSERT INTO realtime.sent(payload, event, topic, private) VALUES (payload, event, topic, private);
    END $$;
    CREATE TABLE public.users(id uuid PRIMARY KEY);
    CREATE TABLE public.programs(id uuid PRIMARY KEY);
    CREATE TABLE public.papas(id uuid PRIMARY KEY);
    CREATE TABLE public.chat_messages(
      id uuid PRIMARY KEY, sender_id uuid, team text, program_id uuid, papa_id uuid, content text,
      is_private boolean DEFAULT false, mentions jsonb DEFAULT '[]', read_by jsonb DEFAULT '[]', attachments jsonb,
      is_archived boolean DEFAULT false, deleted_at timestamptz, edited_at timestamptz, reply_to_id uuid,
      created_at timestamptz DEFAULT now(), updated_at timestamptz);
    INSERT INTO public.users VALUES ('${uuid(1)}');
    INSERT INTO public.programs VALUES ('${uuid(40)}');
  `)
  await db.exec(functionOf(read(BEFORE)))
  await db.exec(`CREATE TRIGGER chat_messages_broadcast_hint AFTER INSERT OR UPDATE OR DELETE ON public.chat_messages
    FOR EACH ROW EXECUTE FUNCTION public.broadcast_chat_message_hint();`)
  const sent = async () => {
    const rows = (await db.query('SELECT payload, event, topic, private FROM realtime.sent ORDER BY n')).rows
    await db.exec('DELETE FROM realtime.sent')
    return rows
  }

  await t.test('before the change a hint holds the id and the kind of change only', async () => {
    await db.exec(`INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES ('${uuid(10)}','${uuid(1)}','oscar:alpha','words')`)
    const [hint] = await sent()
    assert.deepEqual(Object.keys(hint.payload).sort(), ['message_id', 'op'])
  })

  await db.exec(read(MIGRATION))
  await db.exec(read(MIGRATION)) // repeatable
  assert.equal(Number((await db.query(`SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'chat_messages_broadcast_hint'`)).rows[0].n), 1)

  await t.test('a new message is sent to the room whole, on the same private topic', async () => {
    await db.exec(`INSERT INTO public.chat_messages(id,sender_id,team,content,mentions,read_by,attachments)
      VALUES ('${uuid(11)}','${uuid(1)}','oscar:alpha','Good evening @all','["${uuid(2)}"]','["${uuid(3)}"]','[{"type":"image","path":"a/b.jpg"}]')`)
    const [hint, ...rest] = await sent()
    assert.equal(rest.length, 0)
    assert.equal(hint.topic, 'chat-feed:oscar:alpha')
    assert.equal(hint.event, 'message')
    assert.equal(hint.private, true)
    assert.equal(hint.payload.op, 'INSERT')
    assert.equal(hint.payload.message_id, uuid(11))
    const row = hint.payload.row
    assert.equal(row.id, uuid(11))
    assert.equal(row.sender_id, uuid(1))
    assert.equal(row.content, 'Good evening @all')
    assert.equal(row.team, 'oscar:alpha')
    assert.deepEqual(row.mentions, [uuid(2)])
    assert.deepEqual(row.attachments, [{ type: 'image', path: 'a/b.jpg' }])
    assert.equal(row.is_private, false)
    assert.ok(row.created_at)
    // Receipts are not part of it.
    assert.equal('read_by' in row, false)
  })

  await t.test('every kind of room gets it', async () => {
    await db.exec(`INSERT INTO public.chat_messages(id,sender_id,team,program_id,content) VALUES
      ('${uuid(12)}','${uuid(1)}','strength',NULL,'team'),
      ('${uuid(13)}','${uuid(1)}',NULL,'${uuid(40)}','programme')`)
    const hints = await sent()
    assert.deepEqual(hints.map(hint => `${hint.topic} ${hint.payload.row.content}`), ['chat-feed:team:strength team', `chat-feed:program:${uuid(40)} programme`])
  })

  await t.test('an edit carries the new words; a deletion carries the id only', async () => {
    await db.exec(`UPDATE public.chat_messages SET content = 'edited', edited_at = now() WHERE id = '${uuid(11)}'`)
    const [edit] = await sent()
    assert.equal(edit.payload.op, 'UPDATE')
    assert.equal(edit.payload.row.content, 'edited')
    await db.exec(`DELETE FROM public.chat_messages WHERE id = '${uuid(11)}'`)
    const [gone] = await sent()
    assert.deepEqual(Object.keys(gone.payload).sort(), ['message_id', 'op'])
    assert.equal(gone.payload.op, 'DELETE')
  })

  await t.test('a restricted message is still never sent to the room, in any form', async () => {
    await db.exec(`INSERT INTO public.chat_messages(id,sender_id,team,content,is_private,mentions)
      VALUES ('${uuid(14)}','${uuid(1)}','oscar:alpha','for two people only',true,'["${uuid(2)}"]')`)
    await db.exec(`UPDATE public.chat_messages SET content = 'still for two' WHERE id = '${uuid(14)}'`)
    assert.deepEqual(await sent(), [])
  })

  await t.test('receipts and archiving still send nothing', async () => {
    await db.exec(`UPDATE public.chat_messages SET read_by = '["${uuid(5)}"]', updated_at = now() WHERE id = '${uuid(12)}'`)
    await db.exec(`UPDATE public.chat_messages SET is_archived = true WHERE id = '${uuid(13)}'`)
    assert.deepEqual(await sent(), [])
  })

  await t.test('an unusually large row is left for the app to read', async () => {
    await db.exec(`INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES ('${uuid(15)}','${uuid(1)}','oscar:alpha',repeat('x', 20000))`)
    const [hint] = await sent()
    assert.deepEqual(Object.keys(hint.payload).sort(), ['message_id', 'op'])
    // An ordinary full-length message (4,000 characters) does travel.
    await db.exec(`INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES ('${uuid(16)}','${uuid(1)}','oscar:alpha',repeat('y', 4000))`)
    assert.equal((await sent())[0].payload.row.content.length, 4000)
  })

  await t.test('a hint that cannot be sent never stops the message being saved', async () => {
    await db.exec(`INSERT INTO public.chat_messages(id,sender_id,team,content) VALUES ('${uuid(99)}','${uuid(1)}','oscar:alpha','sent while realtime failed')`)
    assert.equal(Number((await db.query(`SELECT count(*) AS n FROM public.chat_messages WHERE id = '${uuid(99)}'`)).rows[0].n), 1)
    assert.deepEqual(await sent(), [])
  })

  await t.test('apps still cannot run the function themselves', async () => {
    const acl = (await db.query(`SELECT has_function_privilege('authenticated','public.broadcast_chat_message_hint()','execute') AS member,
      has_function_privilege('anon','public.broadcast_chat_message_hint()','execute') AS anon`)).rows[0]
    assert.deepEqual(acl, { member: false, anon: false })
  })
})

test('the migration restates one function and changes only what the hint carries', () => {
  const sql = read(MIGRATION)
  const code = sql.replace(/--.*$/gm, '')
  assert.match(code, /SET LOCAL lock_timeout = '5s'/)
  assert.equal((code.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1)
  assert.doesNotMatch(code, /DROP |ALTER |CREATE TRIGGER|CREATE POLICY|CREATE INDEX|UPDATE public|DELETE FROM|INSERT INTO/)
  assert.match(code, /REVOKE ALL ON FUNCTION public\.broadcast_chat_message_hint\(\) FROM PUBLIC, anon, authenticated;/)
  // Word for word the function the database runs today, apart from the additions.
  const stripped = functionOf(sql)
    .replace('  hint jsonb;\n  saved jsonb;\n', '')
    .replace(/  hint := jsonb_build_object\('message_id', message\.id, 'op', TG_OP\);\n[\s\S]*?  END IF;\n\n(?=  -- A hint that cannot be sent)/, '')
    .replace('      hint,\n', "      jsonb_build_object('message_id', message.id, 'op', TG_OP),\n")
  assert.equal(stripped, functionOf(read(BEFORE)))
})

function feedHarness() {
  const joined = []
  const client = {
    channel(name, options) {
      const channel = { name, options, deliver: null,
        on(_type, _filter, fn) { channel.deliver = fn; return channel },
        subscribe() { joined.push(channel); return channel } }
      return channel
    },
    removeChannel: async () => {},
  }
  const mod = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read('lib/realtime/chat-feed.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports: mod.exports, module: mod, console, Map, Set, Promise, Array, require: name => name === '@/lib/supabase/client' ? { createClient: () => client } : require(name) })
  return { listenForChatFeed: mod.exports.listenForChatFeed, joined }
}

test('the room feed passes on the message only when it is the hinted one', async () => {
  const { listenForChatFeed, joined } = feedHarness()
  const hints = []
  listenForChatFeed('oscar:alpha', hint => hints.push(hint))
  await new Promise(resolve => setTimeout(resolve, 0))
  const id = uuid(1), other = uuid(2)
  const row = { id, sender_id: uuid(7), content: 'hello', team: 'oscar:alpha' }
  joined[0].deliver({ payload: { message_id: id, op: 'INSERT', row } })
  assert.equal(hints[0].row.content, 'hello')
  // An older database: no row, and the room reads the message as before.
  joined[0].deliver({ payload: { message_id: id, op: 'INSERT' } })
  assert.equal('row' in hints[1], false)
  // A row that is not the hinted message, has no sender, is not an object, or comes with a deletion is dropped.
  for (const payload of [
    { message_id: id, op: 'INSERT', row: { ...row, id: other } },
    { message_id: id, op: 'UPDATE', row: { id, content: 'no sender' } },
    { message_id: id, op: 'INSERT', row: 'text' },
    { message_id: id, op: 'INSERT', row: [row] },
    { message_id: id, op: 'INSERT', row: null },
    { message_id: id, op: 'DELETE', row },
  ]) joined[0].deliver({ payload })
  assert.equal(hints.length, 8)
  assert.deepEqual(hints.slice(2).map(hint => 'row' in hint), [false, false, false, false, false, false])
})

test('the room shows a carried message at once and falls back to reading it', () => {
  const hook = read('hooks/useChatConversation.ts')
  const listener = hook.slice(hook.indexOf('const stopFeed = listenForChatFeed('), hook.indexOf('const stopInserts = listenForChatInserts('))
  // Own sends and messages already shown are skipped first; then the carried row; then the read.
  const skip = listener.indexOf("hint.op === 'INSERT' && messagesRef.current.some(message => message.id === hint.messageId)")
  const carried = listener.indexOf('if (hint.row && hint.row.is_private !== true && matchesConversation(hint.row as any, scope) && showRow(hint.row)) return')
  const fallback = listener.indexOf('hinted.add(hint.messageId)')
  assert.ok(skip > 0 && carried > skip && fallback > carried)
  // showRow refuses removed messages and unknown senders, which are then read under row-level security.
  assert.match(hook, /if \(!sender \|\| row\.is_archived \|\| row\.deleted_at\) return false/)
  // The slower shared listener and the once-a-minute check are still there as a safety net.
  assert.match(hook, /const stopInserts = listenForChatInserts\(me\.id, \{/)
  assert.match(hook, /window\.setInterval\(\(\) => \{ void reconcileVisibleHistory\(\) \}, 60_000\)/)
})
