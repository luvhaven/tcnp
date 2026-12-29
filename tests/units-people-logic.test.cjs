// The rules behind Training, Compliance, Welfare, Awards & Feedback and Serial.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const plain = value => JSON.parse(JSON.stringify(value))
function load(file, globals = {}, imports = {}) {
  const mod = { exports: {} }
  const source = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, console, Date, Intl, setTimeout, clearTimeout, ...globals,
    require: name => imports[name] ?? (name.startsWith('@/') ? load(`${name.slice(2)}.ts`, globals, imports) : require(name)),
  }, { filename: file })
  return mod.exports
}

const training = load('components/training/training-logic.ts')
const posts = load('components/compliance/post-logic.ts')
const welfare = load('components/welfare/welfare-logic.ts')
const recognition = load('components/recognition/recognition-logic.ts')
const gallery = load('app/(dashboard)/serial/serial-gallery.ts')

test('attendance opens on today, else the last session held, never a future one while there is a past one', () => {
  const at = (id, session_date, start_time = '09:00') => ({ id, session_date, start_time })
  const sessions = [at('future', '2027-03-01'), at('today', '2026-12-27'), at('old', '2026-11-01'), at('last', '2026-12-20')]
  assert.equal(training.defaultSessionId(sessions, '2026-12-27'), 'today')
  assert.equal(training.defaultSessionId(sessions.filter(s => s.id !== 'today'), '2026-12-27'), 'last')
  assert.equal(training.defaultSessionId([at('later', '2027-04-01'), at('next', '2027-01-02')], '2026-12-27'), 'next')
  assert.equal(training.defaultSessionId([], '2026-12-27'), '')
  assert.equal(training.isFutureSession(sessions[0], '2026-12-27'), true)
  assert.equal(training.isFutureSession(sessions[1], '2026-12-27'), false)
})

test('a read past the 1000-row limit gets every page, and a failed page is not half a list', async () => {
  const all = Array.from({ length: 25 }, (_, i) => i), asked = []
  const rows = await training.readAllRows(async (from, to) => { asked.push([from, to]); return { data: all.slice(from, to + 1), error: null } }, 10)
  assert.deepEqual(plain(rows), all)
  assert.deepEqual(asked, [[0, 9], [10, 19], [20, 29]])
  const failure = new Error('dropped')
  await assert.rejects(training.readAllRows(async from => from === 0 ? { data: [1, 2], error: null } : { data: null, error: failure }, 2), error => error === failure)
})

test('For you: assigned courses not finished, soonest first, and reflections still to write', () => {
  const due = training.dueCourses({
    assignments: [
      { course_id: 'late', due_at: '2026-12-01T00:00:00Z', status: 'assigned' }, { course_id: 'open', due_at: null, status: 'assigned' },
      { course_id: 'done', due_at: null, status: 'assigned' }, { course_id: 'waived', due_at: null, status: 'waived' }, { course_id: 'draft', due_at: null, status: 'assigned' },
    ],
    courses: [['late'], ['open'], ['done'], ['waived'], ['draft', 'draft']].map(([id, status = 'published']) => ({ id, title: id, status })),
    lessons: [{ id: 'l1', course_id: 'late' }, { id: 'l2', course_id: 'late' }, { id: 'l3', course_id: 'done' }],
    progress: [{ lesson_id: 'l1', percent_complete: 100, completed_at: null }, { lesson_id: 'l3', percent_complete: 90, completed_at: '2026-12-02T00:00:00Z' }],
    now: new Date('2026-12-27T00:00:00Z'),
  })
  assert.deepEqual(plain(due).map(({ courseId, overdue, done, total }) => [courseId, overdue, done, total]), [['late', true, 1, 2], ['open', false, 0, 0]])

  const evaluation = (id, subject_user_id, status, responses) => ({ id, subject_user_id, status, responses })
  const list = [evaluation('a', 'me', 'assigned', null), evaluation('b', 'me', 'assigned', { reflection: 'Done' }), evaluation('c', 'other', 'assigned', null), evaluation('d', 'me', 'completed', null)]
  assert.deepEqual(plain(training.pendingReflections(list, 'me')).map(item => item.id), ['a'])
  assert.deepEqual(plain(training.pendingReflections(list, null)), [])
})

