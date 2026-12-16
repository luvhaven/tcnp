// Meeting attendance: the browser-side helpers, the page's wiring, and the
// shape of the migration. The database rules themselves are proved in
// meeting-attendance-postgres.test.cjs.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const MIGRATION = 'supabase/migrations/20261214120000_meeting_attendance.sql'
const UI_FILES = ['MeetingsClient', 'MeetingCard', 'MeetingRegister', 'MeetingFormDialog', 'CheckInDialog'].map(name => `components/meetings/${name}.tsx`)

class UserFacingError extends Error {
  constructor(message) { super(message); this.name = 'UserFacingError'; this.userFacing = true }
}

/** lib/meeting-attendance.ts with a Supabase client whose rpc() the test controls. */
function load(rpc = async () => ({ data: null, error: null })) {
  const calls = []
  const cache = {}
  const loadFile = file => {
    if (cache[file]) return cache[file]
    const mod = { exports: {} }
    cache[file] = mod.exports
    vm.runInNewContext(ts.transpileModule(read(file), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
    }).outputText, {
      exports: mod.exports,
      module: mod,
      require: name => {
        if (name === '@/lib/supabase/client') return { createClient: () => ({ rpc: async (fn, args) => { calls.push({ fn, args }); return rpc(fn, args) } }) }
        if (name === '@/lib/notify') return { UserFacingError }
        if (name === '@/lib/utils') return { OFFICER_TEAMS: [{ value: 'strength', label: 'Team Strength' }, { value: 'wisdom', label: 'Team Wisdom' }, { value: 'swift', label: 'Team Swift' }] }
        if (name.startsWith('@/')) return loadFile(`${name.slice(2)}.ts`)
        return require(name)
      },
      Date, URL, Promise, console, Number, Math, JSON, Array, Object, String, Error,
    })
    cache[file] = mod.exports
    return mod.exports
  }
  return { ...loadFile('lib/meeting-attendance.ts'), calls }
}

const lib = load()
const plain = value => JSON.parse(JSON.stringify(value))
const MINUTE = 60_000
const START = Date.parse('2026-12-14T19:00:00Z')
const meeting = (extra = {}) => ({
  id: 'm1', title: 'General Meeting', audience_kind: 'general', audience_value: null, audience_label: null,
  mode: 'hybrid', platform: 'zoom', join_url: 'https://us02web.zoom.us/j/81234567890?pwd=AbC.1', venue: 'Main Hall',
  starts_at: new Date(START).toISOString(), ends_at: new Date(START + 60 * MINUTE).toISOString(),
  status: 'scheduled', notes: null, closed_at: null, can_organise: false, expected: true, my_attendance: null, counts: null,
  ...extra,
})

test('the check-in window: 30 minutes before the start until 60 minutes after the end', () => {
  const m = meeting()
  assert.equal(lib.checkInWindow(m, START - 31 * MINUTE), 'not_open')
  assert.equal(lib.checkInWindow(m, START - 30 * MINUTE), 'open')
  assert.equal(lib.checkInWindow(m, START + 30 * MINUTE), 'open')
  assert.equal(lib.checkInWindow(m, START + 120 * MINUTE), 'open')
  assert.equal(lib.checkInWindow(m, START + 120 * MINUTE + 1), 'ended')
  assert.equal(lib.checkInWindow(meeting({ status: 'closed' }), START), 'closed')
  assert.equal(lib.checkInWindow(meeting({ status: 'cancelled' }), START), 'cancelled')
  assert.equal(lib.checkInOpensAt(m).getTime(), START - 30 * MINUTE)
  assert.equal(lib.checkInClosesAt(m).getTime(), START + 120 * MINUTE)
  // "Now and coming up" holds a meeting until its check-in window has passed.
  assert.equal(lib.isCurrentMeeting(m, START - 5 * 24 * 60 * MINUTE), true)
  assert.equal(lib.isCurrentMeeting(m, START + 119 * MINUTE), true)
  assert.equal(lib.isCurrentMeeting(m, START + 121 * MINUTE), false)
  assert.equal(lib.isCurrentMeeting(meeting({ status: 'closed' }), START), false)
  assert.equal(lib.isCurrentMeeting(meeting({ status: 'cancelled' }), START - MINUTE), false)
})

test('late means more than 15 minutes after the start', () => {
  const startsAt = new Date(START).toISOString()
  assert.equal(lib.arrivalStatus(startsAt, START - 20 * MINUTE), 'present')
  assert.equal(lib.arrivalStatus(startsAt, START + 15 * MINUTE), 'present')
  assert.equal(lib.arrivalStatus(startsAt, START + 15 * MINUTE + 1), 'late')
  assert.equal(lib.arrivalStatus(startsAt, new Date(START + 40 * MINUTE).toISOString()), 'late')
})

