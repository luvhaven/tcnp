// Using a Papa again on another programme (lib/papa-reuse.ts): who counts as
// the same person, what comes with him, and that nothing old is touched.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function compile(file, imports = {}, globals = {}) {
  const mod = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: name => imports[name] || require(name), console, Promise, crypto: globalThis.crypto, ...globals })
  return mod.exports
}
const plain = value => JSON.parse(JSON.stringify(value))
const privacy = compile('lib/papa-privacy.ts', { '@/lib/unit-access': compile('lib/unit-access.ts') })
const ministers = compile('lib/music-ministers.ts', { '@/lib/papa-privacy': privacy })
const reuse = compile('lib/papa-reuse.ts', { '@/lib/papa-privacy': privacy, '@/lib/music-ministers': ministers })

const papa = (id, full_name, rest = {}) => ({ id, full_name, title: 'Bishop', phone: '', email: '', program_id: null, created_at: '2026-01-01', ...rest })

test('a person on several programmes is offered once, with his newest record first', () => {
  const people = reuse.knownPapas([
    papa('a', 'José Díaz', { created_at: '2025-01-01', program_id: 'p1', phone: '+234 803 123 4567' }),
    papa('b', 'jose  diaz', { created_at: '2026-01-01', program_id: 'p2', phone: '0803 123 4567' }),
    papa('c', 'Jose Diaz', { created_at: '2024-01-01', program_id: 'p0' }),
    papa('d', 'Grace Okafor'),
  ])
  assert.deepEqual(plain(people.map(p => [p.key, p.records.map(r => r.id)])), [['d', ['d']], ['b', ['b', 'a', 'c']]])
})

test('two people with one name stay two people, and both can be reached', () => {
  const people = reuse.knownPapas([
    papa('a', 'John Smith', { phone: '08031234567' }),
    papa('b', 'John Smith', { phone: '08099999999' }),
    papa('c', 'John Smith', { phone: '08011111111', email: 'JOHN@x.org', created_at: '2025-01-01' }),
    papa('e', 'John Smith', { phone: '08022222222', email: 'john@x.org ', created_at: '2024-01-01' }),
  ])
  assert.deepEqual(plain(people.map(p => p.records.map(r => r.id)).sort()), [['a'], ['b'], ['c', 'e']], 'a new phone with the same email is the same man')
  assert.equal(reuse.isAmong(people.find(p => p.key === 'a'), [papa('z', 'John Smith', { phone: '08099999999' })]), false)
  assert.equal(reuse.isAmong(people.find(p => p.key === 'a'), [papa('z', 'john smith')]), true, 'no phone to tell them apart: treated as already there')
  // Names with nothing to compare never merge.
  assert.equal(reuse.knownPapas([papa('x', '---'), papa('y', '***')]).length, 2)
})

test('he is found by name in any order, phone, and past programme', () => {
  const [person] = reuse.knownPapas([papa('a', 'Grace Okafor', { phone: '+234 803 123 4567', program_id: 'p1', nationality: 'Nigerian' })])
  const find = text => reuse.matchesKnownPapa(person, text, id => ({ p1: 'Easter Retreat 2025' })[id])
  for (const text of ['', 'okafor grace', 'GRÁCE', 'bishop oka', 'easter 2025', '0803 123', '8031234567', 'nigerian']) assert.equal(find(text), true, text)
  for (const text of ['Tolu', 'grace tolu', '0999']) assert.equal(find(text), false, text)
})