test('a new lesson goes after the last one, and a broadcast names who it reaches', () => {
  assert.equal(training.nextLessonOrder([{ sort_order: 1 }, { sort_order: 5 }]), 6)
  assert.equal(training.nextLessonOrder([]), 1)
  const units = [{ id: 'u', name: 'Serial' }]
  assert.equal(training.broadcastAudience({ visibility: 'target_unit', target_unit_id: 'u' }, units), 'everyone in Serial')
  assert.equal(training.broadcastAudience({ visibility: 'all_officers', target_unit_id: null }, units), 'every active officer')
})

test('one read serves every place that shows training sessions, and missing speakers cannot crash it', () => {
  const queries = read('components/training/training-queries.ts')
  assert.equal(queries.match(/"training-schedules"/g).length, 1)
  assert.match(queries, /Array\.isArray\([^)]*speakers\)/)
  for (const file of ['app/(dashboard)/training/page.tsx', 'components/training/TrainingOperations.tsx']) {
    assert.match(read(file), /useTrainingSessions\(\)/)
    assert.doesNotMatch(read(file), /queryKey: \["training-schedules"\],\s*queryFn/)
  }
})

test('a video player that failed to load is really tried again', async () => {
  const tags = []
  const page = {}
  const document = {
    getElementById: id => tags.find(tag => tag.id === id) ?? null,
    createElement: () => { const tag = { on: {}, addEventListener(name, run) { tag.on[name] = run }, remove() { const at = tags.indexOf(tag); if (at >= 0) tags.splice(at, 1) } }; return tag },
    head: { appendChild: tag => tags.push(tag) },
  }
  const { loadYouTubeApi } = load('components/training/youtube-player.ts', { window: page, document })
  const first = loadYouTubeApi(1000)
  assert.equal(loadYouTubeApi(1000), first, 'one load is shared')
  tags[0].on.error()
  await assert.rejects(first, /could not be loaded/)
  assert.equal(tags.length, 0, 'the dead tag is gone')

  // YouTube's first script arrived and marked itself started; its second never did.
  const half = loadYouTubeApi(5)
  page.YT = { loading: 1 }
  tags.push({ id: 'www-widgetapi-script', remove() { tags.splice(tags.indexOf(this), 1) } })
  await assert.rejects(half, /too long/)
  assert.equal(page.YT, undefined, 'a half-finished start would make the next load do nothing')
  assert.equal(tags.length, 0)

  const second = loadYouTubeApi(1000)
  assert.equal(tags.length, 1)
  page.YT = { Player: function Player() {} }
  page.onYouTubeIframeAPIReady()
  assert.equal(await second, page.YT)

  delete page.YT
  const stalled = load('components/training/youtube-player.ts', { window: page, document }).loadYouTubeApi(5)
  await assert.rejects(stalled, /too long/)
})

test('every outfit for today is shown as today\'s, once', () => {
  const post = (id, post_type, event_date) => ({ id, post_type, event_date, image_paths: [] })
  const { todays, others } = posts.splitOutfits([post('men', 'outfit_of_day', '2026-12-27'), post('women', 'outfit_of_day', '2026-12-27'), post('old', 'outfit_of_day', '2026-12-20'), post('hair', 'grooming', '2026-12-27')], '2026-12-27')
  assert.deepEqual(plain(todays).map(p => p.id), ['men', 'women'])
  assert.deepEqual(plain(others).map(p => p.id), ['old'])
})