test('the numbers on the page are the numbers in the database functions', () => {
  const sql = read(MIGRATION)
  assert.equal(lib.CHECK_IN_OPENS_MINUTES_BEFORE, 30)
  assert.equal(lib.CHECK_IN_CLOSES_MINUTES_AFTER_END, 60)
  assert.equal(lib.LATE_AFTER_MINUTES, 15)
  assert.equal(lib.MAX_CODE_ATTEMPTS, 5)
  assert.match(sql, /now\(\) < meeting\.starts_at - interval '30 minutes'/)
  assert.match(sql, /now\(\) > meeting\.ends_at \+ interval '60 minutes'/)
  assert.match(sql, /now\(\) > meeting\.starts_at \+ interval '15 minutes' THEN 'late'/)
  assert.match(sql, /coalesce\(tried, 0\) >= 5/)
  assert.match(sql, /greatest\(5 - tried, 0\)/)
  assert.ok(sql.includes(`alphabet constant text := '${lib.CHECK_IN_CODE_ALPHABET}'`))
  assert.ok(sql.includes(`check_in_code ~ '^[${lib.CHECK_IN_CODE_ALPHABET}]{6}$'`))
  assert.equal(lib.CHECK_IN_CODE_ALPHABET.length, 32)
  assert.doesNotMatch(lib.CHECK_IN_CODE_ALPHABET, /[IO01]/)
})

test('a typed code is tidied the way the database compares it', () => {
  assert.equal(lib.normaliseCheckInCode(' abc 234 '), 'ABC234')
  assert.equal(lib.normaliseCheckInCode('ab-c2.34'), 'ABC234')
  assert.equal(lib.normaliseCheckInCode('ABC2345678'), 'ABC234')
  assert.equal(lib.isCompleteCheckInCode('abc 23'), false)
  assert.equal(lib.isCompleteCheckInCode('abc 234'), true)
  assert.equal(lib.wrongCodeMessage(3), 'That code is not right. You have 3 tries left.')
  assert.equal(lib.wrongCodeMessage(1), 'That code is not right. You have 1 try left.')
  assert.match(lib.wrongCodeMessage(0), /no tries left\. Ask the organiser/)
})

test('labels say who, where and what happened in plain words', () => {
  assert.equal(lib.meetingAudienceLabel(meeting()), 'General')
  assert.equal(lib.meetingAudienceLabel(meeting({ audience_kind: 'team', audience_value: 'wisdom' })), 'Team Wisdom')
  // An Oscar meeting shows the unit's own name, as the rest of the app does.
  assert.equal(lib.meetingAudienceLabel(meeting({ audience_kind: 'oscar', audience_value: 'alpha', audience_label: 'Alpha Oscar' })), 'Alpha Oscar')
  assert.equal(lib.meetingAudienceLabel(meeting({ audience_kind: 'oscar', audience_value: 'alpha', audience_label: null })), 'Unit')

  assert.equal(lib.meetingWhere(meeting()), 'Main Hall and Zoom')
  assert.equal(lib.meetingWhere(meeting({ mode: 'in_person', platform: null })), 'Main Hall')
  assert.equal(lib.meetingWhere(meeting({ mode: 'online', platform: 'google_meet', venue: null })), 'Google Meet')
  assert.equal(lib.meetingWhere(meeting({ mode: 'online', platform: 'other', venue: null })), 'Online')

  assert.equal(lib.attendanceLabel({ status: 'present', channel: 'in_person' }), 'Present, in the hall')
  assert.equal(lib.attendanceLabel({ status: 'late', channel: 'online' }), 'Late, online')
  assert.equal(lib.attendanceLabel({ status: 'joined', channel: 'online' }), 'Joined online, not confirmed')
  assert.equal(lib.attendanceLabel({ status: 'excused', channel: null }), 'Excused')
  assert.equal(lib.noAttendanceLabel('scheduled'), 'Not yet')
  assert.equal(lib.noAttendanceLabel('closed'), 'Absent')
})

