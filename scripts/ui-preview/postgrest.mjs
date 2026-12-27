// A small in-memory PostgREST: select (with nested embeds), filters, order,
// paging, counts and writes. Only what this app uses.
import { randomUUID } from 'node:crypto'
import { findRelationship } from './schema.mjs'

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

/** Splits on `sep` outside (), [] {} and double quotes. */
export function splitTop(text, sep = ',') {
  const parts = []
  let depth = 0, quoted = false, start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue }
    if (c === '"') quoted = true
    else if ('({['.includes(c)) depth++
    else if (')}]'.includes(c)) depth--
    else if (c === sep && depth === 0) { parts.push(text.slice(start, i)); start = i + 1 }
  }
  parts.push(text.slice(start))
  return parts.map(part => part.trim()).filter(Boolean)
}

const unquote = value => /^".*"$/s.test(value) ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value
const isDateLike = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)

export function parseSelect(text) {
  return splitTop(text.replace(/\s+/g, '') || '*').map(item => {
    const embed = /^(?:([\w]+):)?([\w]+)((?:![\w]+)*)\((.*)\)$/s.exec(item)
    if (embed) {
      const hints = embed[3].split('!').filter(Boolean)
      return {
        type: 'embed', name: embed[2], alias: embed[1] ?? embed[2],
        hint: hints.find(hint => hint !== 'inner' && hint !== 'left') ?? null,
        inner: hints.includes('inner'), select: parseSelect(embed[4]),
      }
    }
    if (item === '*') return { type: 'star' }
    const column = /^(?:([\w]+):)?([\w]+(?:->>?[\w]+)*)(?:::\w+)?$/.exec(item)
    if (!column) return { type: 'unknown', text: item }
    return { type: 'column', path: column[2], alias: column[1] ?? column[2].split('->').pop().replace('>', '') }
  })
}

export function readPath(row, path) {
  const [column, ...rest] = path.split(/->>?/)
  let value = row?.[column]
  for (const key of rest) value = value?.[key]
  return value === undefined ? null : value
}

function compare(a, b) {
  if (isDateLike(a) && isDateLike(b)) {
    // Date-only columns compare as days; timestamps as instants.
    const x = Date.parse(a), y = Date.parse(b)
    if (!Number.isNaN(x) && !Number.isNaN(y)) return x - y
  }
  if (typeof a === 'number' || typeof a === 'boolean') return Number(a) - (b === 'true' ? 1 : b === 'false' ? 0 : Number(b))
  return String(a).localeCompare(String(b))
}

function parseList(text) {
  return splitTop(text.replace(/^[({]|[)}]$/g, '')).map(unquote)
}

function test(value, expression) {
  let text = expression, negate = false
  if (text.startsWith('not.')) { negate = true; text = text.slice(4) }
  const dot = text.indexOf('.')
  const op = text.slice(0, dot).replace(/\(.*\)$/, ''), raw = text.slice(dot + 1), arg = unquote(raw)
  let result
  if (op === 'is') result = arg === 'null' ? value == null : arg === 'true' ? value === true : arg === 'false' ? value === false : false
  else if (value == null) return false // SQL: NULL compared with anything is not true, negated or not
  else if (op === 'eq') result = compare(value, arg) === 0
  else if (op === 'neq') result = compare(value, arg) !== 0
  else if (op === 'gt') result = compare(value, arg) > 0
  else if (op === 'gte') result = compare(value, arg) >= 0
  else if (op === 'lt') result = compare(value, arg) < 0
  else if (op === 'lte') result = compare(value, arg) <= 0
  else if (op === 'in') result = parseList(raw).some(item => compare(value, item) === 0)
  else if (op === 'like' || op === 'ilike') {
    const pattern = arg.replace(/\\(.)|[.*+?^${}()|[\]\\]/g, (m, escaped) => '\\' + (escaped ?? m)).replace(/%|\\\*/g, '.*').replace(/_/g, '.')
    result = new RegExp(`^${pattern}$`, op === 'ilike' ? 'is' : 's').test(String(value))
  } else if (op === 'cs') {
    const contains = (have, want) => Array.isArray(want) ? want.every(item => (have ?? []).some?.(h => contains(h, item)))
      : want && typeof want === 'object' ? Object.entries(want).every(([key, item]) => contains(have?.[key], item)) : have === want
    let want; try { want = JSON.parse(raw) } catch { want = parseList(raw) }
    result = contains(value, want)
  } else if (op === 'ov') result = parseList(raw).some(item => (value ?? []).includes(item))
  else if (op === 'fts' || op === 'wfts' || op === 'plfts') result = arg.toLowerCase().split(/[^\w]+/).filter(Boolean).every(word => JSON.stringify(value).toLowerCase().includes(word))
  else throw new Error(`filter operator "${op}" is not supported by the mock`)
  return negate ? !result : result
}

/** Turns `or=(a.eq.1,and(b.is.null,c.gt.2))` into a predicate. */
function logic(kind, body) {
  const tests = splitTop(body.replace(/^\(|\)$/g, '')).map(term => {
    const nested = /^(not\.)?(and|or)(\(.*\))$/s.exec(term)
    if (nested) { const inner = logic(nested[2], nested[3]); return row => nested[1] ? !inner(row) : inner(row) }
    const dot = term.indexOf('.')
    return row => test(readPath(row, term.slice(0, dot)), term.slice(dot + 1))
  })
  return row => kind === 'or' ? tests.some(run => run(row)) : tests.every(run => run(row))
}