test('the new row carries the person and leaves the last visit behind', () => {
  const [person] = reuse.knownPapas([
    papa('new', 'Grace Okafor', { created_at: '2026-01-01', program_id: 'p1', phone: '1234567', food_preferences: 'Rice', dietary_restrictions: null, mic_preference: 'Headset',
      flight_number: 'BA75', airline: 'BA', flight_provider: 'x', flight_arrival_time: 'then', flight_departure_time: 'then', arrival_city: 'Lagos', arrival_country: 'UK',
      speaking_schedule: [{ topic: 'Old' }], additional_notes: 'Room 4 last time', entourage_count: 2, personal_assistants: [{ name: 'Ada' }], needs_clicker: true }),
    papa('old', 'Grace Okafor', { created_at: '2025-01-01', short_bio: 'A bio', profile_photo_url: 'photo', dietary_restrictions: 'No nuts' }),
  ])
  const row = plain(reuse.papaRowForProgramme(person, 'p9'))
  assert.equal(row.program_id, 'p9')
  assert.deepEqual([row.full_name, row.phone, row.food_preferences, row.mic_preference, row.entourage_count, row.needs_clicker], ['Grace Okafor', '1234567', 'Rice', 'Headset', 2, true])
  assert.deepEqual(row.personal_assistants, [{ name: 'Ada' }])
  assert.deepEqual([row.short_bio, row.profile_photo_url], ['A bio', 'photo'], 'a blank is filled from an older record')
  assert.equal(row.dietary_restrictions, null, 'a preference that was cleared stays cleared')
  assert.deepEqual(row.speaking_schedule, [])
  for (const key of ['id', 'created_at', 'flight_number', 'airline', 'flight_provider', 'flight_arrival_time', 'flight_departure_time', 'arrival_city', 'arrival_country', 'additional_notes']) {
    assert.equal(key in row, false, `${key} belongs to the last visit`)
  }
  assert.ok(!Object.keys(row).some(key => /passport/.test(key)))
  // Every column the page knows is either carried or left out on purpose.
  const leftOut = ['id', 'created_at', 'arrival_country', 'arrival_city', 'flight_number', 'flight_provider', 'flight_departure_time', 'flight_arrival_time', 'airline', 'additional_notes']
  assert.deepEqual(privacy.PAPA_DIRECTORY_COLUMNS.split(', ').filter(column => !(column in row) && !leftOut.includes(column)), [])
})

/** A papas / papa_private_details stand-in that records every write. */
function database({ papas, passports = [], failPassports = false, hasMark = true }) {
  const writes = []
  const from = table => {
    const call = { filters: [] }
    const run = () => {
      if (!hasMark && (call.columns?.includes('is_music_minister') || call.rows?.some(row => 'is_music_minister' in row))) {
        return { data: null, error: { code: '42703', message: 'is_music_minister does not exist' } }
      }
      if (table === 'papa_private_details') {
        if (failPassports) return { data: null, error: { message: 'down' } }
        if (call.rows) { writes.push({ table, rows: call.rows }); return { data: null, error: null } }
        return { data: passports.filter(row => call.filters.every(([key, ids]) => ids.includes(row[key]))), error: null }
      }
      if (call.rows) { writes.push({ table, rows: call.rows }); papas.push(...call.rows); return { data: [...call.rows].reverse(), error: null } }
      return { data: papas.filter(row => call.filters.every(([key, ids]) => ids.includes(row[key]))), error: null }
    }
    const q = {
      select: columns => { call.columns = columns; return q },
      eq: (key, value) => { call.filters.push([key, [value]]); return q },
      in: (key, values) => { call.filters.push([key, values]); return q },
      insert: rows => { call.rows = rows; return q },
      upsert: rows => { call.rows = rows; return q },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    }
    return q
  }
  return { client: { from }, writes }
}

test('several Papas are added in one insert, each with his own passport, and no old record changes', async () => {
  const records = [papa('g', 'Grace Okafor', { program_id: 'p1' }), papa('t', 'Tolu Bello', { program_id: 'p1', is_music_minister: true }), papa('n', 'Ned Obi')]
  const before = JSON.stringify(records)
  const db = database({ papas: [...records], passports: [
    { papa_id: 'g', passport_number: 'G1', passport_country: 'NG', passport_expiry: '2030-01-01' },
    { papa_id: 't', passport_number: 'T1', passport_country: null, passport_expiry: null },
  ] })
  const result = await reuse.addKnownPapas(db.client, reuse.knownPapas(records), 'p2', { copyPassports: true })
  assert.equal(result.created.length, 3); assert.equal(result.passportError, null)
  assert.equal(db.writes.length, 2, 'one insert, one passport write')
  const [insert, passports] = plain(db.writes)
  const idOf = name => insert.rows.find(row => row.full_name === name).id
  assert.equal(new Set(insert.rows.map(row => row.id)).size, 3)
  assert.ok(insert.rows.every(row => row.program_id === 'p2'))
  assert.deepEqual(insert.rows.map(row => [row.full_name, row.is_music_minister]).sort(), [['Grace Okafor', false], ['Ned Obi', false], ['Tolu Bello', true]])
  assert.deepEqual(passports.rows.map(row => [row.papa_id, row.passport_number]).sort(), [[idOf('Grace Okafor'), 'G1'], [idOf('Tolu Bello'), 'T1']].sort())
  assert.equal(JSON.stringify(records), before)
  // All rows name the same columns, as a bulk insert needs.
  assert.equal(new Set(insert.rows.map(row => Object.keys(row).sort().join())).size, 1)
})