test("an officer's own status: absent only once the meeting is over, and only if expected", () => {
  const during = START + 10 * MINUTE, after = START + 3 * 60 * MINUTE
  assert.equal(lib.myAttendanceLabel(meeting(), during), null)
  assert.equal(lib.myAttendanceLabel(meeting(), after), 'Absent')
  assert.equal(lib.myAttendanceLabel(meeting({ status: 'closed' }), during), 'Absent')
  assert.equal(lib.myAttendanceLabel(meeting({ status: 'cancelled' }), during), 'Cancelled')
  assert.equal(lib.myAttendanceLabel(meeting({ status: 'closed', expected: false }), after), null)
  assert.equal(lib.myAttendanceLabel(meeting({ status: 'closed', my_attendance: { status: 'late', channel: 'in_person', method: 'code', checked_in_at: '' } }), after), 'Late, in the hall')
})

test('times are shown in the viewer’s own time zone', () => {
  const start = new Date(2026, 11, 14, 20, 0), end = new Date(2026, 11, 14, 21, 30), nextDay = new Date(2026, 11, 15, 1, 0)
  assert.equal(lib.formatMeetingTime(start.toISOString(), end.toISOString()), 'Mon 14 Dec, 20:00 – 21:30')
  assert.equal(lib.formatMeetingTime(start.toISOString(), nextDay.toISOString()), 'Mon 14 Dec, 20:00 – Tue 15 Dec, 01:00')
  assert.equal(lib.formatMeetingTime('nonsense', end.toISOString()), '')
  assert.equal(lib.formatClock(start.toISOString()), '20:00')
  // The form's date-and-time fields round-trip through local time.
  assert.equal(lib.toLocalInputValue(start.toISOString()), '2026-12-14T20:00')
  assert.equal(lib.fromLocalInputValue('2026-12-14T20:00'), start.toISOString())
  assert.equal(lib.fromLocalInputValue(''), null)
  assert.equal(lib.toLocalInputValue(null), '')
})

test('only plain web addresses are accepted or opened as a meeting link', () => {
  for (const good of ['https://us02web.zoom.us/j/81234567890?pwd=AbC.1', 'https://meet.google.com/usm-igdo-cct', 'http://example.org/room']) {
    assert.equal(lib.isMeetingLink(good), true, good)
    assert.equal(lib.safeMeetingLink(good), good)
  }
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'zoom.us/j/1', 'https://zoom.us/j/1 extra', '', 'ftp://example.org/x', `https://example.org/${'x'.repeat(500)}`]) {
    assert.equal(lib.isMeetingLink(bad), false, bad)
    assert.equal(lib.safeMeetingLink(bad), null, bad)
  }
  assert.equal(lib.safeMeetingLink(null), null)
  assert.equal(lib.platformFromLink('https://us02web.zoom.us/j/8'), 'zoom')
  assert.equal(lib.platformFromLink('https://zoom.us/j/8'), 'zoom')
  assert.equal(lib.platformFromLink('https://meet.google.com/abc'), 'google_meet')
  assert.equal(lib.platformFromLink('https://notzoom.us/j/8'), 'other')
  assert.equal(lib.platformFromLink('nope'), null)
})

test('the form names the first thing wrong before anything is sent', () => {
  const now = START - 24 * 60 * MINUTE
  const details = (extra = {}) => ({
    title: 'General Meeting', mode: 'hybrid', starts_at: new Date(START).toISOString(), ends_at: new Date(START + 60 * MINUTE).toISOString(),
    platform: 'zoom', join_url: '', venue: 'Main Hall', notes: '', ...extra,
  })
  assert.equal(lib.meetingDetailsProblem(details(), now), null)
  assert.match(lib.meetingDetailsProblem(details({ title: '  ' }), now), /title/)
  assert.match(lib.meetingDetailsProblem(details({ title: 'x'.repeat(121) }), now), /120/)
  assert.match(lib.meetingDetailsProblem(details({ starts_at: '' }), now), /starts and ends/)
  assert.match(lib.meetingDetailsProblem(details({ ends_at: new Date(START).toISOString() }), now), /end after it starts/)
  assert.match(lib.meetingDetailsProblem(details({ ends_at: new Date(START + 25 * 60 * MINUTE).toISOString() }), now), /24 hours/)
  assert.match(lib.meetingDetailsProblem(details(), START + 61 * 24 * 60 * MINUTE), /60 days/)
  assert.match(lib.meetingDetailsProblem(details({ platform: null }), now), /Zoom, Google Meet/)
  assert.match(lib.meetingDetailsProblem(details({ join_url: 'javascript:alert(1)' }), now), /https/)
  assert.match(lib.meetingDetailsProblem(details({ venue: ' ' }), now), /where the meeting is held/)
  // In person needs no platform or link; online needs no venue.
  assert.equal(lib.meetingDetailsProblem(details({ mode: 'in_person', platform: null, join_url: 'junk' }), now), null)
  assert.equal(lib.meetingDetailsProblem(details({ mode: 'online', venue: '' }), now), null)
})