export function sortRows(rows, order) {
  if (!order) return rows
  const keys = splitTop(order).map(item => {
    const [path, ...flags] = item.split('.')
    const desc = flags.includes('desc')
    return { path: path.trim(), desc, nullsFirst: flags.includes('nullsfirst') || (desc && !flags.includes('nullslast')) }
  })
  return [...rows].sort((a, b) => {
    for (const key of keys) {
      const x = readPath(a, key.path), y = readPath(b, key.path)
      if (x == null && y == null) continue
      if (x == null) return key.nullsFirst ? -1 : 1
      if (y == null) return key.nullsFirst ? 1 : -1
      const by = compare(x, y)
      if (by) return key.desc ? -by : by
    }
    return 0
  })
}

export class QueryError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}

/**
 * store.rows(table, ctx) returns the readable rows; store.note(kind, detail)
 * records a gap so it can be reported.
 */
export function createPostgrest({ schema, store, note }) {
  const checkColumn = (table, path) => {
    const column = path.split('->')[0]
    if (schema[table] && !schema[table].columns.has(column)) {
      note('unknown-column', `${table}.${column}`)
      throw new QueryError(400, '42703', `column ${table}.${column} does not exist`)
    }
  }

  function project(table, row, select, params, prefix, ctx) {
    const out = {}
    for (const item of select) {
      if (item.type === 'star') Object.assign(out, row)
      else if (item.type === 'column') { checkColumn(table, item.path); out[item.alias] = readPath(row, item.path) }
      else if (item.type === 'embed') {
        const link = findRelationship(schema, table, item.name, item.hint)
        if (!link) {
          note('no-relationship', `${table} -> ${item.name}${item.hint ? '!' + item.hint : ''}`)
          throw new QueryError(400, 'PGRST200', `Could not find a relationship between '${table}' and '${item.name}' in the schema cache`)
        }
        if (link.ambiguous) note('ambiguous-embed', `${table} -> ${item.name}`)
        const key = row[link.local]
        const matches = key == null ? [] : store.rows(link.target, ctx).filter(child => child[link.foreign] === key)
        const found = run(link.target, matches, item.select, params, `${prefix}${item.alias}.`, ctx, `${prefix}${item.name}.`)
        out[item.alias] = link.many ? found : found[0] ?? null
        if (item.inner && !found.length) return null
      } else note('unknown-select', `${table}: ${item.text}`)
    }
    return out
  }

  /** Filters, sorts and shapes rows. `prefix` addresses filters on embeds (`shift.ends_at`). */
  function run(table, rows, select, params, prefix, ctx, altPrefix = prefix) {
    const strip = key => key.startsWith(prefix) ? key.slice(prefix.length) : key.startsWith(altPrefix) ? key.slice(altPrefix.length) : null
    const tests = []
    let order = null, limit = null
    for (const [fullKey, value] of params) {
      const key = strip(fullKey)
      if (key === null) continue
      if (prefix && key === 'order') { order = value; continue }
      if (prefix && key === 'limit') { limit = Number(value); continue }
      if (RESERVED.has(key)) continue
      if (/^(not\.)?(or|and)$/.test(key)) { tests.push(logic(key.endsWith('or') ? 'or' : 'and', value)); continue }
      if (key.replace(/->>?[\w.]+/, '').includes('.')) continue // addressed to a nested embed
      checkColumn(table, key)
      tests.push(row => test(readPath(row, key), value))
    }
    let kept = rows.filter(row => tests.every(run => run(row)))
    if (order) kept = sortRows(kept, order)
    if (limit != null) kept = kept.slice(0, limit)
    return kept.map(row => project(table, row, select, params, prefix, ctx)).filter(row => row !== null)
  }

  return {
    read(table, params, ctx) {
      const select = parseSelect(params.get('select') ?? '*')
      const entries = [...params].filter(([key]) => key !== 'select')
      const sorted = sortRows(store.rows(table, ctx), params.get('order'))
      const all = run(table, sorted, select, entries, '', ctx)
      const offset = Number(params.get('offset') ?? 0)
      const limit = params.has('limit') ? Number(params.get('limit')) : Infinity
      return { rows: all.slice(offset, offset + limit), total: all.length, offset }
    },
    shape(table, rows, selectText, ctx) {
      return run(table, rows, parseSelect(selectText ?? '*'), [], '', ctx)
    },
    match(table, params, ctx) {
      const entries = [...params].filter(([key]) => !RESERVED.has(key))
      const ids = new Set(run(table, store.rows(table, ctx).map((row, index) => ({ ...row, __index: index })), [{ type: 'star' }], entries, '', ctx).map(row => row.__index))
      return store.rows(table, ctx).filter((_, index) => ids.has(index))
    },
    insert(table, body, params, ctx, merge) {
      const now = new Date().toISOString()
      const keys = (params.get('on_conflict') || 'id').split(',').map(key => key.trim())
      return (Array.isArray(body) ? body : [body]).map(input => {
        const existing = store.table(table).find(row => keys.every(key => input[key] != null && row[key] === input[key]))
        if (existing) {
          if (merge === 'merge') return Object.assign(existing, input)
          if (merge === 'ignore') return existing
        }
        const row = store.blank(table, { id: randomUUID(), created_at: now, updated_at: now, ...input })
        store.table(table).push(row)
        return row
      })
    },
  }
}