test('saving a post again after a failure does not upload the same photo twice', async () => {
  const stored = new Map(), sent = []
  let broken = true
  const upload = async file => { if (file === 'b' && broken) throw new Error('dropped'); sent.push(file); return `path/${file}` }
  await assert.rejects(posts.uploadOnce(['a', 'b'], stored, upload), /dropped/)
  broken = false
  assert.deepEqual(plain(await posts.uploadOnce(['a', 'b'], stored, upload)), ['path/a', 'path/b'])
  assert.deepEqual(sent, ['a', 'b'])
})

test('an inspection opens on the running programme only when there is no doubt which', () => {
  assert.equal(posts.runningProgrammeId([{ id: 'a', status: 'planned' }, { id: 'b', status: 'active' }]), 'b')
  assert.equal(posts.runningProgrammeId([{ id: 'a', status: 'active' }, { id: 'b', status: 'active' }]), '')
})

test('a compliance post is deleted before its photos, and initiatives of other units stay out', () => {
  const page = read('app/(dashboard)/compliance/page.tsx')
  const remove = page.slice(page.indexOf('from("compliance_posts").delete()'))
  assert.ok(remove.length > 1 && remove.includes('from("compliance-media").remove(post.image_paths)'))
  const initiatives = read('components/compliance/ComplianceInitiatives.tsx')
  assert.match(initiatives, /\.in\("project_type", INITIATIVE_TYPES\)/)
  assert.match(initiatives, /PROJECT_TYPES\[project\.project_type\] \?\? OTHER_TYPE/)
})

test('the food alarm never opens aimed at everyone because programmes did not load', () => {
  assert.equal(welfare.defaultAlarmTarget(undefined), '')
  assert.equal(welfare.defaultAlarmTarget([{ id: 'a', status: 'planned' }]), '')
  assert.equal(welfare.defaultAlarmTarget([{ id: 'a', status: 'planned' }, { id: 'b', status: 'active' }]), 'b')
  assert.equal(welfare.alarmProgrammeId('all'), null)
  assert.equal(welfare.alarmProgrammeId('b'), 'b')
  assert.equal(welfare.alarmAudience('', []), '')
  assert.equal(welfare.alarmAudience('all', []), 'all active officers')
  assert.equal(welfare.alarmAudience('b', [{ id: 'b', name: 'Convention' }]), 'Convention')
})