const row = (status, channel = null, extra = {}) => ({ status, channel, method: 'code', checked_in_at: new Date(2026, 11, 14, 20, 5).toISOString(), note: null, ...extra })
const officers = [
  { user_id: 'u1', full_name: 'Ada Obi', team: 'strength', oscar: 'Alpha Oscar', photo_url: null, expected: true, attendance: row('present', 'in_person') },
  { user_id: 'u2', full_name: 'Bola "BJ" Ade, Jr', team: 'wisdom', oscar: null, photo_url: null, expected: true, attendance: row('late', 'online', { method: 'marked', note: 'Traffic' }) },
  { user_id: 'u3', full_name: 'Chidi Eze', team: null, oscar: 'Tango Oscar', photo_url: null, expected: true, attendance: row('joined', 'online', { method: 'join_link' }) },
  { user_id: 'u4', full_name: 'Dayo Ojo', team: 'swift', oscar: null, photo_url: null, expected: true, attendance: row('excused', null, { method: 'marked', note: '=HYPERLINK("http://x")' }) },
  { user_id: 'u5', full_name: 'Efe Udo', team: 'swift', oscar: null, photo_url: null, expected: true, attendance: null },
  { user_id: 'u6', full_name: '@Guest', team: null, oscar: null, photo_url: null, expected: false, attendance: row('present', 'in_person', { method: 'marked' }) },
]

test('the register can be searched and filtered, including "not yet"', () => {
  const ids = list => plain(list).map(officer => officer.user_id)
  assert.deepEqual(ids(lib.filterRegister(officers, 'all')), ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'present')), ['u1', 'u6'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'late')), ['u2'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'joined')), ['u3'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'excused')), ['u4'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'none')), ['u5'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'all', '  ADE ')), ['u2'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'present', 'ada')), ['u1'])
  assert.deepEqual(ids(lib.filterRegister(officers, 'none', 'ada')), [])
  assert.deepEqual(plain(lib.registerFilterCounts(officers)), { all: 6, present: 2, late: 1, joined: 1, excused: 1, none: 1 })
  assert.deepEqual(plain(lib.REGISTER_FILTERS.map(option => option.value)), ['all', 'present', 'late', 'joined', 'excused', 'none'])
})

test('the attendance figure: attended out of expected, as a whole percentage', () => {
  assert.equal(lib.attendancePercentage(7, 9), 78)
  assert.equal(lib.attendancePercentage(0, 4), 0)
  assert.equal(lib.attendancePercentage(4, 4), 100)
  assert.equal(lib.attendancePercentage(5, 4), 100)
  assert.equal(lib.attendancePercentage(0, 0), null)
  assert.equal(lib.attendancePercentage(NaN, 3), null)
  assert.equal(lib.attendanceSummaryLine({ attended: 7, expected: 9 }), '7 of 9 meetings (78%)')
  assert.equal(lib.attendanceSummaryLine({ attended: 1, expected: 1 }), '1 of 1 meeting (100%)')
  assert.equal(lib.attendanceSummaryLine({ attended: 0, expected: 0 }), 'No meetings yet')
})

