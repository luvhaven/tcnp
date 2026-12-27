// Reads types/supabase.ts (text only) so the mock knows every table, column and
// foreign key, and can answer embedded selects the way PostgREST does.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const TYPES = fileURLToPath(new URL('../../types/supabase.ts', import.meta.url))

// Added by migrations that are newer than the generated types file.
const EXTRA_COLUMNS = {
  programs: ['hop_user_id', 'is_test'],
  journeys: ['do_travel_city', 'do_travel_started_at', 'do_travel_arrived_at', 'is_test'],
  tango_drivers: ['photo_url', 'is_test'],
  incidents: ['acknowledged_at', 'acknowledged_by'],
  papas: ['is_music_minister', 'is_test'],
  papas_basic: ['is_music_minister'],
}
const fk = (col, ref) => ({ name: `${col}_fkey`, col, ref, refCol: 'id', one: false })
const EXTRA_TABLES = {
  award_categories: [['id', 'year', 'name', 'description', 'status', 'winner_user_id', 'created_by', 'created_at', 'updated_at'], []],
  award_nominees: [['id', 'category_id', 'user_id', 'reason', 'evidence', 'nominated_by', 'created_at'], [fk('category_id', 'award_categories'), fk('user_id', 'users')]],
  award_votes: [['id', 'category_id', 'voter_id', 'nominee_user_id', 'created_at', 'updated_at'], []],
  unit_ratings: [['id', 'unit_id', 'rater_id', 'year', 'rating', 'comment', 'created_at', 'updated_at'], [fk('unit_id', 'units')]],
  vendor_feedback: [['id', 'vendor_id', 'program_id', 'reviewer_id', 'rating', 'food_quality', 'timeliness', 'comment', 'created_at', 'updated_at'], [fk('vendor_id', 'vendors'), fk('program_id', 'programs')]],
  chat_music_room_members: [['program_id', 'user_id', 'allowed', 'changed_by', 'changed_at'], []],
  test_participants: [['user_id', 'added_at'], [fk('user_id', 'users')]],
  location_device_tokens: [['id', 'user_id', 'device_id', 'token_hash', 'platform', 'created_at', 'last_used_at', 'revoked_at'], []],
  chat_message_reads: [['message_id', 'user_id', 'read_at'], []],
  meetings: [['id', 'title', 'audience_kind', 'audience_value', 'mode', 'platform', 'join_url', 'venue', 'starts_at', 'ends_at', 'check_in_code', 'status', 'notes', 'created_by', 'created_at', 'closed_at', 'closed_by'], []],
  meeting_attendance: [['meeting_id', 'user_id', 'status', 'channel', 'method', 'checked_in_at', 'marked_by', 'note'], []],
}

export function loadSchema() {
  const schema = {}
  let section = null, table = null, mode = null, rel = null
  for (const line of fs.readFileSync(TYPES, 'utf8').split(/\r?\n/)) {
    let m
    if ((m = line.match(/^ {4}(Tables|Views|Functions|Enums|CompositeTypes): \{/))) { section = m[1]; table = null; continue }
    if (section !== 'Tables' && section !== 'Views') continue
    if ((m = line.match(/^ {6}(\w+): \{$/))) { table = schema[m[1]] = { view: section === 'Views', columns: new Set(), rels: [] }; continue }
    if (!table) continue
    if ((m = line.match(/^ {8}(Row|Insert|Update|Relationships): [{[]/))) { mode = m[1]; continue }
    if (mode === 'Row' && (m = line.match(/^ {10}(\w+): /))) table.columns.add(m[1])
    if (mode === 'Relationships') {
      if ((m = line.match(/foreignKeyName: "(\w+)"/))) table.rels.push(rel = { name: m[1], one: false })
      else if ((m = line.match(/columns: \["(\w+)"/)) && !line.includes('referencedColumns')) rel.col = m[1]
      else if (/isOneToOne: true/.test(line)) rel.one = true
      else if ((m = line.match(/referencedRelation: "(\w+)"/))) rel.ref = m[1]
      if ((m = line.match(/referencedColumns: \["(\w+)"/))) rel.refCol = m[1]
    }
  }
  for (const [name, columns] of Object.entries(EXTRA_COLUMNS)) for (const column of columns) schema[name]?.columns.add(column)
  for (const [name, [columns, rels]] of Object.entries(EXTRA_TABLES)) schema[name] ??= { view: false, columns: new Set(columns), rels }
  return schema
}

/** How `name` (optionally `!hint`) embeds into `table`; null when PostgREST would find no relationship. */
export function findRelationship(schema, table, name, hint) {
  const own = (schema[table]?.rels ?? []).filter(rel => rel.ref === name || rel.col === name || rel.name === name)
  const toOne = hint ? own.filter(rel => rel.name === hint || rel.col === hint) : own
  if (toOne.length) {
    const rel = toOne.find(candidate => candidate.ref === name) ?? toOne.find(candidate => !schema[candidate.ref]?.view) ?? toOne[0]
    return { target: rel.ref, local: rel.col, foreign: rel.refCol ?? 'id', many: false, ambiguous: new Set(toOne.map(r => r.col)).size > 1 }
  }
  const back = (schema[name]?.rels ?? []).filter(rel => rel.ref === table && (!hint || rel.name === hint || rel.col === hint))
  if (back.length) return { target: name, local: back[0].refCol ?? 'id', foreign: back[0].col, many: !back[0].one, ambiguous: new Set(back.map(r => r.col)).size > 1 }
  return null
}