test('a refused food alarm does not use up the sender\'s one alarm per two minutes', () => {
  const route = read('app/api/welfare/food-ready/route.ts')
  const limit = route.search(/await (consume|check|enforce)\w*RateLimit\(/i)
  assert.ok(limit > 0, 'the limit is still there')
  assert.ok(limit > route.lastIndexOf("'No recipients found'"), 'counted after the recipients are known')
  assert.ok(limit < route.indexOf(".from('notifications').insert"), 'and before anything is sent')
})

test('prayer: the running chain, my watches still to come, and a clash that names the officer', () => {
  const now = new Date('2026-12-27T12:00:00Z')
  const chain = (id, starts_at, ends_at, status = 'published') => ({ id, starts_at, ends_at, status })
  const past = chain('past', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')
  const running = chain('running', '2026-12-27T00:00:00Z', '2026-12-28T00:00:00Z')
  const next = chain('next', '2027-01-01T00:00:00Z', '2027-01-02T00:00:00Z')
  assert.equal(welfare.defaultCampaign([next, past, running], now).id, 'running')
  assert.equal(welfare.defaultCampaign([next, past], now).id, 'next')
  assert.equal(welfare.defaultCampaign([past], now).id, 'past')
  assert.equal(welfare.defaultCampaign([], now), null)

  const watch = (id, start_at, end_at, status = 'scheduled') => ({ id, start_at, end_at, status })
  const mine = welfare.upcomingWatches([watch('later', '2026-12-28T01:00:00Z', '2026-12-28T02:00:00Z'), watch('on', '2026-12-27T11:30:00Z', '2026-12-27T12:30:00Z'), watch('over', '2026-12-27T01:00:00Z', '2026-12-27T02:00:00Z'), watch('done', '2026-12-28T03:00:00Z', '2026-12-28T04:00:00Z', 'completed')], now)
  assert.deepEqual(plain(mine).map(w => w.id), ['on', 'later'])
  assert.equal(welfare.overlapSentence(['Ada Obi']), 'Ada Obi already has a prayer watch at this time. Nothing was saved.')
  assert.equal(welfare.overlapSentence(['Ada', 'Bo', 'Cy']), 'Ada, Bo and Cy already have a prayer watch at this time. Nothing was saved.')
})

test('a caterer is rated for the programme running or just held, not one in the future', () => {
  const programme = (id, start_date, end_date, status) => ({ id, start_date, end_date, status })
  const future = programme('future', '2027-06-01', '2027-06-05', 'planned')
  const running = programme('running', '2026-12-26', '2026-12-28', 'active')
  const last = programme('last', '2026-12-10', '2026-12-12', 'completed')
  const old = programme('old', '2026-03-10', '2026-03-12', 'completed')
  assert.equal(recognition.programmeToReview([future, old, running, last], '2026-12-27'), 'running')
  assert.equal(recognition.programmeToReview([future, old, last], '2026-12-27'), 'last')
  assert.equal(recognition.programmeToReview([future], '2026-12-27'), '')
})

test('a tie returns every nominee in front, so the awards lead can choose', () => {
  const nominees = [{ user_id: 'a' }, { user_id: 'b' }, { user_id: 'c' }]
  assert.deepEqual(plain(recognition.leaders(nominees, { a: 4, b: 4, c: 1 })).map(n => n.user_id), ['a', 'b'])
  assert.deepEqual(plain(recognition.leaders(nominees, { c: 1 })).map(n => n.user_id), ['c'])
  assert.deepEqual(plain(recognition.leaders([], {})), [])
})

test('awards never show a failed count as no votes, or a dropped connection as "not switched on"', () => {
  const awards = read('components/recognition/AwardsPanel.tsx')
  for (const failed of ['people', 'results', 'count']) assert.match(awards, new RegExp(`if \\(${failed}\\.error\\) throw ${failed}\\.error`))
  for (const file of ['AwardsPanel', 'DepartmentRatings', 'VendorFeedback']) {
    const source = read(`components/recognition/${file}.tsx`)
    assert.match(source, /<RecognitionLoadError query=/)
    assert.doesNotMatch(source, /not-ready|NOT_READY/)
  }
  assert.match(read('components/recognition/RecognitionLoadError.tsx'), /if \(isNotProvisioned\(query\.error\)\)/)
})

test('arrow keys move the stars and wrap round', () => {
  assert.equal(recognition.starForKey('ArrowRight', 0), 1)
  assert.equal(recognition.starForKey('ArrowRight', 5), 1)
  assert.equal(recognition.starForKey('ArrowLeft', 1), 5)
  assert.equal(recognition.starForKey('End', 2), 5)
  assert.equal(recognition.starForKey('Enter', 2), null)
})

test('Serial: a page at a time, videos wait for play, and originals open under a readable name', () => {
  assert.equal(gallery.originalFileName({ title: 'Papa arrival: Gate 3', storage_path: 'untagged/abc.MOV' }), 'Papa arrival Gate 3.mov')
  assert.equal(gallery.originalFileName({ title: 'IMG_1.heic', storage_path: 'p/abc.heic' }), 'IMG_1.heic')
  assert.equal(gallery.originalFileName({ title: null, storage_path: 'p/abc.jpg' }), 'abc.jpg')
  assert.match(read('app/(dashboard)/serial/page.tsx'), /filtered\.slice\(0, shown\)\.map/)
  const preview = read('app/(dashboard)/serial/SerialMediaPreview.tsx')
  assert.match(preview, /preload="none"/)
  assert.equal(preview.match(/onError=\{\(\) => setFailedSrc\(src\)\}/g).length, 2)
})