test('the CSV has one line per officer, absentees included, and is safe to open in a spreadsheet', () => {
  const start = new Date(2026, 11, 14, 20, 0), end = new Date(2026, 11, 14, 21, 0)
  const register = {
    meeting: { ...meeting({ title: 'General, "December"', starts_at: start.toISOString(), ends_at: end.toISOString(), status: 'closed' }), check_in_code: 'ABC234' },
    counts: { expected: 5, present: 1, late: 1, joined: 1, excused: 1, absent: 1 },
    officers,
  }
  const csv = lib.registerToCsv(register)
  const lines = csv.split('\r\n')
  assert.equal(lines[0], 'Meeting,"General, ""December"""')
  assert.equal(lines[1], 'For,General')
  assert.equal(lines[2], 'When,"Mon 14 Dec, 20:00 – 21:00"')
  assert.equal(lines[3], 'Where,Main Hall and Zoom')
  assert.equal(lines[4], 'Register,Closed')
  assert.equal(lines[5], '')
  assert.equal(lines[6], 'Name,Team,Unit,Expected,Status,Where,How,Time,Note')
  assert.equal(lines[7], 'Ada Obi,Team Strength,Alpha Oscar,Yes,Present,In the hall,Code,2026-12-14 20:05,')
  assert.equal(lines[8], '"Bola ""BJ"" Ade, Jr",Team Wisdom,,Yes,Late,Online,Marked by an organiser,2026-12-14 20:05,Traffic')
  assert.equal(lines[9], 'Chidi Eze,,Tango Oscar,Yes,"Joined online, not confirmed",Online,Join button,2026-12-14 20:05,')
  // A note that starts like a formula is defused; an excused officer has no time.
  assert.equal(lines[10], `Dayo Ojo,Team Swift,,Yes,Excused,,Marked by an organiser,,"'=HYPERLINK(""http://x"")"`)
  assert.equal(lines[11], 'Efe Udo,Team Swift,,Yes,Absent,,,,')
  assert.equal(lines[12], `'@Guest,,,No,Present,In the hall,Marked by an organiser,2026-12-14 20:05,`)
  assert.equal(lines.length, 14)
  assert.equal(lines[13], '')
  // The code is never part of the export.
  assert.equal(csv.includes('ABC234'), false)
  // While the register is open, no row reads "Not yet" rather than "Absent".
  const open = lib.registerToCsv({ ...register, meeting: { ...register.meeting, status: 'scheduled' } })
  assert.match(open, /Register,Open/)
  assert.match(open, /Efe Udo,Team Swift,,Yes,Not yet/)
  // The page passes the app's own unit label helper.
  assert.match(lib.registerToCsv(register, { unitLabel: oscar => (oscar ? `[${oscar}]` : '') }), /Ada Obi,Team Strength,\[Alpha Oscar\]/)

  for (const [value, cell] of [['plain', 'plain'], ['a,b', '"a,b"'], ['say "hi"', '"say ""hi"""'], ['line\nbreak', '"line\nbreak"'], ['=1+1', "'=1+1"], ['+234', "'+234"], ['-5', "'-5"], [null, ''], [12, '12']]) {
    assert.equal(lib.csvCell(value), cell)
  }
  assert.equal(lib.registerFileName(register.meeting), 'general-december-2026-12-14-register.csv')
  assert.equal(lib.registerFileName({ title: '!!!', starts_at: 'x' }), 'meeting-undated-register.csv')
})

test('what the database returns is read defensively', () => {
  const parsed = plain(lib.parseMyMeetings({
    meetings: [
      { ...meeting(), counts: { expected: 8, present: 3, late: 1, joined: 2, excused: 0, absent: 2 }, can_organise: true, my_attendance: { status: 'joined', channel: 'online', method: 'join_link', checked_in_at: '2026-12-14T19:01:00Z' } },
      { id: 'broken' }, null, 'junk',
      { ...meeting({ id: 'm2', mode: 'teleport', status: 'odd', platform: 'skype', my_attendance: { status: 'absent' } }) },
    ],
    organise: { general: true, teams: ['strength', 7], units: [{ slug: 'alpha', name: 'Alpha Oscar' }, { name: 'no slug' }, { slug: 'tango' }] },
  }))
  assert.equal(parsed.meetings.length, 2)
  assert.deepEqual(parsed.meetings[0].counts, { expected: 8, present: 3, late: 1, joined: 2, excused: 0, absent: 2 })
  assert.equal(parsed.meetings[0].my_attendance.status, 'joined')
  assert.deepEqual([parsed.meetings[1].mode, parsed.meetings[1].status, parsed.meetings[1].platform, parsed.meetings[1].my_attendance], ['in_person', 'scheduled', null, null])
  assert.deepEqual(parsed.organise, { general: true, teams: ['strength'], units: [{ slug: 'alpha', name: 'Alpha Oscar' }, { slug: 'tango', name: 'tango' }] })
  assert.deepEqual(plain(lib.parseMyMeetings(null)), { meetings: [], organise: { general: false, teams: [], units: [] } })
  assert.equal(lib.canOrganiseAnything(parsed.organise), true)
  assert.equal(lib.canOrganiseAnything(lib.NO_ORGANISE_OPTIONS), false)
  assert.equal(lib.canOrganiseAnything({ general: false, teams: ['swift'], units: [] }), true)

  const register = lib.parseRegister({ meeting: { ...meeting(), check_in_code: 'ABC234' }, counts: { expected: 1 }, officers: [officers[0], { full_name: 'no id' }], confirmed: 2 })
  assert.equal(register.meeting.check_in_code, 'ABC234')
  assert.equal(register.officers.length, 1)
  assert.equal(register.confirmed, 2)
  assert.deepEqual(plain(register.counts), { expected: 1, present: 0, late: 0, joined: 0, excused: 0, absent: 0 })
  assert.throws(() => lib.parseRegister({ meeting: meeting() }), /does not understand/)
  assert.throws(() => lib.parseRegister(null), /does not understand/)

  assert.deepEqual(plain(lib.parseAttendanceSummary({ days: 90, expected: 9, attended: 7, late: 2, excused: 1, unconfirmed: 0 })), { days: 90, expected: 9, attended: 7, late: 2, excused: 1, unconfirmed: 0 })
  assert.deepEqual(plain(lib.parseAttendanceSummary(undefined)), { days: 90, expected: 0, attended: 0, late: 0, excused: 0, unconfirmed: 0 })
  assert.deepEqual(plain(lib.parseCheckInResult({ ok: true, already: false, status: 'late', channel: 'online' })), { ok: true, already: false, status: 'late', channel: 'online' })
  assert.deepEqual(plain(lib.parseCheckInResult({ ok: false, reason: 'wrong_code', attempts_left: 2 })), { ok: false, reason: 'wrong_code', attempts_left: 2 })
})