test('someone added by a colleague a moment ago is not added twice', async () => {
  const grace = papa('g', 'Grace Okafor', { program_id: 'p1' })
  const db = database({ papas: [grace, papa('g2', 'Grace Okafor', { program_id: 'p2' })] })
  const result = await reuse.addKnownPapas(db.client, reuse.knownPapas([grace]), 'p2', { copyPassports: true })
  assert.equal(result.created.length, 0); assert.equal(result.skipped.length, 1); assert.equal(db.writes.length, 0)
})

test('a passport that cannot be copied never undoes or repeats the add, and is not read without permission', async () => {
  const grace = papa('g', 'Grace Okafor')
  const failing = database({ papas: [grace], failPassports: true })
  const result = await reuse.addKnownPapas(failing.client, reuse.knownPapas([grace]), 'p2', { copyPassports: true })
  assert.equal(result.created.length, 1); assert.ok(result.passportError)
  const refused = database({ papas: [grace], failPassports: true })
  assert.equal((await reuse.addKnownPapas(refused.client, reuse.knownPapas([grace]), 'p3', { copyPassports: false })).passportError, null)
})

test('it still works on a database without the music minister column', async () => {
  const grace = papa('g', 'Grace Okafor')
  const db = database({ papas: [grace], hasMark: false })
  assert.equal((await reuse.addKnownPapas(db.client, reuse.knownPapas([grace]), 'p2', { copyPassports: false })).created.length, 1)
  assert.equal('is_music_minister' in db.writes[0].rows[0], false)
})

test('dropdowns offer a returning Papa once, as his record on the chosen programme', () => {
  const papas = [papa('g1', 'Grace Okafor', { program_id: 'p1' }), papa('g2', 'Grace Okafor', { program_id: 'p2' }), papa('n', 'Ned Obi', { program_id: 'p1' })]
  const programmes = [{ id: 'p1', name: 'Easter' }, { id: 'p2', name: 'Retreat' }]
  const labels = options => plain(reuse.papaChoices(papas, { programmes, ...options }).map(choice => [choice.id, choice.label]))
  assert.deepEqual(labels({ programId: 'p2' }), [['g2', 'Bishop Grace Okafor'], ['n', 'Bishop Ned Obi']])
  // With no programme chosen, or an old pick saved, the two are told apart.
  assert.deepEqual(labels({}), [['g1', 'Bishop Grace Okafor (Easter)'], ['g2', 'Bishop Grace Okafor (Retreat)'], ['n', 'Bishop Ned Obi']])
  assert.deepEqual(labels({ programId: 'p2', selectedId: 'g1' }).map(([id]) => id), ['g1', 'g2', 'n'])
  assert.equal(reuse.papaChoices(papas, {}).find(choice => choice.id === 'g1').label, 'Bishop Grace Okafor (another programme)')
})

test('changing a photo keeps the old file while another record of his still shows it', async () => {
  const url = 'https://x.supabase.co/storage/v1/object/public/vip-photos/papas/a-1.webp'
  const run = async ({ others, failCheck = false }) => {
    const removed = []
    const admin = {
      from: () => {
        const call = {}
        const q = {
          select: () => q, update: () => { call.update = true; return q },
          eq: (key, value) => { call[key] = value; return q },
          limit: async () => (failCheck ? { data: null, error: { message: 'down' } } : { data: call.profile_photo_url === url ? others : [], error: null }),
          maybeSingle: async () => ({ data: { id: 'a', profile_photo_url: url, is_deleted: false } }),
          then: (resolve, reject) => Promise.resolve({ error: null }).then(resolve, reject),
        }
        return q
      },
      storage: { from: () => ({ remove: async paths => { removed.push(...paths); return {} } }) },
    }
    const session = {
      auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
      from: () => { const q = { select: () => q, eq: () => q, single: async () => ({ data: { role: 'command', activation_status: 'active', is_active: true } }) }; return q },
    }
    const route = compile('app/api/papas/[id]/photo/route.ts', {
      'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
      '@/lib/supabase/server': { createClient: async () => session },
      '@/lib/supabase/admin': { createAdminClient: () => admin },
      '@/lib/utils': { canManagePapas: () => true },
      '@/lib/security/upload-validation': {},
      '@/lib/photo-thumb': compile('lib/photo-thumb.ts'),
    })
    const response = await route.DELETE({}, { params: Promise.resolve({ id: 'a' }) })
    assert.equal(response.status, 200)
    return removed
  }
  assert.deepEqual(await run({ others: [{ id: 'b' }] }), [], 'still on his other programme')
  assert.deepEqual(await run({ others: [] }), ['papas/a-1.webp'], 'nobody uses it any more')
  assert.deepEqual(await run({ others: [], failCheck: true }), [], 'unsure: keep it')
})
