// The Den's list of Papas and their needs: who gets it, what is in it, and how many people to cater for.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { loadModule } = require('./command-dom.cjs')
const PROGRAMME = '62000000-0000-4000-8000-000000000050'
class Json { constructor(body, init) { this.body = body; this.status = init?.status ?? 200 } static json(body, init) { return new Json(body, init) } }

function route({ user = { id: 'me' }, allowed = true, profiles = [], needs = [], needsError = null } = {}) {
  const reads = []
  const mod = loadModule('app/api/den/guests/route.ts', {
    globals: { console: { log() {}, warn() {}, error() {} } },
    mocks: {
      'next/server': { NextResponse: Json },
      '@/lib/supabase/server': { createClient: async () => ({
        auth: { getUser: async () => ({ data: { user } }) },
        rpc: async (name, args) => { reads.push(name); assert.equal(args.target_program, PROGRAMME); return { error: null, data: name === 'can_view_den_program' ? allowed : profiles } },
      }) },
      '@/lib/supabase/admin': { createAdminClient: () => ({ from: table => ({ select: columns => ({ eq: async () => { reads.push(`${table}: ${columns}`); return { data: needs, error: needsError } } }) }) }) },
      '@/components/papas/briefing-values': loadModule('components/papas/briefing-values.ts'),
    },
  })
  return { reads, get: (programme = PROGRAMME) => mod.GET({ nextUrl: new URL(`https://tcnp.example/api/den/guests?programme=${programme}`) }) }
}
const ada = { id: 'ada', full_name: 'Ada', entourage: 0 }, bola = { id: 'bola', full_name: 'Bola', entourage: 5 }

test('nobody without the right to the programme reaches the Papa records', async () => {
  const signedOut = route({ user: null })
  assert.equal((await signedOut.get()).status, 401)
  const refused = route({ allowed: false, profiles: [ada] })
  const answer = await refused.get()
  assert.equal(answer.status, 403)
  assert.equal(answer.body.guests, undefined)
  assert.deepEqual(refused.reads, ['can_view_den_program'])
  assert.equal((await route().get('all')).status, 400)
})

test('each Papa comes with face towels, water on stage and everyone coming with him, and no assistant contact', async () => {
  const { get } = route({ profiles: [ada, bola], needs: [
    { id: 'ada', needs_face_towels: true, needs_water_on_stage: false, personal_assistants: [{ name: 'Kemi', role: 'PA', phone: '0800' }, { name: '', role: '', phone: '' }] },
    { id: 'bola', needs_face_towels: null, needs_water_on_stage: true, personal_assistants: null },
    { id: 'deleted', needs_face_towels: true, needs_water_on_stage: true, personal_assistants: [] }] })
  const { body } = await get()
  assert.deepEqual(JSON.parse(JSON.stringify(body.guests)), [
    { ...ada, entourage: 1, needs_water_on_stage: false, needs_face_towels: true },
    { ...bola, needs_water_on_stage: true, needs_face_towels: null }])
  assert.doesNotMatch(JSON.stringify(body), /0800|Kemi/)
})

test('needs that could not be read are a failure, never a list that looks complete', async () => {
  const answer = await route({ profiles: [ada], needsError: { message: 'down' } }).get()
  assert.equal(answer.status, 500)
  assert.equal(answer.body.guests, undefined)
})

test('the totals count the Papas with the people coming with them, and say whose number is missing', () => {
  const { hostingTotals, hasRecordedNeeds } = loadModule('lib/den-plan.ts')
  const guest = { entourage: 0, needs_face_towels: null, needs_water_on_stage: null, dietary_restrictions: null }
  assert.deepEqual({ ...hostingTotals([{ ...guest, entourage: 4, needs_face_towels: true }, { ...guest, needs_face_towels: false, needs_water_on_stage: true, dietary_restrictions: 'No pork' }, guest]) },
    { papas: 3, entourage: 4, people: 7, entourageNotGiven: 2, faceTowels: 1, waterOnStage: 1, dietary: 1 })
  assert.equal(hostingTotals([]).people, 0)
  assert.equal(hasRecordedNeeds(guest), false)
  assert.equal(hasRecordedNeeds({ ...guest, needs_face_towels: false }), true, '"no towels" is an answer')
})

test('the Den page no longer reads its Papas through the rule that waits for a Nest', () => {
  const page = fs.readFileSync('app/(dashboard)/den/DenClient.tsx', 'utf8')
  assert.doesNotMatch(page, /PapaBriefingsSection/)
  assert.match(page, /canEditNeeds=\{denUnit\.canCoordinate \|\| work\.den\}/)
  const guests = fs.readFileSync('components/den/DenGuests.tsx', 'utf8')
  assert.match(guests, /fetchDenGuests\(selectedProgram\)/)
  assert.doesNotMatch(guests, /from\("papas"\)/)
  // Meal orders use the same full list for the Den's team, one programme at a time.
  const orders = fs.readFileSync('components/den/PapaMealOrders.tsx', 'utf8')
  assert.match(orders, /const chooseFirst = denTeam && selectedProgram === "all"/)
  assert.ok(orders.indexOf('fetchDenGuests(selectedProgram)') < orders.indexOf('.from("papas")'))
})