test('before the migration the page gets "not available yet", never an error', async () => {
  for (const error of [
    { code: 'PGRST202', message: 'Could not find the function public.my_meetings without parameters in the schema cache' },
    { code: '42883', message: 'function public.my_meetings() does not exist' },
  ]) {
    const missing = load(async () => ({ data: null, error }))
    assert.equal(await missing.fetchMyMeetings(), null)
    assert.equal(await missing.fetchMyAttendanceSummary(), null)
    // An action against a missing function is a calm sentence too.
    await assert.rejects(missing.fetchMeetingRegister('m1'), error => error.userFacing === true && /not available yet/.test(error.message))
  }
  const page = read('components/meetings/MeetingsClient.tsx')
  assert.match(page, /list\.data === null/)
  assert.match(page, /Meetings are not available yet\./)
})

test('each action is one database call, and the database’s own sentences reach the officer', async () => {
  const ok = load(async fn => ({ data: fn === 'my_meetings' ? { meetings: [meeting()], organise: {} } : fn === 'my_meeting_attendance_summary' ? { expected: 2, attended: 1 }
    : fn === 'check_in_to_meeting' ? { ok: true, already: false, status: 'present', channel: 'in_person' }
      : fn === 'record_meeting_join' ? { recorded: true, status: 'joined', join_url: 'https://zoom.us/j/1' }
        : { meeting: { ...meeting(), check_in_code: 'ABC234' }, counts: {}, officers: [], confirmed: 0 }, error: null }))
  assert.equal((await ok.fetchMyMeetings()).meetings.length, 1)
  assert.equal((await ok.fetchMyAttendanceSummary()).attended, 1)
  await ok.fetchMeetingRegister('m1')
  assert.equal((await ok.checkInToMeeting('m1', ' abc 234 ', 'in_person')).ok, true)
  assert.deepEqual(plain(await ok.recordMeetingJoin('m1')), { recorded: true, status: 'joined' })
  await ok.markMeetingAttendance('m1', 'u1', 'present', 'online')
  await ok.markMeetingAttendance('m1', 'u1', 'remove')
  await ok.confirmMeetingJoined('m1')
  await ok.closeMeeting('m1')
  await ok.cancelMeeting('m1')
  const details = { title: '  Review ', mode: 'in_person', starts_at: 'S', ends_at: 'E', platform: 'zoom', join_url: 'https://zoom.us/j/1', venue: ' Hall ', notes: ' ' }
  await ok.createMeeting({ ...details, audience_kind: 'general', audience_value: 'ignored' })
  await ok.updateMeeting('m1', { ...details, mode: 'online' })
  assert.deepEqual(plain(ok.calls), [
    { fn: 'my_meetings' },
    { fn: 'my_meeting_attendance_summary' },
    { fn: 'meeting_register', args: { target_meeting: 'm1' } },
    { fn: 'check_in_to_meeting', args: { target_meeting: 'm1', code: 'ABC234', attending: 'in_person' } },
    { fn: 'record_meeting_join', args: { target_meeting: 'm1' } },
    { fn: 'mark_meeting_attendance', args: { target_meeting: 'm1', target_user: 'u1', mark: 'present', attending: 'online' } },
    { fn: 'mark_meeting_attendance', args: { target_meeting: 'm1', target_user: 'u1', mark: 'remove', attending: null } },
    { fn: 'confirm_meeting_joined', args: { target_meeting: 'm1' } },
    { fn: 'close_meeting', args: { target_meeting: 'm1' } },
    { fn: 'cancel_meeting', args: { target_meeting: 'm1' } },
    // In person: the online details are not sent. General has no audience value.
    { fn: 'create_meeting', args: { title: 'Review', mode: 'in_person', starts_at: 'S', ends_at: 'E', platform: null, join_url: null, venue: 'Hall', notes: null, audience_kind: 'general', audience_value: null } },
    { fn: 'update_meeting', args: { target_meeting: 'm1', title: 'Review', mode: 'online', starts_at: 'S', ends_at: 'E', platform: 'zoom', join_url: 'https://zoom.us/j/1', venue: null, notes: null } },
  ])

  // Every function the page calls exists in the migration with those argument names.
  const sql = read(MIGRATION)
  for (const call of ok.calls) {
    const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${call.fn}(`)
    assert.ok(start >= 0, call.fn)
    const signature = sql.slice(start, sql.indexOf('RETURNS', start))
    for (const name of Object.keys(call.args ?? {})) assert.match(signature, new RegExp(`[(,\\s]${name} `), `${call.fn}(${name})`)
    assert.ok(sql.includes(`GRANT EXECUTE ON FUNCTION public.${call.fn}(`), `${call.fn} is granted`)
  }

  for (const code of ['22023', '42501']) {
    const refused = load(async () => ({ data: null, error: { code, message: 'Check-in opens 30 minutes before the meeting starts.' } }))
    await assert.rejects(refused.checkInToMeeting('m1', 'ABC234', null), error => error.userFacing === true && error.message === 'Check-in opens 30 minutes before the meeting starts.')
    await assert.rejects(refused.fetchMyMeetings(), error => error.userFacing === true)
  }
  // Anything else is passed on untouched for notifyError to classify and report.
  const broken = load(async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }))
  await assert.rejects(broken.fetchMyMeetings(), error => error.code === '57014' && error.userFacing === undefined)
})

/**
 * Supabase's API refuses an UPDATE or DELETE with no WHERE clause (the
 * safeupdate guard), even inside a function. The test database does not load
 * that guard, so this reads the SQL instead. Same detector as
 * platform-controls-where.test.cjs.
 */
function updatesAndDeletes(sql) {
  return sql.replace(/--.*$/gm, '').split(';')
    .map(statement => statement.match(/(?:^|\n)\s*(?:UPDATE|DELETE FROM)\s+public\.[\s\S]*$/)?.[0].trim())
    .filter(Boolean)
}
const statementsWithoutWhere = sql => updatesAndDeletes(sql).filter(statement => !/\bWHERE\b/i.test(statement))

test('the migration has no UPDATE or DELETE without a WHERE clause', () => {
  const sql = read(MIGRATION)
  // The detector sees a bare statement, in or out of a function.
  assert.deepEqual(statementsWithoutWhere('BEGIN;\n  UPDATE public.meetings SET status = \'closed\';\n  DELETE FROM public.meeting_attendance;\nEND;'),
    ["UPDATE public.meetings SET status = 'closed'", 'DELETE FROM public.meeting_attendance'])
  assert.deepEqual(statementsWithoutWhere(read('supabase/migrations/20261213120000_platform_controls_and_test_mode.sql')).length, 3)

  const found = updatesAndDeletes(sql)
  assert.deepEqual(found.map(statement => statement.split('\n')[0].trim().replace(/\s+SET.*$/, '')), [
    'UPDATE public.meetings m',
    'UPDATE public.meetings m',
    'UPDATE public.meetings m',
    'DELETE FROM public.meeting_attendance a WHERE a.meeting_id = meeting.id AND a.user_id = target_user',
    'DELETE FROM public.meeting_code_attempts c WHERE c.meeting_id = meeting.id AND c.user_id = target_user',
    'UPDATE public.meeting_attendance a',
  ])
  assert.deepEqual(statementsWithoutWhere(sql), [])
  // Upserts that change a row carry a WHERE too, or change exactly the conflicting row.
  assert.equal((sql.match(/\bDO UPDATE\b/g) || []).length, 4)
  // No statement anywhere in the file is written without the public. prefix the detector keys on.
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /(?:^|\n)\s*(?:UPDATE|DELETE FROM)\s+(?!public\.)/)
})

test('the migration is closed by default, re-runnable and touches nothing that exists', () => {
  const sql = read(MIGRATION)
  const code = sql.replace(/--.*$/gm, '')
  assert.match(code, /^\s*BEGIN;\s*SET LOCAL lock_timeout = '5s';/)
  assert.match(code, /NOTIFY pgrst, 'reload schema';\s*COMMIT;\s*$/)
  assert.equal((code.match(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g) || []).join(), 'CREATE TABLE IF NOT EXISTS public.meetings,CREATE TABLE IF NOT EXISTS public.meeting_attendance,CREATE TABLE IF NOT EXISTS public.meeting_code_attempts')
  assert.doesNotMatch(code, /CREATE TABLE (?!IF NOT EXISTS)|CREATE INDEX (?!IF NOT EXISTS)|CREATE FUNCTION|DROP |ALTER TABLE public\.(?!meetings|meeting_attendance|meeting_code_attempts)|CREATE TRIGGER|CREATE POLICY|supabase_realtime/)
  for (const table of ['meetings', 'meeting_attendance', 'meeting_code_attempts']) assert.ok(code.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`), table)
  assert.ok(code.includes('REVOKE ALL ON public.meetings, public.meeting_attendance, public.meeting_code_attempts FROM PUBLIC, anon, authenticated;'))

  // Every function pins its search_path, and none is left open to PUBLIC or anon.
  const functions = [...code.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(([\s\S]*?)\)\s*RETURNS[\s\S]*?\n\$\$;/g)]
  assert.equal(functions.length, 20)
  const granted = [...code.matchAll(/GRANT EXECUTE ON FUNCTION public\.(\w+)\(/g)].map(match => match[1]).sort()
  assert.deepEqual(granted, ['cancel_meeting', 'check_in_to_meeting', 'close_meeting', 'confirm_meeting_joined', 'create_meeting', 'mark_meeting_attendance',
    'meeting_register', 'my_meeting_attendance_summary', 'my_meetings', 'record_meeting_join', 'update_meeting'])
  assert.doesNotMatch(code, /GRANT EXECUTE[^;]*\b(anon|PUBLIC)\b/)
  for (const [body, name] of functions) {
    assert.match(body, /SET search_path = public, pg_temp/, name)
    const revoke = new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^;]*\\) FROM PUBLIC, anon(, authenticated)?;`)
    assert.match(code, revoke, `${name} is revoked`)
    // Helpers are closed to signed-in officers as well.
    assert.equal(code.match(revoke)[1] === ', authenticated', !granted.includes(name), name)
    if (granted.includes(name)) assert.match(body, /SECURITY DEFINER/, name)
  }
  // Only functions written for officers raise, and always with a code the page shows.
  for (const raise of code.match(/RAISE EXCEPTION[^;]*;/g)) assert.match(raise, /USING ERRCODE = '(22023|42501)';$/, raise)
})

test('the page adds no background load: no realtime, no timers, no table reads', () => {
  for (const file of [...UI_FILES, 'lib/meeting-attendance.ts', 'app/(dashboard)/meetings/page.tsx']) {
    const source = read(file)
    assert.doesNotMatch(source, /\.channel\(|\.subscribe\(|setInterval|refetchInterval|\.from\(['"`]|postgres_changes|useEffect/, file)
  }
  const page = read('components/meetings/MeetingsClient.tsx')
  assert.match(page, /refetchOnWindowFocus: false, refetchOnReconnect: false/)
  assert.match(read('components/meetings/MeetingRegister.tsx'), /refetchOnWindowFocus: false,\s+refetchOnReconnect: false/)
  // The two reads on opening the page, and nothing else until the officer acts.
  assert.equal((page.match(/useQuery\(/g) || []).length, 2)
  // Nothing outside the meetings page imports this feature.
  for (const file of ['app/(dashboard)/dashboard/page.tsx', 'app/(dashboard)/layout.tsx', 'components/layout/sidebar.tsx', 'components/layout/BottomNav.tsx']) {
    assert.doesNotMatch(read(file), /meeting-attendance|components\/meetings/, file)
  }
})

test('the Join button opens the link safely and records the tap; Meetings is in the navigation by its own rule', () => {
  const card = read('components/meetings/MeetingCard.tsx')
  assert.match(card, /<a href=\{link\} target="_blank" rel="noopener noreferrer" onClick=\{\(\) => onJoin\(meeting\)\}>/)
  assert.match(card, /const link = modeHasOnline\(meeting\.mode\) \? safeMeetingLink\(meeting\.join_url\) : null/)
  assert.match(read('components/meetings/MeetingsClient.tsx'), /mutationFn: \(meeting: Meeting\) => recordMeetingJoin\(meeting\.id\)/)

  const nav = read('components/layout/nav-config.ts')
  assert.match(nav, /\{ name: "Meetings", href: "\/meetings", icon: CalendarCheck \}/)
  // Not a page every officer gets: it follows the one Meetings access rule.
  assert.doesNotMatch(nav, /const BASE_HREFS = \[[^\]]*"\/meetings"/)
  assert.match(nav, /const meetingsOpen = canUseMeetings\(role\)/)
  assert.ok(fs.existsSync('app/(dashboard)/meetings/page.tsx'))
})
